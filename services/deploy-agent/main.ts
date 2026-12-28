import { createServer, request as httpRequest, type ServerResponse } from 'node:http'

import { z } from 'zod'
import { serviceIdentityContracts } from '../../src/control-plane/contracts'
import {
  checkpointDailyProtectionOperation,
  claimNextInfrastructureOperation,
  finishInfrastructureOperation,
  heartbeatInfrastructureOperation,
  initializeControlState,
  listInfrastructureOperations,
  listRecoveryBackups,
  readDeploymentState,
  reconcileInfrastructureOperations,
  requeueDailyProtectionOperation,
  requeueDeploymentOperationForReconciliation,
  retireRecoveryBackup,
  startInfrastructureOperation,
  yieldDailyProtectionOperation,
} from '../../src/control-plane/control-state'
import { parseDeploymentConfiguration } from '../../src/deployment/configuration'
import { DockerDeploymentPlatform } from '../../src/deployment/docker-platform'
import { executeDeploymentOperation } from '../../src/deployment/engine'
import { readHostExecutorStatus } from '../../src/host-release/state'
import {
  createRetentionCleanupPlan,
  executeRetentionCleanup,
} from '../../src/maintenance/retention'
import { apiSecurityHeaders } from '../../src/observability/security'
import { safeErrorAttributes } from '../../src/observability/telemetry'
import { parseRecoveryConfiguration } from '../../src/recovery/configuration'
import {
  createDailyProtectionServices,
  isDailyProtectionYieldError,
  runDailyProtection,
} from '../../src/recovery/daily-protection'
import {
  executeControlStateBackup,
  executeDatabaseBackup,
  executeDatabaseRestore,
  executeOffsiteReplicaRetry,
} from '../../src/recovery/engine'

process.umask(0o007)

const configuration = z
  .object({
    CONTROL_STATE_PATH: z.string().startsWith('/control-state/'),
    DEPLOY_AGENT_HOST: z.enum(['0.0.0.0', '127.0.0.1']),
    DEPLOY_AGENT_PORT: z.coerce.number().int().min(1024).max(65_535),
    DOCKER_SOCKET_PATH: z.string().startsWith('/run/deploy-capability/'),
    POSTGRES_CONTAINER_NAME: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,199}$/),
    RECOVERY_POLLING_ENABLED: z.enum(['true', 'false']).default('true'),
    SITE_RUNTIME_MODE: z.literal('production'),
    TUNGCHIAHUI_DAILY_PROTECTION_ASSET_DEADLINE_SECONDS: z.coerce
      .number()
      .int()
      .min(60)
      .max(21_600)
      .default(1_800),
    TUNGCHIAHUI_ASSET_BACKUP_REQUEST_TIMEOUT_SECONDS: z.coerce
      .number()
      .int()
      .min(10)
      .max(600)
      .default(120),
  })
  .parse(process.env)
const recovery = parseRecoveryConfiguration(process.env)
const deployment = parseDeploymentConfiguration(process.env)
initializeControlState(configuration.CONTROL_STATE_PATH, 'production')
const deploymentPlatform = new DockerDeploymentPlatform(
  deployment,
  configuration.DOCKER_SOCKET_PATH,
)

function sendJson(response: ServerResponse, statusCode: number, payload: unknown) {
  response.statusCode = statusCode
  response.setHeader('cache-control', 'no-store')
  response.setHeader('content-type', 'application/json; charset=utf-8')
  for (const [name, value] of Object.entries(apiSecurityHeaders)) response.setHeader(name, value)
  response.end(JSON.stringify(payload))
}

function dockerRequest(method: 'GET' | 'POST', path: string) {
  return new Promise<number>((resolveRequest, rejectRequest) => {
    const request = httpRequest(
      {
        method,
        path,
        socketPath: configuration.DOCKER_SOCKET_PATH,
        timeout: 30_000,
      },
      (dockerResponse) => {
        dockerResponse.resume()
        dockerResponse.once('end', () => resolveRequest(dockerResponse.statusCode ?? 500))
      },
    )
    request.once('error', rejectRequest)
    request.once('timeout', () => request.destroy(new Error('Docker request timed out')))
    request.end()
  })
}

async function pingDocker() {
  try {
    return (await dockerRequest('GET', '/_ping')) === 200
  } catch {
    return false
  }
}

async function changePostgresState(action: 'start' | 'stop') {
  const name = encodeURIComponent(configuration.POSTGRES_CONTAINER_NAME)
  const path = action === 'stop' ? `/containers/${name}/stop?t=30` : `/containers/${name}/start`
  const status = await dockerRequest('POST', path)
  const accepted = action === 'stop' ? [204, 304] : [204, 304]
  if (!accepted.includes(status)) {
    throw new Error(`Docker rejected PostgreSQL ${action} with HTTP ${String(status)}`)
  }
}

/**
 * Daily protection must never hold the host capability while a release is
 * waiting. Deployments are claimed first, and a running protection yields at
 * its next checkpoint so the queued deployment can proceed.
 */
function hasPendingDeployment(path: string) {
  return (
    listInfrastructureOperations(path, {
      operationTypes: ['deploy', 'rollback'],
      statuses: ['queued', 'claimed', 'running'],
    }).length > 0
  )
}

async function executeClaimedRecovery() {
  if (hasPendingDeployment(configuration.CONTROL_STATE_PATH)) return false
  const claimed = claimNextInfrastructureOperation(
    configuration.CONTROL_STATE_PATH,
    'deploy-agent:recovery',
    3_600,
    new Date(),
    ['recovery', 'restore'],
  )
  if (!claimed) return false
  const lease = {
    fencingToken: claimed.fencingToken,
    leaseOwner: 'deploy-agent:recovery',
  }
  startInfrastructureOperation(configuration.CONTROL_STATE_PATH, claimed.id, lease)
  let operationResult: Readonly<Record<string, unknown>> | null = claimed.result
  let heartbeatError: unknown
  const renewLease = () => {
    if (heartbeatError) throw heartbeatError
    heartbeatInfrastructureOperation(configuration.CONTROL_STATE_PATH, claimed.id, lease, 3_600)
  }
  const heartbeat =
    claimed.target.action === 'daily-protection'
      ? setInterval(() => {
          try {
            renewLease()
          } catch (error: unknown) {
            heartbeatError = error
          }
        }, 30_000)
      : undefined
  try {
    if (claimed.operationType === 'recovery') {
      if (claimed.target.action === 'daily-protection') {
        const target = z
          .object({
            action: z.literal('daily-protection'),
            databaseBackupType: z.enum(['full', 'diff']),
            date: z.iso.date(),
            environment: z.literal('production'),
          })
          .strict()
          .parse(claimed.target)
        operationResult = await runDailyProtection(
          {
            date: target.date,
            databaseBackupType: target.databaseBackupType,
            environment: target.environment,
          },
          claimed.result,
          createDailyProtectionServices(recovery, process.env, {
            assetDeadline: new Date(
              Date.now() +
                configuration.TUNGCHIAHUI_DAILY_PROTECTION_ASSET_DEADLINE_SECONDS * 1_000,
            ),
            assetRequestTimeoutMilliseconds:
              configuration.TUNGCHIAHUI_ASSET_BACKUP_REQUEST_TIMEOUT_SECONDS * 1_000,
            shouldYield: () => hasPendingDeployment(configuration.CONTROL_STATE_PATH),
          }),
          (progress) => {
            renewLease()
            operationResult = progress
            const phase = progress.failedComponent
              ? `${progress.failedComponent}-failed`
              : progress.manifestKey
                ? 'manifest-verified'
                : progress.health
                  ? 'health-verified'
                  : progress.assets
                    ? progress.assets.status === 'paused'
                      ? 'assets-paused'
                      : 'assets-verified'
                    : progress.assetsProgress
                      ? 'assets-running'
                      : progress.controlState
                        ? 'control-state-verified'
                        : 'database-verified'
            checkpointDailyProtectionOperation(
              configuration.CONTROL_STATE_PATH,
              claimed.id,
              lease,
              phase,
              progress,
            )
            console.log(
              JSON.stringify({
                event: 'daily_protection_checkpoint',
                operationId: claimed.id,
                phase,
                ...(progress.assetsProgress === undefined
                  ? {}
                  : { assetsProgress: progress.assetsProgress }),
              }),
            )
          },
          renewLease,
          () => hasPendingDeployment(configuration.CONTROL_STATE_PATH),
        )
      } else if (claimed.target.action === 'backup') {
        const target = z
          .object({
            action: z.literal('backup'),
            backupType: z.enum(['full', 'diff', 'incr']),
            environment: z.literal('production'),
          })
          .strict()
          .parse(claimed.target)
        const result = await executeDatabaseBackup(recovery, target.backupType)
        console.log(
          JSON.stringify({
            backupId: result.backup.backupId,
            event: 'database_backup_completed',
            measuredSeconds: result.backup.measuredSeconds,
            replication: result.replication,
          }),
        )
      } else if (claimed.target.action === 'control-state-backup') {
        z.object({
          action: z.literal('control-state-backup'),
          environment: z.literal('production'),
        })
          .strict()
          .parse(claimed.target)
        await executeControlStateBackup(recovery)
      } else if (claimed.target.action === 'offsite-retry') {
        const target = z
          .object({
            action: z.literal('offsite-retry'),
            backupId: z.string().min(1).max(200),
            environment: z.literal('production'),
          })
          .strict()
          .parse(claimed.target)
        const result = await executeOffsiteReplicaRetry(recovery, target.backupId)
        console.log(
          JSON.stringify({
            backupId: result.backup,
            event: 'offsite_backup_retry_completed',
            offsite: result.offsite,
            primary: result.primary,
          }),
        )
      } else if (claimed.target.action === 'retention-cleanup') {
        const target = z
          .discriminatedUnion('mode', [
            z
              .object({
                action: z.literal('retention-cleanup'),
                dockerOnly: z.literal(true).optional(),
                environment: z.literal('production'),
                evaluatedAt: z.iso.datetime({ offset: true }),
                mode: z.literal('plan'),
              })
              .strict(),
            z
              .object({
                action: z.literal('retention-cleanup'),
                dockerOnly: z.literal(true).optional(),
                confirmation: z.literal('RETENTION-CLEANUP-PRODUCTION'),
                environment: z.literal('production'),
                evaluatedAt: z.iso.datetime({ offset: true }),
                mode: z.literal('execute'),
                planSha256: z.string().regex(/^[a-f0-9]{64}$/),
              })
              .strict(),
          ])
          .parse(claimed.target)
        const runtime = readDeploymentState(configuration.CONTROL_STATE_PATH)
        const plan = await createRetentionCleanupPlan({
          dockerOnly: target.dockerOnly === true,
          backups: listRecoveryBackups(configuration.CONTROL_STATE_PATH, 10_000),
          deployment,
          dockerSocketPath: configuration.DOCKER_SOCKET_PATH,
          evaluatedAt: new Date(target.evaluatedAt),
          operations: listInfrastructureOperations(configuration.CONTROL_STATE_PATH),
          recovery,
          runtimeReleaseShas: [runtime.currentSha, runtime.lastSha, runtime.pendingSha].flatMap(
            (sha) => (sha === null ? [] : [sha]),
          ),
        })
        if (target.mode === 'execute') {
          if (plan.planSha256 !== target.planSha256) {
            throw new Error('Retention cleanup plan changed after approval; execution refused')
          }
          const result = await executeRetentionCleanup(
            plan,
            recovery,
            configuration.DOCKER_SOCKET_PATH,
          )
          for (const backup of plan.backup.delete) {
            retireRecoveryBackup(
              configuration.CONTROL_STATE_PATH,
              backup.backupId,
              claimed.id,
              lease,
              plan.planSha256,
            )
          }
          operationResult = Object.freeze({ executed: true, plan, summary: result })
        } else {
          operationResult = Object.freeze({ executed: false, plan })
        }
      } else {
        throw new Error('Recovery operation is not implemented by the Phase 13 engine')
      }
    } else {
      const target = z
        .object({
          confirmation: z.literal('RESTORE-PRODUCTION'),
          maintenanceOperationId: z.uuid().optional(),
          environment: z.literal('production'),
          selector: z.union([
            z.object({ backupId: z.string().min(1).max(200) }).strict(),
            z.object({ targetTime: z.iso.datetime({ offset: true }) }).strict(),
          ]),
        })
        .strict()
        .parse(claimed.target)
      await changePostgresState('stop')
      await executeDatabaseRestore(recovery, {
        confirmation: target.confirmation,
        environment: target.environment,
        selector: target.selector,
      })
      await changePostgresState('start')
    }
    finishInfrastructureOperation(configuration.CONTROL_STATE_PATH, claimed.id, lease, {
      phase: 'recovery-verified',
      result: operationResult,
      status: 'completed',
    })
  } catch (error: unknown) {
    if (
      claimed.operationType === 'recovery' &&
      claimed.target.action === 'daily-protection' &&
      isDailyProtectionYieldError(error)
    ) {
      try {
        yieldDailyProtectionOperation(configuration.CONTROL_STATE_PATH, claimed.id, lease)
        console.log(JSON.stringify({ event: 'daily_protection_yielded', operationId: claimed.id }))
      } catch (yieldError: unknown) {
        console.error(
          JSON.stringify({
            event: 'daily_protection_yield_failed',
            message: safeErrorAttributes(yieldError).message,
            operationId: claimed.id,
          }),
        )
      }
      return true
    }
    const message = safeErrorAttributes(error).message
    finishInfrastructureOperation(configuration.CONTROL_STATE_PATH, claimed.id, lease, {
      errorSummary: message,
      phase: 'recovery-failed',
      result: operationResult,
      status: 'failed',
    })
    console.error(
      JSON.stringify({
        event: 'recovery_operation_failed',
        message,
        operationId: claimed.id,
      }),
    )
  } finally {
    if (heartbeat) clearInterval(heartbeat)
  }
  return true
}

async function executeClaimedDeployment() {
  const claimed = claimNextInfrastructureOperation(
    configuration.CONTROL_STATE_PATH,
    'deploy-agent:deployment',
    3_600,
    new Date(),
    ['deploy', 'rollback'],
  )
  if (!claimed) return false
  const lease = {
    fencingToken: claimed.fencingToken,
    leaseOwner: 'deploy-agent:deployment',
  }
  const running = startInfrastructureOperation(configuration.CONTROL_STATE_PATH, claimed.id, lease)
  try {
    await executeDeploymentOperation(
      running,
      lease,
      listRecoveryBackups(configuration.CONTROL_STATE_PATH, 100),
      deploymentPlatform,
      {
        backupFreshnessSeconds: deployment.DEPLOYMENT_BACKUP_MAX_AGE_SECONDS,
        backupReplicaPolicy: recovery.replicaPolicy,
        controlStatePath: configuration.CONTROL_STATE_PATH,
        journalPath: deployment.DEPLOYMENT_JOURNAL_PATH,
        leaseSeconds: 3_600,
        migrationPolicyPath: deployment.DEPLOYMENT_MIGRATION_POLICY_PATH,
      },
    )
    finishInfrastructureOperation(configuration.CONTROL_STATE_PATH, claimed.id, lease, {
      phase: 'deployment-verified',
      status: 'completed',
    })
  } catch (error: unknown) {
    const message = safeErrorAttributes(error).message
    finishInfrastructureOperation(configuration.CONTROL_STATE_PATH, claimed.id, lease, {
      errorSummary: message,
      phase: 'deployment-failed',
      status: 'failed',
    })
    console.error(
      JSON.stringify({
        event: 'deployment_operation_failed',
        message,
        operationId: claimed.id,
      }),
    )
  }
  return true
}

function reconcileInterruptedDeployments() {
  const interrupted = listInfrastructureOperations(configuration.CONTROL_STATE_PATH, {
    operationTypes: ['deploy', 'rollback'],
    statuses: ['needs-attention'],
  })
  for (const operation of interrupted) {
    requeueDeploymentOperationForReconciliation(configuration.CONTROL_STATE_PATH, operation.id)
  }
  return interrupted.length
}

let nextDailyLeaseCheck = 0
function reconcileInterruptedDailyProtection() {
  // A replacement agent can start before the interrupted job's last lease expires.
  // Only check between jobs, never while the local worker is running a backup.
  if (
    configuration.RECOVERY_POLLING_ENABLED === 'true' &&
    performance.now() >= nextDailyLeaseCheck
  ) {
    reconcileInfrastructureOperations(
      configuration.CONTROL_STATE_PATH,
      new Date(),
      'daily-protection',
    )
    nextDailyLeaseCheck = performance.now() + 60_000
  }
  const interrupted = listInfrastructureOperations(configuration.CONTROL_STATE_PATH, {
    operationTypes: ['recovery'],
    statuses: ['needs-attention'],
  }).filter((operation) => operation.target.action === 'daily-protection')
  for (const operation of interrupted)
    requeueDailyProtectionOperation(configuration.CONTROL_STATE_PATH, operation.id)
  return interrupted.length
}

let polling = false
let pollTimer: NodeJS.Timeout | undefined
async function poll() {
  if (polling) return
  polling = true
  try {
    if (deployment.DEPLOYMENT_POLLING_ENABLED === 'true') reconcileInterruptedDeployments()
    reconcileInterruptedDailyProtection()
    while (true) {
      const deployed =
        deployment.DEPLOYMENT_POLLING_ENABLED === 'true' ? await executeClaimedDeployment() : false
      const recovered =
        configuration.RECOVERY_POLLING_ENABLED === 'true' ? await executeClaimedRecovery() : false
      if (!recovered && !deployed) break
    }
  } finally {
    polling = false
  }
}

if (
  configuration.RECOVERY_POLLING_ENABLED === 'true' ||
  deployment.DEPLOYMENT_POLLING_ENABLED === 'true'
) {
  pollTimer = setInterval(() => void poll(), 1_000)
  void poll()
}

const server = createServer(async (request, response) => {
  if (request.method !== 'GET') {
    sendJson(response, 405, { error: 'method_not_allowed' })
    return
  }
  if (request.url === '/health' || request.url === '/capabilities') {
    const dockerReady = await pingDocker()
    const hostExecutor = readHostExecutorStatus(configuration.CONTROL_STATE_PATH)
    const healthy =
      dockerReady &&
      (deployment.DEPLOYMENT_POLLING_ENABLED === 'true' ||
        !hostExecutor.installed ||
        hostExecutor.healthy)
    sendJson(response, healthy ? 200 : 503, {
      allowedDockerRequests: [
        'GET /_ping',
        'GET /containers/<declared>/json',
        'GET /containers/<migration>/logs',
        'GET /images/<digest>/json',
        'POST /containers/<slot>/start|stop',
        'DELETE /containers/<inactive-slot>',
        'POST /containers/create?name=<inactive-slot>',
        'POST /containers/<openresty>/exec',
        'POST /containers/<openresty>/kill?signal=HUP',
        'POST /containers/<postgres>/stop',
        'POST /containers/<postgres>/start',
      ],
      contract: serviceIdentityContracts['deploy-agent'],
      deploymentEngine: 'phase-14-shared-blue-green',
      dockerReady,
      hostExecutor,
      mode: configuration.SITE_RUNTIME_MODE,
      productionOperations: true,
      recoveryEngine: 'phase-13',
      recoveryOperations: true,
      service: 'deploy-agent',
      status: healthy ? 'ok' : 'degraded',
    })
    return
  }
  sendJson(response, 404, { error: 'not_found' })
})

server.listen(configuration.DEPLOY_AGENT_PORT, configuration.DEPLOY_AGENT_HOST, () => {
  console.log(
    JSON.stringify({
      deploymentOperations: true,
      event: 'deploy_agent_started',
      mode: configuration.SITE_RUNTIME_MODE,
      port: configuration.DEPLOY_AGENT_PORT,
      recoveryOperations: true,
    }),
  )
})

function shutdown() {
  if (pollTimer) clearInterval(pollTimer)
  server.close((error) => {
    if (error) {
      console.error(
        JSON.stringify({ event: 'deploy_agent_shutdown_failed', ...safeErrorAttributes(error) }),
      )
      process.exitCode = 1
      return
    }
    process.exitCode = 0
  })
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
