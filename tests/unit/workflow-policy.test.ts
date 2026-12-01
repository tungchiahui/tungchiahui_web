import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { analyzeWorkflowPolicies } from '../../tools/ci/workflow-policy'

const serviceDigestReference =
  'SITE_SERVICE_IMAGE_DIGEST=$' + '{{ needs.build-service.outputs.image_digest }}'
const pgbouncerImageReference =
  'SITE_PGBOUNCER_IMAGE=ghcr.io/tungchiahui/tungchiahui_web-pgbouncer@$' +
  '{{ needs.build-pgbouncer.outputs.image_digest }}'

describe('Phase 15 workflow trigger and credential separation', () => {
  it('keeps Quality, Application, Content and Translation automation hard-gated and separate', () => {
    expect(analyzeWorkflowPolicies(resolve(process.cwd()))).toEqual([])
  })

  it.each([
    {
      expected:
        'Publication must require the immutable build and TCR mirror with deployment-metadata permission',
      replacement: 'needs: build',
      target: 'needs: [build, mirror-tcr]',
    },
    {
      expected: `Missing policy: ${pgbouncerImageReference}`,
      replacement: 'SITE_PGBOUNCER_IMAGE=percona/pgbouncer:latest',
      target: pgbouncerImageReference,
    },
    {
      expected:
        'Publication must require the immutable build and TCR mirror with deployment-metadata permission',
      replacement: 'deployments: read',
      target: 'deployments: write',
    },
    {
      expected: 'Missing or invalid release job: release-result',
      replacement: '  disabled-release-result:',
      target: '  release-result:',
    },
    {
      expected: 'Missing or invalid release job: publish',
      replacement: '  disabled-publish:',
      target: '  publish:',
    },
    {
      expected: 'quality-infrastructure must require the full impact gate',
      replacement: "if: needs.resolve-release.outputs.quality_mode == 'ui'",
      target: "if: needs.resolve-release.outputs.quality_mode == 'full'",
    },
    {
      expected: `Missing policy: ${serviceDigestReference}`,
      replacement: 'SITE_SERVICE_IMAGE_DIGEST=sha256:unbound',
      target: serviceDigestReference,
    },
  ])('rejects a structurally unsafe release workflow mutation: $target', (scenario) => {
    const root = mkdtempSync(join(tmpdir(), 'workflow-policy-'))
    try {
      cpSync(resolve('.github'), join(root, '.github'), { recursive: true })
      const releasePath = join(root, '.github', 'workflows', 'release.yml')
      const source = readFileSync(releasePath, 'utf8')
      expect(source).toContain(scenario.target)
      writeFileSync(releasePath, source.replaceAll(scenario.target, scenario.replacement))
      expect(analyzeWorkflowPolicies(root)).toContainEqual({
        file: 'release.yml',
        message: scenario.expected,
      })
    } finally {
      rmSync(root, { force: true, recursive: true })
    }
  })
})
