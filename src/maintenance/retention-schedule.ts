import { actorIdentitySchema } from '../control-plane/contracts'
import {
  createInfrastructureOperation,
  listInfrastructureOperations,
} from '../control-plane/control-state'

export const productionRetentionSchedule = Object.freeze({
  day: 'Sun',
  localTime: '06:30:00',
  timeZone: 'Asia/Hong_Kong',
})

const calendarDate = new Intl.DateTimeFormat('en-CA', {
  day: '2-digit',
  month: '2-digit',
  timeZone: productionRetentionSchedule.timeZone,
  year: 'numeric',
})

export const retentionSchedulerActor = actorIdentitySchema.parse({
  capabilities: ['infrastructure-operation:create', 'infrastructure-operation:read'],
  id: 'service:production-retention-scheduler',
  kind: 'service',
})

export function scheduledRetentionOccurrence(now: Date) {
  const local = calendarDate.format(now)
  const weekday = new Date(`${local}T00:00:00Z`).getUTCDay()
  const todayAtScheduledTime = new Date(`${local}T${productionRetentionSchedule.localTime}+08:00`)
  const daysSinceWindow = weekday === 0 && now < todayAtScheduledTime ? 7 : weekday
  const scheduledAt = new Date(todayAtScheduledTime.getTime() - daysSinceWindow * 86_400_000)
  return { date: calendarDate.format(scheduledAt), evaluatedAt: scheduledAt.toISOString() }
}

export function enqueueScheduledRetentionPlan(path: string, now: Date) {
  const occurrence = scheduledRetentionOccurrence(now)
  const key = `scheduled-retention-plan:production:${occurrence.date}`
  const existing = listInfrastructureOperations(path, { operationTypes: ['recovery'] }).find(
    (operation) => operation.idempotencyKey === key,
  )
  if (existing) return { occurrence, operation: existing }

  const planned = createInfrastructureOperation(
    path,
    {
      operationType: 'recovery',
      reason: `Scheduled weekly production retention dry-run for ${occurrence.date} Asia/Hong_Kong`,
      target: {
        action: 'retention-cleanup',
        environment: 'production',
        evaluatedAt: occurrence.evaluatedAt,
        mode: 'plan',
      },
    },
    retentionSchedulerActor,
    key,
    now,
  )
  return { occurrence, operation: planned.operation }
}
