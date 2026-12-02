import { describe, expect, it } from 'vitest'
import { releaseServiceImage } from '../../src/host-release/coordinator'
import {
  mirroredPgBouncerReference,
  pgbouncerReferenceFromTopology,
  replaceBoundPgBouncerImage,
} from '../../src/host-release/pgbouncer-image'
import { configuredTcr, tcrRepository } from '../../src/host-release/tcr'

const canonical = 'ghcr.io/tungchiahui/tungchiahui_web'
const domain = 'hkccr.ccs.tencentyun.com'
const digest = `sha256:${'a'.repeat(64)}`

describe('Tencent Cloud release mirror', () => {
  it('converges shared components to TCR without rebinding them on same-digest GHCR fallback', () => {
    const original = `${canonical}-service@${digest}`
    const mirrored = `${tcrRepository(domain)}-service@${digest}`
    const replacement = `${canonical}-service@sha256:${'b'.repeat(64)}`
    expect(releaseServiceImage(original, mirrored, true)).toBe(mirrored)
    expect(releaseServiceImage(mirrored, original, false)).toBe(mirrored)
    expect(releaseServiceImage(mirrored, replacement, false)).toBe(replacement)
  })
  it('uses only the configured pull identity and approved TCR namespace', () => {
    const environment = {
      TUNGCHIAHUI_TCR_REGISTRY: domain,
      DEPLOYMENT_REGISTRY_TOKEN: 'ghcr-only',
      TCR_PULL_USERNAME: 'mirror-reader',
      TCR_PULL_PASSWORD: 'mirror-only',
    }
    expect(configuredTcr(environment, canonical)).toEqual({
      repository: `${domain}/tungchiahui/tungchiahui_web`,
      credentials: {
        DEPLOYMENT_REGISTRY_USERNAME: 'mirror-reader',
        DEPLOYMENT_REGISTRY_TOKEN: 'mirror-only',
      },
    })
    expect(
      configuredTcr(
        {
          ...environment,
          TCR_PULL_USERNAME: 'anonymous',
          TCR_PULL_PASSWORD: 'anonymous',
        },
        canonical,
      ),
    ).toEqual({
      repository: `${domain}/tungchiahui/tungchiahui_web`,
      credentials: {},
    })
    expect(configuredTcr({}, canonical)).toEqual({
      repository: `${domain}/tungchiahui/tungchiahui_web`,
      credentials: {},
    })
    expect(configuredTcr({ TUNGCHIAHUI_TCR_REGISTRY: '' }, canonical)).toBeUndefined()
    expect(configuredTcr(environment, 'ghcr.io/example/site')).toBeUndefined()
    expect(() => configuredTcr({ ...environment, TCR_PULL_PASSWORD: '' }, canonical)).toThrow()
    expect(() => tcrRepository('example.com')).toThrow()
  })

  it('rewrites only the bound PgBouncer repository and preserves its digest', () => {
    const source = `${canonical}-pgbouncer@${digest}`
    const reference = mirroredPgBouncerReference(source, canonical, tcrRepository(domain))
    const topology = `services:\n  pgbouncer:\n    image: ${source}\n`
    expect(pgbouncerReferenceFromTopology(replaceBoundPgBouncerImage(topology, reference))).toBe(
      `${domain}/tungchiahui/tungchiahui_web-pgbouncer@${digest}`,
    )
    expect(() =>
      replaceBoundPgBouncerImage(topology, reference.replace(/a{64}$/, 'b'.repeat(64))),
    ).toThrow()
    expect(() =>
      mirroredPgBouncerReference(source, 'ghcr.io/example/site', tcrRepository(domain)),
    ).toThrow()
  })
})
