import { readFileSync } from 'node:fs'
import { z } from 'zod'
import {
  getInfrastructureOperation,
  listRecoveryBackups,
  readDeploymentState,
  recordInfrastructureOperationDiagnostic,
} from '../../src/control-plane/control-state'
import { parseDeploymentConfiguration } from '../../src/deployment/configuration'
import { DockerDeploymentPlatform } from '../../src/deployment/docker-platform'
import { executeDeploymentOperation } from '../../src/deployment/engine'
import {
  mirroredPgBouncerReference,
  pgbouncerReleaseImageSchema,
} from '../../src/host-release/pgbouncer-image'
import { tcrRepository } from '../../src/host-release/tcr'
import { safeErrorAttributes } from '../../src/observability/telemetry'
import { backupReplicaPolicySchema } from '../../src/recovery/replica-policy'

async function main() {
  process.umask(0o007)
  const [operationId, leaseOwner, fence, mode] = process.argv.slice(2)
  const id = z.uuid().parse(operationId)
  const lease = {
    leaseOwner: z.string().min(1).parse(leaseOwner),
    fencingToken: z.coerce.number().int().positive().parse(fence),
  }
  const path = z.string().startsWith('/control-state/').parse(process.env.CONTROL_STATE_PATH)
  const operation = getInfrastructureOperation(path, id)
  if (
    operation?.status !== 'running' ||
    operation.leaseOwner !== lease.leaseOwner ||
    operation.fencingToken !== lease.fencingToken ||
    !operation.leaseExpiresAt ||
    operation.leaseExpiresAt <= new Date().toISOString()
  )
    throw new Error('Release worker has no active fenced operation')
  const configuration = parseDeploymentConfiguration(process.env)
  const mirror = process.env.DEPLOYMENT_RELEASE_MIRROR_REPOSITORY
  if (mirror && mirror !== tcrRepository(mirror.split('/')[0]))
    throw new Error('Release mirror must use the approved TCR repository')
  const platform = new DockerDeploymentPlatform(
    mirror
      ? parseDeploymentConfiguration({
          ...process.env,
          DEPLOYMENT_IMAGE_REPOSITORY: mirror,
          DEPLOYMENT_REGISTRY_TOKEN: undefined,
          DEPLOYMENT_REGISTRY_USERNAME: undefined,
        })
      : configuration,
    z.string().startsWith('/run/deploy-capability/').parse(process.env.DOCKER_SOCKET_PATH),
  )
  try {
    const pgbouncer = pgbouncerReleaseImageSchema.parse(
      JSON.parse(readFileSync('/app/host/ops/production/pgbouncer-image.json', 'utf8')) as unknown,
    )
    await platform.preparePgBouncerImage({
      ...pgbouncer,
      image: mirror
        ? mirroredPgBouncerReference(
            pgbouncer.image,
            z.string().parse(configuration.DEPLOYMENT_IMAGE_REPOSITORY),
            mirror,
          )
        : pgbouncer.image,
    })
    const runtime = readDeploymentState(path)
    const executing =
      mode === 'compensate'
        ? {
            ...operation,
            phase: 'executing',
            operationType: 'rollback' as const,
            target: { targetSha: runtime.lastSha, targetDigest: runtime.lastDigest },
          }
        : operation
    if (mode === 'verify') {
      const active = {
        sha: z.string().parse(runtime.currentSha),
        digest: z.string().parse(runtime.currentDigest),
        slot: z.enum(['blue', 'green']).parse(runtime.activeSlot),
      }
      await platform.smokeRelease(active)
      await platform.smokePublicEntry(active)
      return
    }
    await executeDeploymentOperation(executing, lease, listRecoveryBackups(path, 100), platform, {
      backupFreshnessSeconds: configuration.DEPLOYMENT_BACKUP_MAX_AGE_SECONDS,
      backupReplicaPolicy: backupReplicaPolicySchema.parse(process.env.BACKUP_REPLICA_POLICY),
      controlStatePath: path,
      journalPath: configuration.DEPLOYMENT_JOURNAL_PATH,
      leaseSeconds: 3600,
      migrationPolicyPath: configuration.DEPLOYMENT_MIGRATION_POLICY_PATH,
    })
  } catch (error: unknown) {
    const diagnostic = safeErrorAttributes(error)
    try {
      // The old coordinator can delete the container before collecting its logs.
      recordInfrastructureOperationDiagnostic(path, id, lease, diagnostic)
    } catch {
      console.error(JSON.stringify({ event: 'release_job_diagnostic_audit_failed' }))
    }
    throw error
  }
}
void main().catch((error: unknown) => {
  console.error(JSON.stringify({ event: 'release_job_failed', ...safeErrorAttributes(error) }))
  process.exitCode = 1
})
