import { statfs } from 'node:fs/promises'
import { emitTelemetry } from '@/observability/telemetry'
import { getPublicContentRepository } from '@/server/public-content'

export const dynamic = 'force-dynamic'

let nextCacheSample = 0
export async function GET() {
  if (process.env.SITE_RUNTIME_MODE === 'production' && performance.now() >= nextCacheSample) {
    nextCacheSample = performance.now() + 300000
    void statfs('/app/.next/cache')
      .then((stats) => {
        const free = stats.bavail * stats.bsize
        emitTelemetry({
          component: 'nextjs',
          event: 'web_cache_capacity',
          level: free < stats.blocks * stats.bsize * 0.15 ? 'warn' : 'info',
          attributes: { free_bytes: free, used_inodes: stats.files - stats.ffree },
        })
      })
      .catch(() =>
        emitTelemetry({ component: 'nextjs', event: 'web_cache_sample_failed', level: 'warn' }),
      )
  }
  const ready = await getPublicContentRepository().isReady()
  return Response.json(
    {
      dependencies: { postgresql: ready ? 'ready' : 'unavailable' },
      status: ready ? 'ready' : 'not_ready',
    },
    { headers: { 'cache-control': 'no-store' }, status: ready ? 200 : 503 },
  )
}
