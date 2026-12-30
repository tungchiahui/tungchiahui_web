import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, statfsSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import {
  appendControlAuditEvent,
  claimNextInfrastructureOperation,
  finishInfrastructureOperation,
  getInfrastructureOperation,
  heartbeatInfrastructureOperation,
  type InfrastructureOperation,
  readDeploymentState,
  startInfrastructureOperation,
} from '../control-plane/control-state'
import { redactTelemetryText, safeErrorAttributes } from '../observability/telemetry'
import {
  ensureHostReleaseImage,
  extractHostGeneration,
  hostGenerationDirectory,
  inspectReleaseImage,
  resolveHostRelease,
} from './artifacts'
import {
  type HostRelease,
  type HostSettings,
  hostSettingsSchema,
  type ProvisionRequest,
  releaseDigestSchema,
  releaseShaSchema,
  sameHostRelease,
  topologyFiles,
} from './contracts'
import {
  mirroredPgBouncerReference,
  pgbouncerReferenceFromTopology,
  pgbouncerReleaseImageSchema,
} from './pgbouncer-image'
import {
  hostCompose,
  inspectHostContainer,
  provisionHost,
  readHostEnvironment,
  runHostCommand,
  writeHostFile,
} from './provision'
import {
  type ConvergenceSnapshot,
  checkpointHostRelease,
  commitHostGeneration,
  convergenceSnapshotSchema,
  discardHostCandidate,
  readHostBootstrapBaseline,
  readHostCheckpoint,
  readHostGeneration,
  readHostRuntime,
  restoreHostGeneration,
  stageHostGeneration,
} from './state'
import { configuredTcr } from './tcr'

/** Redacted context suitable for durable audit and the host journal. */
export function describeHostReleaseFailure(step: string, error: unknown) {
  return { failureStep: step, ...safeErrorAttributes(error) }
}

export function assertReleaseCapacity(
  stats: Pick<ReturnType<typeof statfsSync>, 'blocks' | 'bavail' | 'bsize' | 'files' | 'ffree'>,
) {
  const available = Number(stats.bavail) * Number(stats.bsize)
  const fraction = Number(stats.bavail) / Number(stats.blocks)
  const inodeFraction = Number(stats.files) > 0 ? Number(stats.ffree) / Number(stats.files) : 1
  if (
    !Number.isSafeInteger(available) ||
    available < 4 * 1024 ** 3 ||
    !Number.isFinite(fraction) ||
    fraction <= 0.1 ||
    inodeFraction <= 0.1
  ) {
    throw new Error('Insufficient host disk space or inodes for a new release')
  }
  if (fraction <= 0.25 || inodeFraction <= 0.25) {
    console.warn(
      JSON.stringify({
        event: 'host_release_disk_pressure',
        availableBytes: available,
        availableInodes: Number(stats.ffree),
      }),
    )
  }
}

function checkHostCapacity(settings: HostSettings) {
  const roots = new Set([settings.dataRoot, settings.configRoot])
  // In the disposable foundation the Docker daemon is outside the test container.
  if (settings.manageSystemd) {
    const root = runHostCommand('docker', ['info', '--format', '{{.DockerRootDir}}']).stdout.trim()
    roots.add(z.string().startsWith('/').parse(root))
  }
  for (const root of roots) assertReleaseCapacity(statfsSync(root))
}

async function resolveDeploymentArtifacts(
  settings: HostSettings,
  repository: string,
  sha: string,
  digest: string,
  environment: Readonly<Record<string, string>>,
) {
  try {
    const mirror = configuredTcr(environment, repository)
    if (mirror) {
      const deadline = Date.now() + 300_000
      const release = await resolveHostRelease(
        mirror.repository,
        sha,
        digest,
        mirror.credentials,
        deadline,
      )
      const recovery = inspectReleaseImage(
        `${mirror.repository}-recovery@${release.recoveryDigest}`,
        release.recoverySha ?? release.sha,
      )
      if (recovery.Config.Labels?.['cn.tungchiahui.release-registry-mirror'] !== '1')
        throw new Error('Recovery image does not support registry mirrors')
      const directory = extractHostGeneration(settings, mirror.repository, release, true)
      const pgbouncer = pgbouncerReleaseImageSchema.parse(
        JSON.parse(
          readFileSync(join(directory, 'ops/production/pgbouncer-image.json'), 'utf8'),
        ) as unknown,
      )
      const topology = readFileSync(join(directory, 'ops/production/compose.yaml'), 'utf8')
      if (pgbouncer.image !== pgbouncerReferenceFromTopology(topology))
        throw new Error('PgBouncer manifest does not match its release topology')
      const pgbouncerImage = mirroredPgBouncerReference(
        pgbouncer.image,
        repository,
        mirror.repository,
      )
      const [image, imageDigest] = pgbouncerImage.split('@')
      await ensureHostReleaseImage(
        z.string().parse(image),
        releaseDigestSchema.parse(imageDigest),
        pgbouncer.sha,
        mirror.credentials,
        deadline,
      )
      console.log(JSON.stringify({ event: 'host_release_registry_selected', sha, registry: 'tcr' }))
      return { release, repository: mirror.repository, pgbouncerImage }
    }
  } catch (error: unknown) {
    console.warn(
      JSON.stringify({
        event: 'host_release_registry_fallback',
        sha,
        registry: 'ghcr',
        ...safeErrorAttributes(error),
      }),
    )
  }
  return { release: await resolveHostRelease(repository, sha, digest, environment), repository }
}

export function releaseServiceImage(current: string, candidate: string, preferMirror: boolean) {
  const digest = candidate.split('@')[1]
  return !preferMirror && digest && current.endsWith(`@${digest}`) ? current : candidate
}

function convergenceRequest(
  request: ProvisionRequest,
  before: ConvergenceSnapshot,
): ProvisionRequest {
  const preferMirror = request.releaseMirrorRepository !== undefined
  let pgbouncerImage = request.pgbouncerImage
  try {
    const topology = readFileSync(join(request.sourceRoot, 'ops/production/compose.yaml'), 'utf8')
    const source = pgbouncerReferenceFromTopology(topology)
    const running = pgbouncerReferenceFromTopology(before.files['compose.yaml'] ?? '')
    const target = releaseServiceImage(running, pgbouncerImage ?? source, preferMirror)
    pgbouncerImage = target === source ? undefined : target
  } catch {
    // Legacy topology is handled by the ordinary provision path.
  }
  const { pgbouncerImage: _, ...other } = request
  return {
    ...other,
    serviceImage: releaseServiceImage(before.serviceImage, request.serviceImage, preferMirror),
    recoveryImage: releaseServiceImage(before.recoveryImage, request.recoveryImage, preferMirror),
    ...(pgbouncerImage === undefined ? {} : { pgbouncerImage }),
  }
}

export function hostControlPath(settings: HostSettings) {
  return join(settings.dataRoot, 'control-state/control.db')
}

export function captureHostConvergence(settings: HostSettings): ConvergenceSnapshot {
  const runtime = readDeploymentState(hostControlPath(settings))
  const image = (service: string) => {
    const container = inspectHostContainer(`${settings.projectName}-${service}-1`)
    if (!container) throw new Error('Required host service is missing')
    return container.Config.Image
  }
  const hostRuntime = readHostRuntime(hostControlPath(settings))
  return convergenceSnapshotSchema.parse({
    hostSha: hostRuntime.current_sha,
    hostPreviousSha: hostRuntime.previous_sha,
    deploymentPollingEnabled:
      inspectHostContainer(`${settings.projectName}-deploy-agent-1`)?.deploymentPollingEnabled ??
      false,
    serviceImage: image('control-api'),
    recoveryImage: image('deploy-agent'),
    postgresImage: image('postgres'),
    webImage: image(`web-${runtime.activeSlot}`),
    webDigest: z.string().parse(runtime.currentDigest),
    sha: z.string().parse(runtime.currentSha),
    files: Object.fromEntries(
      topologyFiles.map((file) => [file, readFileSync(join(settings.configRoot, file), 'utf8')]),
    ),
    backupScheduleEnabled:
      settings.manageSystemd &&
      runHostCommand('systemctl', ['is-enabled', 'tungchiahui-backup.timer'], {}, true).status ===
        0,
    maintenanceScheduleEnabled:
      settings.manageSystemd &&
      runHostCommand('systemctl', ['is-enabled', 'tungchiahui-retention-cleanup.timer'], {}, true)
        .status === 0,
  })
}

export function releaseProvisionRequest(
  settings: HostSettings,
  repository: string,
  release: HostRelease,
  before: ConvergenceSnapshot,
): ProvisionRequest {
  return {
    settings,
    sourceRoot: hostGenerationDirectory(settings, release.sha),
    sha: release.sha,
    webImage: `${repository}@${release.webDigest}`,
    webDigest: release.webDigest,
    serviceImage: `${repository}-service@${release.serviceDigest}`,
    recoveryImage: `${repository}-recovery@${release.recoveryDigest}`,
    postgresImage: before.postgresImage,
    mode: 'services',
    backupScheduleEnabled: before.backupScheduleEnabled,
    maintenanceScheduleEnabled: before.maintenanceScheduleEnabled,
  }
}

export function probeHostGeneration(settings: HostSettings, sha: string) {
  const directory = hostGenerationDirectory(settings, sha)
  const probe = spawnSync(
    join(directory, 'node'),
    [join(directory, 'host-coordinator.cjs'), '--probe'],
    {
      env: {
        NODE_ENV: 'production',
        PATH: '/usr/sbin:/usr/bin:/sbin:/bin',
        HOST_RELEASE_SETTINGS: JSON.stringify(settings),
      },
      encoding: 'utf8',
      timeout: 30_000,
      maxBuffer: 1024 * 1024,
    },
  )
  if (
    probe.status !== 0 ||
    probe.stdout.trim() !== JSON.stringify({ protocol: 1, status: 'ready' })
  )
    throw new Error('Candidate host executor failed its startup contract')
}

/** Return only an explicit sanitized release-job failure, never raw container output. */
export function parseReleaseJobFailure(logs: string) {
  const schema = z
    .object({
      event: z.literal('release_job_failed'),
      error_type: z.string().min(1).max(100),
      message: z.string().min(1).max(500),
    })
    .strict()
  for (const line of logs.split('\n').reverse()) {
    let raw: unknown
    try {
      raw = JSON.parse(line) as unknown
    } catch {
      continue
    }
    const parsed = schema.safeParse(raw)
    if (parsed.success)
      return {
        error_type: parsed.data.error_type,
        message: redactTelemetryText(parsed.data.message),
      }
  }
  return null
}

export function executeWebJob(
  request: ProvisionRequest,
  operation: InfrastructureOperation,
  owner: string,
  mode: 'compensate' | 'verify' | undefined = undefined,
) {
  const name = `${request.settings.projectName}-release-${operation.id}`
  // Only the declared deploy-agent service supplies Docker capability and role-specific env.
  hostCompose(request, [
    'run',
    '--detach',
    '--no-deps',
    '--name',
    name,
    ...(request.releaseMirrorRepository
      ? ['--env', `DEPLOYMENT_RELEASE_MIRROR_REPOSITORY=${request.releaseMirrorRepository}`]
      : []),
    '--entrypoint',
    'node',
    'deploy-agent',
    'dist/release-job.cjs',
    operation.id,
    owner,
    String(operation.fencingToken),
    ...(mode ? [mode] : []),
  ])
  try {
    const result = runHostCommand('docker', ['wait', name])
    if (result.stdout.trim() !== '0') {
      const logs = runHostCommand('docker', ['logs', '--tail', '80', name], {}, true)
      const diagnostic = parseReleaseJobFailure([logs.stdout, logs.stderr].join('\n'))
      if (diagnostic)
        throw new Error(
          'Shared deployment engine failed (' + diagnostic.error_type + '): ' + diagnostic.message,
        )
      throw new Error('Shared deployment engine failed; inspect release_job_diagnostic audit event')
    }
  } finally {
    runHostCommand('docker', ['rm', '--force', name], {}, true)
  }
}

export function restoreHostConvergence(
  settings: HostSettings,
  before: ConvergenceSnapshot,
  operationId: string,
) {
  // The durable snapshot contains fixed, nonsecret topology only; canonical .env is never copied.
  const directory = join(settings.configRoot, 'host-runtime/rollback', z.uuid().parse(operationId))
  mkdirSync(join(directory, 'ops/production'), { recursive: true, mode: 0o700 })
  for (const file of topologyFiles)
    writeHostFile(join(directory, 'ops/production', file), before.files[file] ?? '', 0, 0, 0o600)
  const request: ProvisionRequest = {
    settings,
    sourceRoot: directory,
    sha: before.sha,
    webImage: before.webImage,
    webDigest: before.webDigest,
    serviceImage: before.serviceImage,
    recoveryImage: before.recoveryImage,
    postgresImage: before.postgresImage,
    mode: 'services',
    // The failed release may already have recorded expand migrations. Restore the previous
    // topology/services without replaying that release's now-stale migration journal.
    applyMigrations: false,
    deploymentPollingEnabled: before.deploymentPollingEnabled,
    backupScheduleEnabled: before.backupScheduleEnabled,
    maintenanceScheduleEnabled: before.maintenanceScheduleEnabled,
  }
  provisionHost(request)
}

/** Ordered list of fixed, nonsecret convergence fields that differ from the durable snapshot. */
export function convergenceDifferences(
  before: ConvergenceSnapshot,
  after: ConvergenceSnapshot,
): string[] {
  const differences: string[] = []
  for (const field of [
    'sha',
    'webDigest',
    'webImage',
    'serviceImage',
    'recoveryImage',
    'postgresImage',
    'hostSha',
    'hostPreviousSha',
    'deploymentPollingEnabled',
    'backupScheduleEnabled',
    'maintenanceScheduleEnabled',
  ] as const) {
    if (before[field] !== after[field]) differences.push(field)
  }
  for (const file of topologyFiles)
    if (before.files[file] !== after.files[file]) differences.push(`files.${file}`)
  return differences
}

/**
 * Restore Web traffic to the snapshot's release through the shared deployment engine.
 * The engine already records this as a synthetic rollback against the retained previous slot.
 */
export function compensateStaleWebRelease(input: {
  settings: HostSettings
  repository: string
  release: HostRelease
  before: ConvergenceSnapshot
  operation: InfrastructureOperation
  owner: string
  mirror?: Pick<ProvisionRequest, 'pgbouncerImage' | 'releaseMirrorRepository'>
}) {
  const current = readDeploymentState(hostControlPath(input.settings))
  if (current.currentSha === input.before.sha && current.currentDigest === input.before.webDigest)
    return false
  if (current.lastSha !== input.before.sha || current.lastDigest !== input.before.webDigest)
    throw new Error('Previous Web release unavailable for compensation')
  executeWebJob(
    {
      ...releaseProvisionRequest(input.settings, input.repository, input.release, input.before),
      ...input.mirror,
    },
    input.operation,
    input.owner,
    'compensate',
  )
  return true
}

export async function coordinateNextHostRelease(input: HostSettings, owner: string) {
  const settings = hostSettingsSchema.parse(input)
  const path = hostControlPath(settings)
  const claimed = claimNextInfrastructureOperation(path, owner, 3600, new Date(), [
    'deploy',
    'rollback',
  ])
  if (!claimed) return false
  const lease = { leaseOwner: owner, fencingToken: claimed.fencingToken }
  const operation = startInfrastructureOperation(path, claimed.id, lease)
  let failureStep = 'resolve-artifacts'
  let checkpoint = readHostCheckpoint(path, operation.id)
  let selected: Awaited<ReturnType<typeof resolveDeploymentArtifacts>> | undefined
  try {
    const environment = readHostEnvironment({ settings })
    const repository = z
      .string()
      .regex(/^[-a-z0-9.:/_]+$/)
      .parse(environment.TUNGCHIAHUI_DEPLOYMENT_IMAGE_REPOSITORY)
    const target =
      operation.operationType === 'deploy'
        ? z
            .object({ gitSha: releaseShaSchema, imageDigest: releaseDigestSchema })
            .strict()
            .parse(operation.target)
        : (() => {
            const t = z
              .object({ targetSha: releaseShaSchema, targetDigest: releaseDigestSchema })
              .strict()
              .parse(operation.target)
            return { gitSha: t.targetSha, imageDigest: t.targetDigest }
          })()
    const baseline = readHostBootstrapBaseline(path)
    const baselineRollback =
      operation.operationType === 'rollback' &&
      baseline?.sha === target.gitSha &&
      baseline.digest === target.imageDigest
    const installedSha = readHostRuntime(path).current_sha
    const bridge = baselineRollback
      ? readHostGeneration(path, releaseShaSchema.parse(installedSha))
      : null
    // Never block rollback or reconciliation of an already checkpointed release.
    if (!checkpoint && operation.operationType === 'deploy') {
      failureStep = 'disk-preflight'
      checkHostCapacity(settings)
      failureStep = 'resolve-artifacts'
    }
    selected = await resolveDeploymentArtifacts(
      settings,
      repository,
      bridge?.sha ?? target.gitSha,
      bridge?.webDigest ?? target.imageDigest,
      environment,
    )
    const { release } = selected
    if (checkpoint && !sameHostRelease(checkpoint.release, release))
      throw new Error('Durable release manifest changed during replay')
    const before = checkpoint?.before ?? captureHostConvergence(settings)
    if (!checkpoint) {
      extractHostGeneration(settings, selected.repository, release)
      checkpointHostRelease(path, operation.id, lease, release, before, 'prepared')
      checkpoint = readHostCheckpoint(path, operation.id)
    }
    if (
      readFileSync(
        join(hostGenerationDirectory(settings, release.sha), 'ops/production/pgbackrest.conf'),
        'utf8',
      ) !== before.files['pgbackrest.conf']
    )
      throw new Error('PostgreSQL backup configuration requires explicit server maintenance')
    // The shared engine applies and verifies the full journal before Web verification.
    // Host convergence only updates its fixed resources and services.
    const request = {
      ...releaseProvisionRequest(settings, selected.repository, release, before),
      ...(selected.pgbouncerImage === undefined
        ? {}
        : {
            pgbouncerImage: selected.pgbouncerImage,
            releaseMirrorRepository: selected.repository,
          }),
      applyMigrations: false,
    }
    heartbeatInfrastructureOperation(path, operation.id, lease, 3600)
    if (checkpoint?.phase === 'compensating' || checkpoint?.phase === 'reverted')
      throw new Error('Interrupted failed release requires compensation')
    failureStep = 'web-engine'
    if (checkpoint?.phase === 'prepared') {
      executeWebJob(request, operation, owner)
      checkpointHostRelease(path, operation.id, lease, release, before, 'web-verified')
    }
    // Applying twice is safe; Docker only recreates services whose immutable image/config changed.
    failureStep = 'converge-services'
    provisionHost(convergenceRequest(request, before))
    checkpointHostRelease(path, operation.id, lease, release, before, 'services-verified')
    failureStep = 'post-convergence-smoke'
    executeWebJob(
      request,
      getInfrastructureOperation(path, operation.id) ?? operation,
      owner,
      'verify',
    )
    failureStep = 'candidate-executor-startup'
    probeHostGeneration(settings, release.sha)
    stageHostGeneration(path, release, { operationId: operation.id, ...lease })
    commitHostGeneration(path, release.sha, { operationId: operation.id, ...lease })
    checkpointHostRelease(path, operation.id, lease, release, before, 'committed')
    finishInfrastructureOperation(path, operation.id, lease, {
      status: 'completed',
      phase: baselineRollback ? 'bootstrap-baseline-web-restored' : 'deployment-verified',
      result: {
        hostRelease: {
          sha: baselineRollback ? target.gitSha : release.sha,
          webDigest: baselineRollback ? target.imageDigest : release.webDigest,
          serviceDigest: release.serviceDigest,
          recoveryDigest: release.recoveryDigest,
          serviceSha: release.serviceSha ?? release.sha,
          recoverySha: release.recoverySha ?? release.sha,
          status: baselineRollback ? 'retained-web-restored' : 'converged',
          executorSha: release.sha,
        },
      },
    })
    console.log(
      JSON.stringify({
        event: 'host_release_completed',
        operationId: operation.id,
        sha: release.sha,
      }),
    )
  } catch (error: unknown) {
    const failure = describeHostReleaseFailure(failureStep, error)
    checkpoint = readHostCheckpoint(path, operation.id)
    if (checkpoint) {
      try {
        appendControlAuditEvent(path, {
          actorId: owner,
          createdAt: new Date().toISOString(),
          details: failure,
          eventType: 'host_release_execution_failed',
          operationId: operation.id,
          outcome: 'failed',
        })
      } catch {
        console.error(
          JSON.stringify({ event: 'host_release_failure_audit_failed', operationId: operation.id }),
        )
      }
    }
    let restored = false
    if (checkpoint) {
      try {
        checkpointHostRelease(
          path,
          operation.id,
          lease,
          checkpoint.release,
          checkpoint.before,
          'compensating',
        )
        const environment = readHostEnvironment({ settings })
        const repository = z.string().parse(environment.TUNGCHIAHUI_DEPLOYMENT_IMAGE_REPOSITORY)
        compensateStaleWebRelease({
          settings,
          repository: selected?.repository ?? repository,
          ...(selected?.pgbouncerImage === undefined
            ? {}
            : {
                mirror: {
                  pgbouncerImage: selected.pgbouncerImage,
                  releaseMirrorRepository: selected.repository,
                },
              }),
          release: checkpoint.release,
          before: checkpoint.before,
          operation: getInfrastructureOperation(path, operation.id) ?? operation,
          owner,
        })
        restoreHostConvergence(settings, checkpoint.before, operation.id)
        restoreHostGeneration(path, checkpoint.before.hostSha, checkpoint.before.hostPreviousSha, {
          operationId: operation.id,
          ...lease,
        })
        discardHostCandidate(path)
        checkpointHostRelease(
          path,
          operation.id,
          lease,
          checkpoint.release,
          checkpoint.before,
          'reverted',
        )
        restored = true
      } catch (compensationError: unknown) {
        const diagnostic = describeHostReleaseFailure('compensating', compensationError)
        console.error(
          JSON.stringify({
            event: 'host_release_compensation_failed',
            operationId: operation.id,
            ...diagnostic,
          }),
        )
        try {
          appendControlAuditEvent(path, {
            actorId: owner,
            createdAt: new Date().toISOString(),
            details: diagnostic,
            eventType: 'host_release_compensation_failed',
            operationId: operation.id,
            outcome: 'failed',
          })
        } catch {
          console.error(
            JSON.stringify({
              event: 'host_release_compensation_audit_failed',
              operationId: operation.id,
            }),
          )
        }
        // Preserve the durable checkpoint and recovery-required status.
      }
    }
    finishInfrastructureOperation(path, operation.id, lease, {
      status: 'failed',
      phase: !checkpoint
        ? 'host-release-rejected'
        : restored
          ? 'host-release-reverted'
          : 'host-release-recovery-required',
      errorSummary: !checkpoint
        ? `Release refused at ${failureStep} before runtime changes`
        : restored
          ? `Full release failed at ${failureStep}; previous Web and independent services restored`
          : `Full release failed at ${failureStep}; inspect server host executor and durable checkpoint`,
    })
    console.error(
      JSON.stringify({
        event: 'host_release_failed',
        operationId: operation.id,
        restored,
        ...failure,
      }),
    )
  }
  return true
}
