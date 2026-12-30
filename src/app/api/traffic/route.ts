import { z } from 'zod'
import {
  listTrafficQuerySchema,
  publicTrafficQuerySchema,
  wikiBatchSchema,
} from '@/analytics/public-traffic'
import { readListTraffic, readPublicTraffic, readPublicWikiBatch } from '@/analytics/umami-public'
import { safeErrorAttributes } from '@/observability/telemetry'

export const dynamic = 'force-dynamic'

const querySchema = z.union([
  wikiBatchSchema,
  listTrafficQuerySchema,
  z.strictObject({ paths: publicTrafficQuerySchema }),
])

export async function POST(request: Request) {
  const body: unknown = await request.json().catch(() => undefined)
  const query = querySchema.safeParse(body)
  if (!query.success) {
    return Response.json(
      { error: 'invalid_traffic_request' },
      { headers: { 'cache-control': 'no-store' }, status: 400 },
    )
  }
  try {
    const result =
      'paths' in query.data
        ? await readPublicTraffic(query.data.paths)
        : 'wikis' in query.data
          ? await readPublicWikiBatch(query.data.wikis)
          : await readListTraffic(query.data)
    return Response.json(result, {
      headers: { 'cache-control': 'private, no-store', vary: 'Cookie' },
    })
  } catch (error: unknown) {
    console.error(
      JSON.stringify({ event: 'public_traffic_read_failed', ...safeErrorAttributes(error) }),
    )
    return Response.json(
      { error: 'traffic_unavailable' },
      { headers: { 'cache-control': 'no-store' }, status: 503 },
    )
  }
}
