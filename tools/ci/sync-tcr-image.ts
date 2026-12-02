import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const registry = process.env.TCR_REGISTRY ?? ''
const [kind = '', sha = '', digest = ''] = process.argv.slice(2)
if (
  !['hkccr.ccs.tencentyun.com', 'ccr.ccs.tencentyun.com'].includes(registry) ||
  !['web', 'service', 'recovery', 'postgres', 'pgbouncer'].includes(kind) ||
  !/^[a-f0-9]{40}$/.test(sha) ||
  !/^sha256:[a-f0-9]{64}$/.test(digest)
)
  throw new Error('Invalid immutable TCR sync input')

const repository = `tungchiahui/tungchiahui_web${kind === 'web' ? '' : `-${kind}`}`
const source = `ghcr.io/${repository}@${digest}`
const destination = `${registry}/${repository}`
const tag = `${destination}:${sha}`

function manifestDigest(reference: string) {
  const inspection = spawnSync('skopeo', ['inspect', '--raw', reference], {
    timeout: 45_000,
    killSignal: 'SIGKILL',
  })
  return inspection.status === 0
    ? `sha256:${createHash('sha256').update(inspection.stdout).digest('hex')}`
    : undefined
}

function run(
  phase: string,
  command: string,
  args: readonly string[],
  timeout: number,
  environment: NodeJS.ProcessEnv,
) {
  const result = spawnSync(command, args, {
    env: environment,
    timeout,
    killSignal: 'SIGKILL',
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  if (result.status !== 0) throw new Error(`${phase} failed (status ${result.status ?? 'timeout'})`)
}

async function sync() {
  if (
    manifestDigest(`docker://${tag}`) === digest &&
    manifestDigest(`docker://${destination}@${digest}`) === digest
  ) {
    console.log(`${kind} already synchronized at ${digest}`)
    return
  }
  const directory = mkdtempSync(join(tmpdir(), 'tungchiahui-tcr-'))
  const layout = join(directory, 'image')
  const environment = { ...process.env, REGCTL_CONFIG: join(directory, 'regctl.json') }
  try {
    console.log(`Staging ${kind} from GHCR at ${digest}`)
    run(
      'GHCR staging',
      'skopeo',
      [
        'copy',
        '--all',
        '--preserve-digests',
        '--retry-times',
        '2',
        `docker://${source}`,
        `oci:${layout}:release`,
      ],
      480_000,
      environment,
    )
    if (manifestDigest(`oci:${layout}:release`) !== digest)
      throw new Error('Staged manifest digest mismatch')
    run(
      'TCR transfer configuration',
      'regctl',
      [
        'registry',
        'set',
        registry,
        '--skip-check',
        '--blob-max',
        '8388608',
        '--blob-chunk',
        '8388608',
        '--req-concurrent',
        '2',
      ],
      30_000,
      environment,
    )
    const uploadEnvironment = {
      ...environment,
      GODEBUG: [process.env.GODEBUG, 'http2client=0'].filter(Boolean).join(','),
    }
    for (const attempt of [1, 2, 3]) {
      try {
        console.log(`Uploading ${kind} to TCR, attempt ${attempt}`)
        run(
          'TCR upload',
          'regctl',
          [
            'image',
            'copy',
            '--force-recursive',
            '--verbosity',
            'warn',
            `ocidir://${layout}:release`,
            tag,
          ],
          840_000,
          uploadEnvironment,
        )
        const installed = manifestDigest(`docker://${tag}`)
        if (installed !== undefined && installed !== digest)
          throw new Error('Destination manifest digest mismatch')
        if (
          installed === digest &&
          manifestDigest(`docker://${destination}@${digest}`) === digest
        ) {
          console.log(`Verified ${tag}@${digest}`)
          return
        }
        if (attempt === 3) throw new Error('TCR manifest is unavailable after upload')
      } catch (error: unknown) {
        if (attempt === 3 || (error instanceof Error && error.message.includes('digest mismatch')))
          throw error
        console.warn(`TCR attempt ${attempt} failed, retrying the verified local OCI layout`)
      }
      await delay(attempt * 15_000)
    }
  } finally {
    rmSync(directory, { force: true, recursive: true })
  }
}

await sync()
