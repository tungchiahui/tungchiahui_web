import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'

const ghcrReleaseRepository = 'ghcr.io/tungchiahui/tungchiahui_web'
const tcrReleaseRegistry = 'hkccr.ccs.tencentyun.com'
const tcrReleaseRepository = `${tcrReleaseRegistry}/tungchiahui/tungchiahui_web`

const suffixes = {
  web: '',
  service: '-service',
  recovery: '-recovery',
  postgres: '-postgres',
  pgbouncer: '-pgbouncer',
} as const

function run(command: string, args: string[], options: { deadline?: number; upload?: true } = {}) {
  const uploadOptions = [process.env.GODEBUG, 'http2client=0'].filter(Boolean).join(',')
  return spawnSync(command, args, {
    encoding: 'utf8',
    env: options.upload ? { ...process.env, GODEBUG: uploadOptions } : process.env,
    timeout: options.deadline ?? 60_000,
    maxBuffer: 4 * 1024 * 1024,
  })
}

function transfer(command: string, args: string[], options?: Parameters<typeof run>[2]) {
  const result = run(command, args, options)
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args[0]} failed: ${result.stderr?.trim().slice(-1200) || result.error?.message || result.signal || result.status}`,
    )
  }
}

function manifestDigest(reference: string, absentAllowed = false) {
  const result = run('skopeo', ['inspect', '--raw', reference])
  if (result.status !== 0) {
    if (absentAllowed && /manifest unknown|name unknown/i.test(result.stderr ?? '')) return
    throw new Error(
      `Manifest inspection failed for ${reference}: ${result.stderr?.trim().slice(-1200) || result.error?.message || result.status}`,
    )
  }
  return `sha256:${createHash('sha256').update(result.stdout).digest('hex')}`
}

async function main() {
  const { MIRROR_IMAGE: kind, MIRROR_DIGEST: digest, MIRROR_SHA: sha } = process.env
  if (
    !kind ||
    !Object.hasOwn(suffixes, kind) ||
    !digest ||
    !/^sha256:[0-9a-f]{64}$/.test(digest) ||
    !sha ||
    !/^[0-9a-f]{40}$/.test(sha)
  ) {
    throw new Error('Expected a known release component, full source SHA and SHA-256 image digest')
  }
  const suffix = suffixes[kind as keyof typeof suffixes]
  const source = `docker://${ghcrReleaseRepository}${suffix}@${digest}`
  const destination = `${tcrReleaseRepository}${suffix}:${sha}`
  const work = mkdtempSync(join(tmpdir(), 'tungchiahui-tcr-'))
  process.env.REGCTL_CONFIG = join(work, 'regctl.json')
  try {
    let staged = false
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const existing = manifestDigest(`docker://${destination}`, true)
        if (existing && existing !== digest)
          throw new Error('Immutable TCR tag has a different digest')
        if (!existing) {
          if (!staged) {
            console.log(`Downloading ${kind} from GHCR by digest`)
            transfer(
              'skopeo',
              ['copy', '--all', '--preserve-digests', source, `oci:${work}/image:release`],
              {
                deadline: 1_200_000,
              },
            )
            if (manifestDigest(`oci:${work}/image:release`) !== digest)
              throw new Error('OCI cache digest differs from GHCR')
            staged = true
          }
          transfer('regctl', [
            'registry',
            'set',
            tcrReleaseRegistry,
            '--skip-check',
            '--blob-max',
            '8388608',
            '--blob-chunk',
            '8388608',
            '--req-concurrent',
            '2',
          ])
          console.log(`Uploading ${destination} to TCR`)
          transfer(
            'regctl',
            ['image', 'copy', '--force-recursive', `ocidir://${work}/image:release`, destination],
            {
              deadline: 2_400_000,
              upload: true,
            },
          )
        }
        if (manifestDigest(`docker://${destination}`) !== digest)
          throw new Error('TCR digest differs from GHCR')
        console.log(`Verified ${destination}@${digest}`)
        return
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (
          attempt === 3 ||
          /digest|unauthorized|access denied|authentication required/i.test(message)
        )
          throw error
        console.error(`Mirror attempt ${attempt} failed: ${message}`)
        await setTimeout(attempt * 30_000)
      }
    }
  } finally {
    rmSync(work, { force: true, recursive: true })
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Release image mirror failed')
  process.exitCode = 1
})
