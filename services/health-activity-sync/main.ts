import { execFile } from 'node:child_process'
import { parseArgs, promisify } from 'node:util'
import { z } from 'zod'
import { healthDay, shiftDay } from '../../src/health/activity-contracts'
import { HealthActivityRepository } from '../../src/health/activity-repository'
import { healthTimeZone } from '../../src/health/contracts'
import { cloudBatch, cloudDomains } from '../../src/health/mifit'

const config = z.object({
  database: z.string().min(1),
  mifitBinary: z.string().startsWith('/'),
})
const runFile = promisify(execFile)
const maxBytes = 128 * 1024 * 1024

async function sync() {
  const { values } = parseArgs({
    options: {
      from: { type: 'string' },
      to: { type: 'string' },
    },
  })
  const settings = config.parse({
    database: process.env.HEALTH_SYNC_DATABASE_URL,
    mifitBinary: process.env.HEALTH_MIFIT_BIN,
  })
  const today = healthDay(new Date())
  const from = z.iso.date().parse(values.from ?? shiftDay(today, -6))
  const to = z.iso.date().parse(values.to ?? today)
  if (from > to || to > today || shiftDay(from, 89) < to) throw new Error('invalid_sync_range')
  const repository = new HealthActivityRepository(settings.database)
  let failed = false
  const report = (kind: string, records: number, partial: boolean) => {
    if (partial) failed = true
    console.log(JSON.stringify({ kind, records, status: partial ? 'partial' : 'ok' }))
  }
  const fail = (kind: string) => {
    failed = true
    // subprocess errors can contain output or provider URLs, so log stable identifiers only.
    console.error(JSON.stringify({ kind, status: 'failed' }))
  }
  try {
    const mifitBinary = settings.mifitBinary
    for (const domain of cloudDomains) {
      try {
        const at = new Date().toISOString()
        const { stdout } = await runFile(
          mifitBinary,
          ['export', domain, '--from', from, '--to', to],
          {
            // Do not hand the cloud collector the PostgreSQL credential.
            env: {
              NODE_ENV: process.env.NODE_ENV,
              HOME: process.env.HOME,
              PATH: process.env.PATH,
              LANG: 'C.UTF-8',
              TZ: healthTimeZone,
            },
            timeout: 12 * 60 * 1000,
            maxBuffer: maxBytes,
          },
        )
        const batch = cloudBatch(domain, JSON.parse(stdout), at)
        report(batch.kind, await repository.save(batch), batch.partial)
      } catch {
        fail(domain)
      }
    }
  } finally {
    await repository.close()
  }
  if (failed) process.exitCode = 1
}

sync().catch(() => {
  console.error(
    JSON.stringify({ status: 'failed', reason: 'health_sync_configuration_or_runtime' }),
  )
  process.exitCode = 1
})
