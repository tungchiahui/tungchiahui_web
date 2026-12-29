import type { IncomingMessage } from 'node:http'
import { z } from 'zod'
import type { ControlApiConfiguration } from '../control-plane/configuration'
import { ownerRequestOriginAllowed } from '../control-plane/owner-http'
import { FixedWindowRateLimiter } from '../control-plane/rate-limit'
import { localeSchema } from '../domain/persistence'
import { healthDay, mealDateAllowed, mealUpdate, nutritionPatchSchema } from './activity-contracts'
import type { HealthActivityRepository } from './activity-repository'
import { healthExchangeSchema, measurementInputSchema } from './contracts'
import { readHealthExport } from './export'
import { ownerHealthPlan } from './owner-plan'
import { HealthConflict, type HealthRepository, HealthSourceProtected } from './repository'

async function readBody(request: IncomingMessage) {
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    bytes += buffer.length
    if (bytes > 32 * 1024 * 1024) throw new Error('health_payload_too_large')
    chunks.push(buffer)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
}
export function createHealthHttpHandler(
  configuration: Pick<ControlApiConfiguration, 'mode'> &
    Partial<Pick<ControlApiConfiguration, 'healthReferenceProfile'>>,
  sessions: {
    current(token: string): Promise<{ id: string; role: 'owner' | 'user' } | undefined>
  } | null,
  repository: HealthRepository | null,
  activity: HealthActivityRepository | null = null,
) {
  const limiter = new FixedWindowRateLimiter(120)
  const exportLimiter = new FixedWindowRateLimiter(3)
  let exportInProgress = false
  return async (request: IncomingMessage, headers: Headers) => {
    const respond = (status: number, body: unknown) => ({
      status,
      body,
      headers: { 'cache-control': 'private, no-store' },
    })
    try {
      const cookies = (headers.get('cookie') ?? '')
        .split(';')
        .map((part) => part.trim())
        .filter((part) => part.startsWith('site_session='))
      const token = cookies.length === 1 ? cookies[0]?.slice('site_session='.length) : undefined
      const account =
        token && /^[a-f0-9]{64}$/.test(token) ? await sessions?.current(token) : undefined
      if (!account) return respond(401, { error: 'session_required' })
      if (account.role !== 'owner') return respond(403, { error: 'owner_required' })
      if (request.method !== 'GET' && !ownerRequestOriginAllowed(headers, configuration.mode))
        return respond(403, { error: 'origin_denied' })
      if (!limiter.consume(account.id).allowed)
        return respond(429, { error: 'rate_limit_exceeded' })
      if (!repository) return respond(503, { error: 'health_store_unavailable' })
      const url = new URL(request.url ?? '/', 'http://control-api')
      const path = url.pathname
      if (path === '/api/ops/health/activity' && request.method === 'GET') {
        if (!activity) return respond(503, { error: 'health_store_unavailable' })
        const day = url.searchParams.get('heartDate')
        if (day !== null)
          return respond(200, { points: await activity.heartDay(z.iso.date().parse(day)) })
        return respond(200, await activity.summary())
      }

      if (path === '/api/ops/health/export' && request.method === 'GET') {
        if (exportInProgress || !exportLimiter.consume(account.id).allowed)
          return respond(429, { error: 'rate_limit_exceeded' })
        exportInProgress = true
        try {
          const data = await readHealthExport(repository.client, {
            referenceProfile: configuration.healthReferenceProfile,
          })
          return {
            ...respond(200, data),
            headers: {
              'cache-control': 'private, no-store',
              'content-disposition': `attachment; filename="health-${data.activity.today}.json"`,
            },
          }
        } catch {
          return respond(503, { error: 'health_unavailable' })
        } finally {
          exportInProgress = false
        }
      }

      if (path === '/api/ops/health/snapshot' && request.method === 'GET') {
        const locale = localeSchema.parse(url.searchParams.get('locale') ?? 'zh-cn')
        const known = headers.get('x-health-revision')
        const snapshot =
          known === null
            ? await repository.snapshot()
            : await repository.refresh(z.coerce.number().int().nonnegative().parse(known))
        return respond(200, {
          ...snapshot,
          ...ownerHealthPlan(locale, snapshot.planOverrides, configuration.healthReferenceProfile),
        })
      }
      if (!['POST', 'PUT', 'DELETE', 'PATCH'].includes(request.method ?? ''))
        return respond(405, { error: 'method_not_allowed' })
      if (!/^application\/json(?:\s*;.*)?$/i.test(headers.get('content-type') ?? ''))
        return respond(415, { error: 'application_json_required' })
      const body = await readBody(request)
      if (path === '/api/ops/health/activity/meals' && request.method === 'PUT') {
        if (!activity) return respond(503, { error: 'health_store_unavailable' })
        const update = mealUpdate.parse(body)
        const today = healthDay(new Date())
        if (update.action !== 'preset' && !mealDateAllowed(update.date, today))
          return respond(400, { error: 'invalid_date' })
        await activity.saveMeal(update, today)
        if (headers.get('x-nutrition-day') === today && today === healthDay(new Date())) {
          return respond(200, nutritionPatchSchema.parse(await activity.nutrition(today)))
        }
        return respond(200, await activity.summary())
      }

      if (path === '/api/ops/health/import' && request.method === 'POST') {
        const input = z
          .object({
            file: healthExchangeSchema,
            expectedRevision: z.number().int().nonnegative().optional(),
          })
          .strict()
          .parse(body)
        return respond(200, await repository.importExchange(input.file, input.expectedRevision))
      }
      if (path === '/api/ops/health/measurements' && request.method === 'POST') {
        const input = z
          .object({ id: z.uuid(), measurement: measurementInputSchema })
          .strict()
          .parse(body)
        return respond(201, await repository.save(null, input.measurement, 0, input.id))
      }
      const match = /^\/api\/ops\/health\/measurements\/([^/]+)$/.exec(path)
      if (!match) return respond(404, { error: 'not_found' })
      const id = z.uuid().parse(match[1])
      if (request.method === 'PUT') {
        const input = z
          .object({
            measurement: measurementInputSchema,
            expectedRevision: z.number().int().nonnegative(),
          })
          .strict()
          .parse(body)
        return respond(200, await repository.save(id, input.measurement, input.expectedRevision))
      }
      if (request.method === 'DELETE') {
        const input = z
          .object({ expectedRevision: z.number().int().nonnegative() })
          .strict()
          .parse(body)
        await repository.remove(id, input.expectedRevision)
        return respond(200, { deleted: true })
      }
      if (request.method === 'PATCH') {
        const input = z
          .object({
            expectedRevision: z.number().int().nonnegative(),
            note: z.string().trim().max(10000).nullable(),
            excluded: z.boolean(),
          })
          .strict()
          .parse(body)
        return respond(
          200,
          await repository.annotate(id, input.expectedRevision, input.note, input.excluded),
        )
      }
      return respond(405, { error: 'method_not_allowed' })
    } catch (error: unknown) {
      if (error instanceof HealthConflict)
        return respond(409, { error: 'health_revision_conflict' })
      if (error instanceof HealthSourceProtected)
        return respond(403, { error: 'health_source_protected' })
      if (error instanceof z.ZodError || error instanceof SyntaxError)
        return respond(400, { error: 'health_invalid_input' })
      if (error instanceof Error && error.message === 'health_payload_too_large')
        return respond(413, { error: 'health_payload_too_large' })
      return respond(503, { error: 'health_unavailable' })
    }
  }
}
