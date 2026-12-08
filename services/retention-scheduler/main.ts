import { z } from 'zod'

import {
  createInfrastructureOperation,
  getInfrastructureOperation,
  initializeControlState,
} from '../../src/control-plane/control-state'
import { retentionCleanupPlanSchema } from '../../src/maintenance/retention'
import {
  enqueueScheduledRetentionPlan,
  retentionSchedulerActor,
} from '../../src/maintenance/retention-schedule'

const configuration = z
  .object({
    CONTROL_STATE_PATH: z.string().startsWith('/control-state/'),
    SITE_RUNTIME_MODE: z.literal('production'),
  })
  .parse(process.env)

async function waitForOperation(id: string) {
  const deadline = Date.now() + 3_600_000
  while (Date.now() < deadline) {
    const operation = getInfrastructureOperation(configuration.CONTROL_STATE_PATH, id)
    if (operation === null) throw new Error('Scheduled retention operation disappeared')
    if (operation.status === 'completed') return operation
    if (['failed', 'cancelled', 'needs-attention'].includes(operation.status)) {
      throw new Error(
        `Scheduled retention operation ended in ${operation.status}: ${operation.errorSummary ?? 'no error summary'}`,
      )
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 2_000))
  }
  throw new Error('Scheduled retention operation timed out')
}

async function main() {
  initializeControlState(configuration.CONTROL_STATE_PATH, 'production')
  const { occurrence, operation: planned } = enqueueScheduledRetentionPlan(
    configuration.CONTROL_STATE_PATH,
    new Date(),
  )
  const planOperation = await waitForOperation(planned.id)
  const plan = retentionCleanupPlanSchema.parse(planOperation.result?.plan)
  const executed = createInfrastructureOperation(
    configuration.CONTROL_STATE_PATH,
    {
      operationType: 'recovery',
      reason: `Scheduled weekly production retention cleanup for ${occurrence.date} Asia/Hong_Kong`,
      target: {
        action: 'retention-cleanup',
        confirmation: 'RETENTION-CLEANUP-PRODUCTION',
        environment: 'production',
        evaluatedAt: plan.evaluatedAt,
        mode: 'execute',
        planSha256: plan.planSha256,
      },
    },
    retentionSchedulerActor,
    `scheduled-retention-execute:production:${occurrence.date}`,
    new Date(),
  )
  const operation = await waitForOperation(executed.operation.id)
  console.log(
    JSON.stringify({
      event: 'scheduled_retention_cleanup_completed',
      operationId: operation.id,
      planSha256: plan.planSha256,
    }),
  )
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Scheduled retention cleanup failed')
  process.exitCode = 1
})
