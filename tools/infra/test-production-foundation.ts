import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { createHash, generateKeyPairSync } from 'node:crypto'
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { z } from 'zod'
import type { ActorIdentity } from '../../src/control-plane/contracts'
import {
  checkpointRecoveryOperation,
  claimNextInfrastructureOperation,
  createConsistentControlStateSnapshot,
  createInfrastructureOperation,
  finishInfrastructureOperation,
  getInfrastructureOperation,
  initializeControlState,
  inspectControlStateSnapshot,
  listControlAuditEvents,
  listRecoveryBackups,
  readDeploymentState,
  reconcileInfrastructureOperations,
  recordRecoveryBackup,
  requeueDeploymentOperationForReconciliation,
  restoreControlStateSnapshot,
  startInfrastructureOperation,
} from '../../src/control-plane/control-state'
import { createPostgresScramVerifier } from '../../src/database/postgres-scram'
import { seedDevelopmentDatabase } from '../../src/database/seed'
import { extractHostGeneration, hostGenerationDirectory } from '../../src/host-release/artifacts'
import { hostSettingsSchema } from '../../src/host-release/contracts'
import {
  captureHostConvergence,
  convergenceDifferences,
  hostControlPath,
  releaseProvisionRequest,
} from '../../src/host-release/coordinator'
import { provisionHost } from '../../src/host-release/provision'
import { readReleasePull, setReleasePullEnabled } from '../../src/host-release/publication-state'
import { recoverHostRelease } from '../../src/host-release/recovery'
import { pollPublishedRelease } from '../../src/host-release/release-pull'
import {
  acquireHostExecutor,
  checkpointHostRelease,
  commitHostGeneration,
  initializeHostReleaseState,
  readHostCheckpoint,
  readHostExecutorStatus,
  readHostGeneration,
  readHostRuntime,
  recordHostBootstrapBaseline,
  releaseHostExecutor,
  restoreHostGeneration,
  stageHostGeneration,
} from '../../src/host-release/state'
import {
  type PostgresMaintenanceImage,
  type PostgresMaintenanceTarget,
  postgresMaintenanceTargetSchema,
} from '../../src/maintenance/postgres-contracts'
import { executePostgresMaintenance } from '../../src/maintenance/postgres-engine'
import { HostPostgresMaintenance } from '../../src/maintenance/postgres-host'
import { SearchIndexRepository } from '../../src/search/repository'
import {
  executeServerMigrationOperation,
  type ServerMigrationPlatform,
} from '../../src/server-migration/engine'
import { controlRequest, isTransientControlRequestFailure } from '../control/client'
import { selectImageRegistryReference } from './image-reference'

const input = z
  .object({
    PHASE12_TRIVY_CACHE_ROOT: z.literal('/trivy-cache').optional(),
    PHASE12_GIT_SHA: z.string().regex(/^[a-f0-9]{40}$/),
    PHASE12_HOST_GID: z.coerce.number().int().nonnegative(),
    PHASE12_HOST_ROOT: z.string().startsWith('/'),
    PHASE12_HOST_UID: z.coerce.number().int().nonnegative(),
    PHASE12_ORIGIN_PORT: z.coerce.number().int().min(1024).max(65_535),
    PHASE15_REGISTRY_PORT: z.coerce.number().int().min(1024).max(65_535),
    PHASE17_TARGET_ORIGIN_PORT: z.coerce.number().int().min(1024).max(65_535),
  })
  .parse(process.env)

const projectName = `tungchiahui-phase12-${process.pid}`
const registryContainer = `${projectName}-registry`
const registryImage =
  'registry:3.0.0@sha256:6c5666b861f3505b116bb9aa9b25175e71210414bd010d92035ff64018f9457e'
const registryRepository = `127.0.0.1:${String(input.PHASE15_REGISTRY_PORT)}/tungchiahui-web`
const registryTag = `${registryRepository}:${input.PHASE12_GIT_SHA}`
let registryDigest = ''
let serviceRegistryDigest = ''
let recoveryRegistryDigest = ''
let initialRegistryDigest = ''
let initialServiceRegistryDigest = ''
let initialRecoveryRegistryDigest = ''
const initialSha = input.PHASE12_GIT_SHA === 'a'.repeat(40) ? 'b'.repeat(40) : 'a'.repeat(40)
const webImage = `tungchiahui-web:${input.PHASE12_GIT_SHA}`
const serviceImage = `tungchiahui-services:${input.PHASE12_GIT_SHA}`
const initialWebImage = `tungchiahui-web:${initialSha}`
const initialServiceImage = `tungchiahui-services:${initialSha}`
const staleServiceImage = `${projectName}-stale-service:test`
const serviceRegistryTag = `${registryRepository}-service:${input.PHASE12_GIT_SHA}`
const recoveryImage = `tungchiahui-recovery:${input.PHASE12_GIT_SHA}`
const postgresImage = `tungchiahui-postgres:${input.PHASE12_GIT_SHA}`
const pgbouncerImage = `tungchiahui-pgbouncer:${input.PHASE12_GIT_SHA}`
let pgbouncerRegistryReference = ''
const initialRecoveryImage = `tungchiahui-recovery:${initialSha}`
const initialPostgresImage = `tungchiahui-postgres:${initialSha}`
const trivyImage =
  'aquasec/trivy@sha256:62b1e65e8869bc4b4c6aa4fa2b21595256c7c2f6018a9d9ad61caf87187c1969'
const configRoot = join(input.PHASE12_HOST_ROOT, 'etc')
const dataRoot = join(input.PHASE12_HOST_ROOT, 'var')
const secretRoot = join(configRoot, 'secrets')
const workRoot = join(input.PHASE12_HOST_ROOT, 'work')
const identityPath = join(workRoot, 'age-identity.txt')
let migrationBackupEnvironment: Record<string, string> = {}
const migrationBackupS3 = `${projectName}-migration-backup-s3`
const productionEnvPath = join(configRoot, '.env')
const targetProjectName = `tungchiahui-phase17-target-${process.pid}`
const targetRoot = join(input.PHASE12_HOST_ROOT, 'phase17-target')
const targetConfigRoot = join(targetRoot, 'etc')
const targetDataRoot = join(targetRoot, 'var')
const targetSecretRoot = join(targetConfigRoot, 'secrets')
const targetWorkRoot = join(targetRoot, 'work')
const targetProductionEnvPath = join(targetConfigRoot, '.env')

for (const directory of [configRoot, dataRoot, secretRoot, workRoot]) {
  mkdirSync(directory, { mode: 0o755, recursive: true })
}
for (const directory of [targetConfigRoot, targetDataRoot, targetSecretRoot, targetWorkRoot]) {
  mkdirSync(directory, { mode: 0o755, recursive: true })
}
chmodSync(input.PHASE12_HOST_ROOT, 0o755)

function execute(
  executable: string,
  arguments_: readonly string[],
  options: Readonly<{
    allowFailure?: boolean
    environment?: Readonly<Record<string, string>>
    input?: string
  }> = {},
) {
  const result = spawnSync(executable, arguments_, {
    encoding: 'utf8',
    env: { ...process.env, ...options.environment },
    input: options.input,
    maxBuffer: 64 * 1_024 * 1_024,
  })
  if (result.error) throw result.error
  if (result.status !== 0 && options.allowFailure !== true) {
    throw new Error(
      `${executable} ${arguments_.join(' ')} failed (${String(result.status)}):\n${result.stdout}\n${result.stderr}`,
    )
  }
  return Object.freeze({
    status: result.status ?? 1,
    stderr: result.stderr,
    stdout: result.stdout,
  })
}

function composeEnvironment() {
  const socket = execute('stat', ['--format=%g', '/var/run/docker.sock']).stdout.trim()
  return {
    TUNGCHIAHUI_BLUE_CONTAINER_NAME: `${projectName}-web-blue-1`,
    TUNGCHIAHUI_BLUE_DEPLOYMENT_SHA: initialSha,
    TUNGCHIAHUI_CONFIG_ROOT: configRoot,
    TUNGCHIAHUI_CONTENT_POLLING_ENABLED: 'false',
    TUNGCHIAHUI_CONTROL_RATE_LIMIT_PER_MINUTE: '1000',
    TUNGCHIAHUI_DATA_ROOT: dataRoot,
    TUNGCHIAHUI_DEPLOYMENT_ARTICLE_PATH: '/blog/phase-3-seed',
    TUNGCHIAHUI_DEPLOYMENT_ASSET_PATH: '/docs/ros2/core/index.html',
    TUNGCHIAHUI_DEPLOYMENT_BACKUP_MAX_AGE_SECONDS: '86400',
    TUNGCHIAHUI_DEPLOYMENT_IMAGE_REPOSITORY: registryRepository,
    TUNGCHIAHUI_DEPLOYMENT_SEARCH_QUERY: 'ROS2_Control',
    TUNGCHIAHUI_DOCKER_SOCKET_GID: socket,
    TUNGCHIAHUI_GREEN_CONTAINER_NAME: `${projectName}-web-green-1`,
    TUNGCHIAHUI_GREEN_DEPLOYMENT_SHA: initialSha,
    TUNGCHIAHUI_MIGRATION_CONTAINER_NAME: `${projectName}-database-migrate-1`,
    TUNGCHIAHUI_OPENRESTY_CONTAINER_NAME: `${projectName}-openresty-1`,
    TUNGCHIAHUI_ORIGIN_PORT: String(input.PHASE12_ORIGIN_PORT),
    TUNGCHIAHUI_OBSERVABILITY_BACKUP_MAX_AGE_SECONDS: '86400',
    TUNGCHIAHUI_OBSERVABILITY_DISK_CRITICAL_PERCENT: '99',
    TUNGCHIAHUI_OBSERVABILITY_INTERVAL_SECONDS: '10',
    TUNGCHIAHUI_OBSERVABILITY_JOB_MAX_AGE_SECONDS: '3600',
    TUNGCHIAHUI_OBSERVABILITY_LATENCY_WARNING_MS: '10000',
    TUNGCHIAHUI_OBSERVABILITY_ORIGIN_HOSTNAME: 'localhost',
    TUNGCHIAHUI_OBSERVABILITY_ORIGIN_IPV6_REQUIRED: 'false',
    TUNGCHIAHUI_OBSERVABILITY_ORIGIN_SERVER_NAME: 'ddns.tungchiahui.cn',
    TUNGCHIAHUI_OBSERVABILITY_ORIGIN_URL: 'http://openresty:8082/api/ready',
    TUNGCHIAHUI_OBSERVABILITY_PUBLIC_ASSET_PATH: '/api/assets/monitoring/health.svg',
    TUNGCHIAHUI_OBSERVABILITY_PUBLIC_SERVER_NAME: 'www.tungchiahui.cn',
    TUNGCHIAHUI_OBSERVABILITY_PUBLIC_URL: 'http://openresty:8082/',
    TUNGCHIAHUI_OBSERVABILITY_RESTORE_DRILL_MAX_AGE_SECONDS: '86400',
    TUNGCHIAHUI_OBSERVABILITY_RESTORE_DRILL_TIMESTAMP: new Date().toISOString(),
    TUNGCHIAHUI_POSTGRES_CONTAINER_NAME: `${projectName}-postgres-1`,
    TUNGCHIAHUI_POSTGRES_IMAGE: initialPostgresImage,
    TUNGCHIAHUI_PRODUCTION_ENV_FILE: productionEnvPath,
    TUNGCHIAHUI_RECOVERY_IMAGE: initialRecoveryImage,
    TUNGCHIAHUI_SEARCH_POLLING_ENABLED: 'false',
    TUNGCHIAHUI_SECRET_DIRECTORY: secretRoot,
    TUNGCHIAHUI_SERVICE_IMAGE: initialServiceImage,
    TUNGCHIAHUI_WEB_BLUE_IMAGE: initialWebImage,
    TUNGCHIAHUI_WEB_BLUE_DIGEST: initialRegistryDigest,
    TUNGCHIAHUI_WEB_GREEN_DIGEST: initialRegistryDigest,
    TUNGCHIAHUI_WEB_GREEN_IMAGE: initialWebImage,
  }
}

function compose(
  arguments_: readonly string[],
  allowFailure = false,
  environment: Readonly<Record<string, string>> = {},
) {
  return execute(
    'docker',
    [
      'compose',
      '--env-file',
      productionEnvPath,
      '--project-name',
      projectName,
      '--file',
      join(configRoot, 'compose.yaml'),
      ...arguments_,
    ],
    { allowFailure, environment: { ...composeEnvironment(), ...environment } },
  )
}

function targetComposeEnvironment() {
  const socket = execute('stat', ['--format=%g', '/var/run/docker.sock']).stdout.trim()
  return {
    ...composeEnvironment(),
    TUNGCHIAHUI_BLUE_CONTAINER_NAME: `${targetProjectName}-web-blue-1`,
    TUNGCHIAHUI_CONFIG_ROOT: targetConfigRoot,
    TUNGCHIAHUI_DATA_ROOT: targetDataRoot,
    TUNGCHIAHUI_DOCKER_SOCKET_GID: socket,
    TUNGCHIAHUI_GREEN_CONTAINER_NAME: `${targetProjectName}-web-green-1`,
    TUNGCHIAHUI_BLUE_DEPLOYMENT_SHA: input.PHASE12_GIT_SHA,
    TUNGCHIAHUI_GREEN_DEPLOYMENT_SHA: input.PHASE12_GIT_SHA,
    TUNGCHIAHUI_MIGRATION_CONTAINER_NAME: `${targetProjectName}-database-migrate-1`,
    TUNGCHIAHUI_OPENRESTY_CONTAINER_NAME: `${targetProjectName}-openresty-1`,
    TUNGCHIAHUI_ORIGIN_BIND_ADDRESS: '::1',
    TUNGCHIAHUI_ORIGIN_PORT: String(input.PHASE17_TARGET_ORIGIN_PORT),
    TUNGCHIAHUI_POSTGRES_CONTAINER_NAME: `${targetProjectName}-postgres-1`,
    TUNGCHIAHUI_POSTGRES_IMAGE: postgresImage,
    TUNGCHIAHUI_PRODUCTION_ENV_FILE: targetProductionEnvPath,
    TUNGCHIAHUI_SECRET_DIRECTORY: targetSecretRoot,
    TUNGCHIAHUI_RECOVERY_IMAGE: recoveryImage,
    TUNGCHIAHUI_SERVICE_IMAGE: serviceImage,
    TUNGCHIAHUI_WEB_BLUE_IMAGE: webImage,
    TUNGCHIAHUI_WEB_BLUE_DIGEST: registryDigest,
    TUNGCHIAHUI_WEB_GREEN_DIGEST: registryDigest,
    TUNGCHIAHUI_WEB_GREEN_IMAGE: webImage,
  }
}

function targetCompose(arguments_: readonly string[], allowFailure = false) {
  return execute(
    'docker',
    [
      'compose',
      '--env-file',
      targetProductionEnvPath,
      '--project-name',
      targetProjectName,
      '--file',
      join(targetConfigRoot, 'compose.yaml'),
      ...arguments_,
    ],
    { allowFailure, environment: targetComposeEnvironment() },
  )
}

function expect(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function createProductionEnv() {
  execute('age-keygen', ['--output', identityPath])
  chmodSync(identityPath, 0o600)
  const recipient = execute('age-keygen', ['--y', identityPath]).stdout.trim()
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const publicJwk = publicKey.export({ format: 'jwk' })
  const privateJwk = privateKey.export({ format: 'jwk' })
  writeFileSync(join(workRoot, 'operator-private.json'), JSON.stringify(privateJwk), {
    mode: 0o600,
  })
  const operatorKeys = JSON.stringify([
    {
      actorId: 'phase12-production-like-operator',
      capabilities: [
        'status:read',
        'infrastructure-operation:create',
        'infrastructure-operation:read',
      ],
      keyId: 'phase12-test-operator',
      publicKeyJwk: publicJwk,
    },
  ])
  const githubPolicy = JSON.stringify([
    {
      audience: 'tungchiahui-control-api',
      capabilities: ['translation:read'],
      environment: 'production',
      issuer: 'https://token.actions.githubusercontent.com',
      jwksUrl: 'https://token.actions.githubusercontent.com/.well-known/jwks',
      ref: 'refs/heads/main',
      repository: 'tungchiahui/tungchiahui_web',
      workflowRef: 'tungchiahui/tungchiahui_web/.github/workflows/translation.yml@refs/heads/main',
    },
    {
      audience: 'tungchiahui-control-api',
      capabilities: [
        'status:read',
        'infrastructure-operation:create',
        'infrastructure-operation:read',
      ],
      environment: 'production',
      issuer: 'https://token.actions.githubusercontent.com',
      jwksUrl: 'https://token.actions.githubusercontent.com/.well-known/jwks',
      ref: 'refs/heads/main',
      repository: 'tungchiahui/tungchiahui_web',
      workflowRef: 'tungchiahui/tungchiahui_web/.github/workflows/release.yml@refs/heads/main',
    },
  ])
  const testPassword = 'phase12-disposable-password'
  const testSecret = 'phase12-disposable-revalidation-secret-value'
  const repositoryCipher = `phase13-disposable-pgbackrest-cipher-${'x'.repeat(48)}`
  const appPassword = 'phase12-disposable-app-password-0001'
  const controlPassword = 'phase12-disposable-control-password-0001'
  const migratorPassword = 'phase12-disposable-migrator-password-0001'
  const workerPassword = 'phase12-disposable-worker-password-0001'
  const scramVerifiers = {
    app: createPostgresScramVerifier(appPassword),
    control: createPostgresScramVerifier(controlPassword),
    migrator: createPostgresScramVerifier(migratorPassword),
    worker: createPostgresScramVerifier(workerPassword),
  }
  const pgbouncerUserlist = [
    `"site_app_login" "${scramVerifiers.app}"`,
    `"site_content_worker_login" "${scramVerifiers.worker}"`,
    `"site_control_api_login" "${scramVerifiers.control}"`,
    `"site_migrator_login" "${scramVerifiers.migrator}"`,
  ].join('\n')
  const env = [
    'POSTGRES_DB=tungchiahui',
    'POSTGRES_USER=tungchiahui',
    `POSTGRES_PASSWORD=${testPassword}`,
    `PGBACKREST_REPO1_CIPHER_PASS=${repositoryCipher}`,
    `WEB_DATABASE_URL=postgresql://site_app_login:${appPassword}@pgbouncer:6432/tungchiahui`,
    `CONTROL_API_DATABASE_URL=postgresql://site_control_api_login:${controlPassword}@pgbouncer:6432/tungchiahui`,
    `CONTENT_WORKER_DATABASE_URL=postgresql://site_content_worker_login:${workerPassword}@pgbouncer:6432/tungchiahui`,
    `DATABASE_MIGRATE_URL=postgresql://site_migrator_login:${migratorPassword}@postgres:5432/tungchiahui`,
    `DATABASE_ADMIN_URL=postgresql://tungchiahui:${testPassword}@postgres:5432/tungchiahui`,
    'SITE_APP_LOGIN_NAME=site_app_login',
    `SITE_APP_LOGIN_PASSWORD=${appPassword}`,
    'SITE_CONTENT_WORKER_LOGIN_NAME=site_content_worker_login',
    `SITE_CONTENT_WORKER_LOGIN_PASSWORD=${workerPassword}`,
    'SITE_CONTROL_API_LOGIN_NAME=site_control_api_login',
    `SITE_CONTROL_API_LOGIN_PASSWORD=${controlPassword}`,
    'SITE_MIGRATOR_LOGIN_NAME=site_migrator_login',
    `SITE_MIGRATOR_LOGIN_PASSWORD=${migratorPassword}`,
    'SITE_BASE_URL=https://www.tungchiahui.cn',
    `SITE_REVALIDATION_SECRET=${testSecret}`,
    'GITHUB_CONTENT_REPOSITORY=tungchiahui/tungchiahui_content',
    'GITHUB_CONTENT_READ_TOKEN=',
    'TUNGCHIAHUI_BACKUP_REPLICATION_CONCURRENCY=8',
    'TUNGCHIAHUI_CONTENT_POLLING_ENABLED=false',
    'TUNGCHIAHUI_SEARCH_POLLING_ENABLED=false',
    'TUNGCHIAHUI_CONTROL_RATE_LIMIT_PER_MINUTE=1000',
    'TUNGCHIAHUI_DEPLOYMENT_ARTICLE_PATH=/blog/phase-3-seed',
    'TUNGCHIAHUI_DEPLOYMENT_ASSET_PATH=/docs/ros2/core/index.html',
    'TUNGCHIAHUI_DEPLOYMENT_BACKUP_MAX_AGE_SECONDS=86400',
    `TUNGCHIAHUI_DEPLOYMENT_IMAGE_REPOSITORY=${registryRepository}`,
    'TUNGCHIAHUI_DEPLOYMENT_SEARCH_QUERY=ROS2_Control',
    'TUNGCHIAHUI_OBSERVABILITY_BACKUP_MAX_AGE_SECONDS=86400',
    'TUNGCHIAHUI_OBSERVABILITY_DISK_CRITICAL_PERCENT=99',
    'TUNGCHIAHUI_OBSERVABILITY_INTERVAL_SECONDS=10',
    'TUNGCHIAHUI_OBSERVABILITY_JOB_MAX_AGE_SECONDS=3600',
    'TUNGCHIAHUI_OBSERVABILITY_LATENCY_WARNING_MS=10000',
    'TUNGCHIAHUI_OBSERVABILITY_ORIGIN_HOSTNAME=localhost',
    'TUNGCHIAHUI_OBSERVABILITY_ORIGIN_IPV6_REQUIRED=false',
    'TUNGCHIAHUI_OBSERVABILITY_ORIGIN_SERVER_NAME=ddns.tungchiahui.cn',
    'TUNGCHIAHUI_OBSERVABILITY_ORIGIN_URL=http://openresty:8082/api/ready',
    'TUNGCHIAHUI_OBSERVABILITY_PUBLIC_ASSET_PATH=/api/assets/monitoring/health.svg',
    'TUNGCHIAHUI_OBSERVABILITY_PUBLIC_SERVER_NAME=www.tungchiahui.cn',
    'TUNGCHIAHUI_OBSERVABILITY_PUBLIC_URL=http://openresty:8082/',
    'TUNGCHIAHUI_OBSERVABILITY_RESTORE_DRILL_MAX_AGE_SECONDS=86400',
    `TUNGCHIAHUI_OBSERVABILITY_RESTORE_DRILL_TIMESTAMP=${new Date().toISOString()}`,
    'OBSERVABILITY_ALERT_WEBHOOK_URL=',
    'OBSERVABILITY_ALERT_WEBHOOK_BEARER_TOKEN=',
    `CONTROL_OPERATOR_KEYS_JSON=${operatorKeys}`,
    `CONTROL_GITHUB_OIDC_POLICY_JSON=${githubPolicy}`,
    'ASSET_S3_ENDPOINT=https://s3.example.invalid',
    'ASSET_S3_REGION=us-east-1',
    'ASSET_S3_BUCKET=phase12-disposable-assets',
    'ASSET_S3_ACCESS_KEY_ID=phase12-disposable-access',
    'ASSET_S3_SECRET_ACCESS_KEY=phase12-disposable-secret',
    'ASSET_S3_FORCE_PATH_STYLE=true',
    `BACKUP_AGE_RECIPIENT=${recipient}`,
    `BACKUP_AGE_IDENTITY_BASE64=${Buffer.from(readFileSync(identityPath, 'utf8')).toString('base64')}`,
    'BACKUP_S3_ENDPOINT=https://phase13.r2.cloudflarestorage.com',
    'BACKUP_S3_REGION=auto',
    'BACKUP_S3_BUCKET=phase13-offsite-backup',
    'BACKUP_S3_ACCESS_KEY_ID=phase13-backup-only-access',
    'BACKUP_S3_SECRET_ACCESS_KEY=phase13-backup-only-secret',
    'BACKUP_S3_FORCE_PATH_STYLE=false',
    'BACKUP_OFFSITE_S3_ENDPOINT=https://phase13-offsite.r2.cloudflarestorage.com',
    'BACKUP_OFFSITE_S3_REGION=auto',
    'BACKUP_OFFSITE_S3_BUCKET=phase13-secondary-offsite-backup',
    'BACKUP_OFFSITE_S3_ACCESS_KEY_ID=phase13-offsite-backup-only-access',
    'BACKUP_OFFSITE_S3_SECRET_ACCESS_KEY=phase13-offsite-backup-only-secret',
    'BACKUP_OFFSITE_S3_FORCE_PATH_STYLE=false',
    'DEPLOYMENT_REGISTRY_USERNAME=phase15-registry-user',
    'DEPLOYMENT_REGISTRY_TOKEN=phase15-registry-token-value',
    `PGBOUNCER_USERLIST_BASE64=${Buffer.from(pgbouncerUserlist).toString('base64')}`,
  ].join('\n')
  writeFileSync(
    productionEnvPath,
    `${env}\nTUNGCHIAHUI_ORIGIN_BIND_ADDRESS=127.0.0.1\nTUNGCHIAHUI_ORIGIN_PORT=${String(input.PHASE12_ORIGIN_PORT)}\n`,
    { mode: 0o600 },
  )
  writeFileSync(
    targetProductionEnvPath,
    `${env}\nTUNGCHIAHUI_ORIGIN_BIND_ADDRESS=::1\nTUNGCHIAHUI_ORIGIN_PORT=${String(input.PHASE17_TARGET_ORIGIN_PORT)}\n`,
    { mode: 0o600 },
  )
  return {
    secretSentinels: [
      testPassword,
      testSecret,
      appPassword,
      controlPassword,
      migratorPassword,
      repositoryCipher,
      workerPassword,
      'phase12-disposable-access',
      'phase12-disposable-secret',
      'phase13-backup-only-secret',
      'phase13-offsite-backup-only-secret',
    ],
    workerPassword,
  }
}

function buildImages() {
  execute('docker', [
    'build',
    '--build-arg',
    `SITE_DEPLOYMENT_SHA=${input.PHASE12_GIT_SHA}`,
    '--file',
    'ops/production/images/pgbouncer.Dockerfile',
    '--tag',
    pgbouncerImage,
    '.',
  ])
  const pgbouncerRegistryTag = `${registryRepository}-pgbouncer:${input.PHASE12_GIT_SHA}`
  execute('docker', ['tag', pgbouncerImage, pgbouncerRegistryTag])
  execute('docker', ['push', pgbouncerRegistryTag])
  pgbouncerRegistryReference = selectImageRegistryReference(
    JSON.parse(
      execute('docker', [
        'image',
        'inspect',
        '--format',
        '{{json .RepoDigests}}',
        pgbouncerRegistryTag,
      ]).stdout,
    ) as unknown,
    `${registryRepository}-pgbouncer`,
  )
  execute('docker', [
    'build',
    '--build-arg',
    `SITE_DEPLOYMENT_SHA=${input.PHASE12_GIT_SHA}`,
    '--file',
    'ops/production/images/services.Dockerfile',
    '--tag',
    serviceImage,
    '.',
  ])
  execute('docker', [
    'build',
    '--file',
    'ops/production/images/postgres.Dockerfile',
    '--build-arg',
    `SITE_DEPLOYMENT_SHA=${input.PHASE12_GIT_SHA}`,
    '--tag',
    postgresImage,
    '.',
  ])
  execute('docker', ['tag', serviceImage, serviceRegistryTag])
  execute('docker', ['push', serviceRegistryTag])
  serviceRegistryDigest = z
    .string()
    .regex(/^sha256:[a-f0-9]{64}$/)
    .parse(
      execute('docker', [
        'image',
        'inspect',
        '--format',
        '{{(index .RepoDigests 0)}}',
        serviceRegistryTag,
      ])
        .stdout.trim()
        .split('@')[1],
    )
  execute('docker', [
    'build',
    '--build-arg',
    `SITE_DEPLOYMENT_SHA=${input.PHASE12_GIT_SHA}`,
    '--file',
    'ops/production/images/recovery.Dockerfile',
    '--build-arg',
    `SITE_PGBOUNCER_IMAGE=${pgbouncerRegistryReference}`,
    '--build-arg',
    `SITE_PGBOUNCER_SHA=${input.PHASE12_GIT_SHA}`,
    '--tag',
    recoveryImage,
    '.',
  ])
  const recoveryRegistryTag = `${registryRepository}-recovery:${input.PHASE12_GIT_SHA}`
  execute('docker', ['tag', recoveryImage, recoveryRegistryTag])
  execute('docker', ['push', recoveryRegistryTag])
  recoveryRegistryDigest = z
    .string()
    .regex(/^sha256:[a-f0-9]{64}$/)
    .parse(
      execute('docker', [
        'image',
        'inspect',
        '--format',
        '{{(index .RepoDigests 0)}}',
        recoveryRegistryTag,
      ])
        .stdout.trim()
        .split('@')[1],
    )
  execute('docker', [
    'build',
    '--build-arg',
    `SITE_DEPLOYMENT_SHA=${input.PHASE12_GIT_SHA}`,
    '--build-arg',
    `SITE_SERVICE_IMAGE_DIGEST=${serviceRegistryDigest}`,
    '--build-arg',
    `SITE_RECOVERY_IMAGE_DIGEST=${recoveryRegistryDigest}`,
    '--file',
    'ops/production/images/web.Dockerfile',
    '--tag',
    webImage,
    '.',
  ])
  execute('docker', ['tag', webImage, registryTag])
  execute('docker', ['push', registryTag])
  const repositoryDigest = execute('docker', [
    'image',
    'inspect',
    '--format',
    '{{index .RepoDigests 0}}',
    registryTag,
  ]).stdout.trim()
  registryDigest =
    z
      .string()
      .regex(/^127\.0\.0\.1:[0-9]+\/tungchiahui-web@sha256:[a-f0-9]{64}$/)
      .parse(repositoryDigest)
      .split('@')[1] ?? ''
  for (const [source, target, suffix] of [
    [serviceImage, initialServiceImage, 'service'],
    [recoveryImage, initialRecoveryImage, 'recovery'],
    [webImage, initialWebImage, 'web'],
  ] as const) {
    const root = join(workRoot, `initial-${suffix}`)
    mkdirSync(root, { recursive: true })
    const file = join(root, 'Dockerfile')
    let previousMigrations = ''
    if (suffix === 'service') {
      // Represent the retained pre-health release with its actual shorter journal.
      // Both image generations used to carry the current journal, masking rollback failures.
      const journal = z
        .object({ entries: z.array(z.unknown()) })
        .passthrough()
        .parse(JSON.parse(readFileSync('/workspace/drizzle/meta/_journal.json', 'utf8')) as unknown)
      const policy = z
        .object({ migrations: z.array(z.unknown()) })
        .passthrough()
        .parse(
          JSON.parse(readFileSync('/workspace/drizzle/migration-policy.json', 'utf8')) as unknown,
        )
      writeFileSync(
        join(root, '_journal.json'),
        JSON.stringify({ ...journal, entries: journal.entries.slice(0, 14) }),
      )
      writeFileSync(
        join(root, 'migration-policy.json'),
        JSON.stringify({ ...policy, migrations: policy.migrations.slice(0, 14) }),
      )
      previousMigrations =
        'COPY --chown=10001:10050 _journal.json /app/deployment/drizzle/meta/_journal.json\nCOPY --chown=10001:10050 migration-policy.json /app/deployment/drizzle/migration-policy.json\n'
    }
    writeFileSync(
      file,
      `FROM ${source}\n${previousMigrations}LABEL org.opencontainers.image.revision=${initialSha}\n${suffix === 'web' ? `LABEL cn.tungchiahui.release.service-digest=${initialServiceRegistryDigest} cn.tungchiahui.release.recovery-digest=${initialRecoveryRegistryDigest} cn.tungchiahui.release.service-sha=${initialSha} cn.tungchiahui.release.recovery-sha=${initialSha}\n` : ''}`,
    )
    execute('docker', ['build', '--file', file, '--tag', target, root])
    const registry = `${registryRepository}${suffix === 'web' ? '' : `-${suffix}`}:${initialSha}`
    execute('docker', ['tag', target, registry])
    execute('docker', ['push', registry])
    const digest = z
      .string()
      .regex(/^sha256:[a-f0-9]{64}$/)
      .parse(
        execute('docker', ['image', 'inspect', '--format', '{{(index .RepoDigests 0)}}', registry])
          .stdout.trim()
          .split('@')[1],
      )
    if (suffix === 'service') initialServiceRegistryDigest = digest
    else if (suffix === 'recovery') initialRecoveryRegistryDigest = digest
    else initialRegistryDigest = digest
  }
  execute('docker', ['tag', postgresImage, initialPostgresImage])
}

async function verifyImageSecurity() {
  const cacheRoot = join(workRoot, 'trivy-cache')
  mkdirSync(cacheRoot, { mode: 0o755, recursive: true })
  if (input.PHASE12_TRIVY_CACHE_ROOT) {
    const databaseCache = join(cacheRoot, 'trivy/db')
    mkdirSync(databaseCache, { recursive: true, mode: 0o755 })
    for (const file of ['trivy.db', 'metadata.json'])
      copyFileSync(
        join(input.PHASE12_TRIVY_CACHE_ROOT, 'trivy/db', file),
        join(databaseCache, file),
      )
    const metadata = z
      .object({ UpdatedAt: z.iso.datetime(), NextUpdate: z.iso.datetime() })
      .parse(JSON.parse(readFileSync(join(databaseCache, 'metadata.json'), 'utf8')) as unknown)
    console.log(
      JSON.stringify({
        trivyDatabase: metadata,
        sha256: createHash('sha256')
          .update(readFileSync(join(databaseCache, 'trivy.db')))
          .digest('hex'),
      }),
    )
  }

  execute('docker', ['pull', trivyImage])
  const images = [
    webImage,
    serviceImage,
    recoveryImage,
    postgresImage,
    'openresty/openresty:1.31-alpine-slim@sha256:ff857feb5c15c29a1a4c1e5be326f65c29ac54c3ba5e01d69ad5a310081b19c2',
    pgbouncerImage,
  ]
  for (const image of images) {
    const scanArgs = [
      'run',
      '--rm',
      '--volume',
      '/var/run/docker.sock:/var/run/docker.sock',
      '--volume',
      `${cacheRoot}:/root/.cache`,
      trivyImage,
      'image',
      '--db-repository',
      'ghcr.io/aquasecurity/trivy-db:2',
      '--db-repository',
      'mirror.gcr.io/aquasec/trivy-db:2',
      '--scanners',
      'vuln,secret',
      '--severity',
      'CRITICAL',
      '--exit-code',
      '1',
      '--quiet',
      image,
    ]
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const scan = execute('docker', scanArgs, { allowFailure: true })
      if (scan.status === 0) break
      if (attempt === 2 || !scan.stderr.includes('failed to download vulnerability DB'))
        throw new Error(`Image security scan failed: ${scan.stderr}`)
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 2000))
    }
    const sbom = execute('docker', [
      'run',
      '--rm',
      '--volume',
      '/var/run/docker.sock:/var/run/docker.sock',
      '--volume',
      `${cacheRoot}:/root/.cache`,
      trivyImage,
      'image',
      '--format',
      'cyclonedx',
      '--scanners',
      'vuln',
      '--skip-db-update',
      '--quiet',
      image,
    ]).stdout
    const components = z
      .object({ components: z.array(z.unknown()).min(1) })
      .passthrough()
      .parse(JSON.parse(sbom) as unknown).components
    expect(components.length > 0, `${image} produced an empty SBOM`)
  }
}

function startRegistry() {
  execute('docker', [
    'run',
    '--detach',
    '--name',
    registryContainer,
    '--publish',
    `127.0.0.1:${String(input.PHASE15_REGISTRY_PORT)}:5000`,
    registryImage,
  ])
}

function runProvision() {
  const request = {
    settings: hostSettingsSchema.parse({ configRoot, dataRoot, projectName, manageSystemd: false }),
    sourceRoot: '/workspace',
    sha: initialSha,
    webImage: initialWebImage,
    webDigest: initialRegistryDigest,
    serviceImage: initialServiceImage,
    recoveryImage: initialRecoveryImage,
    postgresImage: initialPostgresImage,
    pgbouncerImage,
    mode: 'bootstrap' as const,
    deploymentPollingEnabled: true,
    backupScheduleEnabled: false,
    maintenanceScheduleEnabled: false,
  }
  expect(provisionHost(request).changed > 0, 'Initial host bootstrap did not report changes')
  expect(provisionHost(request).changed === 0, 'Repeated host bootstrap was not idempotent')
  const blueBefore = compose(['ps', '--quiet', 'web-blue']).stdout.trim()
  const greenBefore = compose(['ps', '--quiet', 'web-green']).stdout.trim()
  compose(['stop', 'control-api'])
  const scoped = { ...request, mode: 'services' as const }
  expect(
    provisionHost(scoped).changed > 0,
    'Scoped host convergence did not start the stopped service',
  )
  expect(
    compose(['ps', '--quiet', 'web-blue']).stdout.trim() === blueBefore &&
      compose(['ps', '--quiet', 'web-green']).stdout.trim() === greenBefore,
    'Scoped convergence replaced a Web slot',
  )
  expect(provisionHost(scoped).changed === 0, 'Repeated scoped host convergence was not idempotent')
}

function runMigrationTargetProvision() {
  const request = {
    settings: hostSettingsSchema.parse({
      configRoot: targetConfigRoot,
      dataRoot: targetDataRoot,
      projectName: targetProjectName,
      manageSystemd: false,
    }),
    sourceRoot: '/workspace',
    sha: input.PHASE12_GIT_SHA,
    webImage,
    webDigest: registryDigest,
    serviceImage,
    recoveryImage,
    postgresImage,
    pgbouncerImage,
    mode: 'bootstrap' as const,
    deploymentPollingEnabled: true,
    backupScheduleEnabled: false,
    maintenanceScheduleEnabled: false,
  }
  expect(provisionHost(request).changed > 0, 'Migration target host bootstrap reported no changes')
  expect(provisionHost(request).changed === 0, 'Migration target host bootstrap was not idempotent')
}

function inspectHardening() {
  const credentialConsumers: Readonly<Record<string, readonly string[]>> = {
    // ADR 0030 permits the owner's bounded music PUT/HEAD writer in control-api.
    ASSET_S3_ACCESS_KEY_ID: ['control-api', 'deploy-agent', 'web-blue', 'web-green'],
    ASSET_S3_SECRET_ACCESS_KEY: ['control-api', 'deploy-agent', 'web-blue', 'web-green'],
    BACKUP_OFFSITE_S3_ACCESS_KEY_ID: ['deploy-agent'],
    BACKUP_OFFSITE_S3_SECRET_ACCESS_KEY: ['deploy-agent'],
    BACKUP_S3_ACCESS_KEY_ID: ['deploy-agent'],
    BACKUP_S3_SECRET_ACCESS_KEY: ['deploy-agent'],
    CONTROL_GITHUB_OIDC_POLICY_JSON: ['control-api'],
    CONTROL_OPERATOR_KEYS_JSON: ['control-api'],
    DATABASE_URL: ['content-worker', 'control-api', 'web-blue', 'web-green'],
    DEPLOYMENT_REGISTRY_TOKEN: ['deploy-agent'],
    GITHUB_CONTENT_READ_TOKEN: ['content-worker'],
    OBSERVABILITY_ALERT_WEBHOOK_BEARER_TOKEN: ['observability-agent'],
    OWNER_PASSWORD_HASH: ['control-api'],
    HEALTH_REFERENCE_PROFILE_JSON: ['control-api'],
    PGBACKREST_REPO1_CIPHER_PASS: ['deploy-agent', 'postgres'],
    POSTGRES_PASSWORD: ['postgres'],
    SITE_REVALIDATION_SECRET: ['content-worker', 'deploy-agent', 'web-blue', 'web-green'],
  }
  const verifyCredentialScope = (service: string, entries: readonly string[] | null) => {
    const names = new Set(
      (entries ?? []).map((entry) => {
        const separator = entry.indexOf('=')
        return separator === -1 ? entry : entry.slice(0, separator)
      }),
    )
    for (const [name, consumers] of Object.entries(credentialConsumers)) {
      expect(
        !names.has(name) || consumers.includes(service),
        `${service} unexpectedly receives ${name}`,
      )
    }
  }

  for (const image of [webImage, serviceImage, recoveryImage, postgresImage]) {
    const user = execute('docker', [
      'image',
      'inspect',
      '--format',
      '{{.Config.User}}',
      image,
    ]).stdout.trim()
    expect(
      user !== '' && user !== '0' && user !== 'root',
      `${image} does not declare a non-root user`,
    )
    const history = execute('docker', [
      'history',
      '--no-trunc',
      '--format',
      '{{.CreatedBy}}',
      image,
    ]).stdout
    expect(
      !history.includes('phase12-disposable-password'),
      `${image} history contains a test secret`,
    )
    expect(!history.includes(':latest'), `${image} history uses latest identity`)
  }

  const services = [
    'control-api',
    'content-worker',
    'postgres',
    'pgbouncer',
    'web-blue',
    'web-green',
    'openresty',
    'observability-agent',
  ]
  for (const service of services) {
    const container = compose(['ps', '--quiet', service]).stdout.trim()
    expect(container.length > 0, `${service} container is missing`)
    const inspection = JSON.parse(execute('docker', ['inspect', container]).stdout) as unknown
    const parsed = z
      .array(
        z.object({
          Config: z.object({ Env: z.array(z.string()).nullable(), User: z.string() }),
          HostConfig: z.object({
            Binds: z.array(z.string()).nullable(),
            CapDrop: z.array(z.string()).nullable(),
            IpcMode: z.string(),
            PidMode: z.string(),
            Privileged: z.boolean(),
            ReadonlyRootfs: z.boolean(),
            SecurityOpt: z.array(z.string()).nullable(),
          }),
        }),
      )
      .parse(inspection)[0]
    expect(parsed !== undefined, `Unable to inspect ${service}`)
    verifyCredentialScope(service, parsed.Config.Env)
    expect(parsed.Config.User !== '' && !parsed.Config.User.startsWith('0:'), `${service} is root`)
    expect(parsed.HostConfig.ReadonlyRootfs, `${service} root filesystem is writable`)
    expect(!parsed.HostConfig.Privileged, `${service} is privileged`)
    expect(parsed.HostConfig.PidMode !== 'host', `${service} shares the host PID namespace`)
    expect(parsed.HostConfig.IpcMode !== 'host', `${service} shares the host IPC namespace`)
    expect(
      parsed.HostConfig.CapDrop?.includes('ALL') === true,
      `${service} does not drop ALL capabilities`,
    )
    expect(
      parsed.HostConfig.SecurityOpt?.includes('no-new-privileges:true') === true,
      `${service} lacks no-new-privileges`,
    )
    expect(
      parsed.HostConfig.Binds?.every((bind) => !bind.includes('/var/run/docker.sock')) !== false,
      `${service} unexpectedly mounts the Docker socket`,
    )
    expect(
      execute('docker', ['exec', container, 'touch', '/root-filesystem-write'], {
        allowFailure: true,
      }).status !== 0,
      `${service} can write its root filesystem`,
    )
  }
  const deployAgent = compose(['ps', '--quiet', 'deploy-agent']).stdout.trim()
  const deployAgentInspection = execute('docker', ['inspect', deployAgent]).stdout
  const deployAgentParsed = z
    .array(
      z.object({
        Config: z.object({ Env: z.array(z.string()).nullable(), User: z.string() }),
        HostConfig: z.object({
          Binds: z.array(z.string()).nullable(),
          CapDrop: z.array(z.string()).nullable(),
          IpcMode: z.string(),
          PidMode: z.string(),
          Privileged: z.boolean(),
          ReadonlyRootfs: z.boolean(),
          SecurityOpt: z.array(z.string()).nullable(),
        }),
      }),
    )
    .parse(JSON.parse(deployAgentInspection) as unknown)[0]
  expect(deployAgentParsed !== undefined, 'Unable to inspect deploy-agent')
  verifyCredentialScope('deploy-agent', deployAgentParsed.Config.Env)
  expect(
    deployAgentParsed.HostConfig.Binds?.some((bind) =>
      bind.endsWith(':/run/deploy-capability/docker.sock:ro'),
    ) === true,
    'deploy-agent socket mount is not read-only',
  )
  expect(
    deployAgentParsed.Config.User !== '' && !deployAgentParsed.Config.User.startsWith('0:'),
    'deploy-agent is root',
  )
  expect(deployAgentParsed.HostConfig.ReadonlyRootfs, 'deploy-agent root filesystem is writable')
  expect(!deployAgentParsed.HostConfig.Privileged, 'deploy-agent is privileged')
  expect(deployAgentParsed.HostConfig.PidMode !== 'host', 'deploy-agent shares host PID namespace')
  expect(deployAgentParsed.HostConfig.IpcMode !== 'host', 'deploy-agent shares host IPC namespace')
  expect(
    deployAgentParsed.HostConfig.CapDrop?.includes('ALL') === true,
    'deploy-agent does not drop ALL capabilities',
  )
  expect(
    deployAgentParsed.HostConfig.SecurityOpt?.includes('no-new-privileges:true') === true,
    'deploy-agent lacks no-new-privileges',
  )
  expect(
    execute('docker', ['exec', deployAgent, 'touch', '/root-filesystem-write'], {
      allowFailure: true,
    }).status !== 0,
    'deploy-agent can write its root filesystem',
  )
}

function verifyDatabaseRoleBindings(workerPassword: string) {
  const postgres = compose(['ps', '--quiet', 'postgres']).stdout.trim()
  const bindings = [
    ['site_app_login', 'site_app'],
    ['site_content_worker_login', 'site_content_worker'],
    ['site_control_api_login', 'site_control_api'],
    ['site_migrator_login', 'site_migrator'],
  ] as const
  for (const [login, group] of bindings) {
    const result = execute('docker', [
      'exec',
      postgres,
      'psql',
      '--username',
      'tungchiahui',
      '--dbname',
      'tungchiahui',
      '--tuples-only',
      '--no-align',
      '--command',
      `SELECT rolsuper, rolcanlogin, pg_has_role('${login}', '${group}', 'MEMBER') FROM pg_roles WHERE rolname = '${login}'`,
    ]).stdout.trim()
    expect(result === 'f|t|t', `${login} is not a least-privilege member of ${group}`)
    const membershipCount = execute('docker', [
      'exec',
      postgres,
      'psql',
      '--username',
      'tungchiahui',
      '--dbname',
      'tungchiahui',
      '--tuples-only',
      '--no-align',
      '--command',
      `SELECT count(*) FROM pg_auth_members memberships JOIN pg_roles granted ON granted.oid = memberships.roleid JOIN pg_roles member ON member.oid = memberships.member WHERE member.rolname = '${login}' AND granted.rolname IN ('site_app', 'site_content_worker', 'site_control_api', 'site_migrator', 'site_backup', 'site_replication')`,
    ]).stdout.trim()
    expect(membershipCount === '1', `${login} has an unexpected group-role membership`)
  }
  const authenticatedUser = execute('docker', [
    'exec',
    '--env',
    `PGPASSWORD=${workerPassword}`,
    postgres,
    'psql',
    '--host',
    'pgbouncer',
    '--port',
    '6432',
    '--username',
    'site_content_worker_login',
    '--dbname',
    'tungchiahui',
    '--tuples-only',
    '--no-align',
    '--command',
    'SELECT current_user',
  ]).stdout.trim()
  expect(
    authenticatedUser === 'site_content_worker_login',
    'PgBouncer did not authenticate the worker through to PostgreSQL',
  )
}

function curl(arguments_: readonly string[], expectedStatus: number) {
  const result = execute('curl', [
    '--insecure',
    '--noproxy',
    '*',
    '--silent',
    '--show-error',
    '--output',
    '/dev/null',
    '--write-out',
    '%{http_code}',
    ...arguments_,
  ])
  expect(
    Number(result.stdout) === expectedStatus,
    `Expected HTTP ${expectedStatus}, got ${result.stdout}`,
  )
}

async function waitForPublicReadiness() {
  const deadline = Date.now() + 60_000
  const url = `http://127.0.0.1:${String(input.PHASE12_ORIGIN_PORT)}/api/ready`
  while (Date.now() < deadline) {
    const result = execute(
      'curl',
      [
        '--insecure',
        '--noproxy',
        '*',
        '--silent',
        '--output',
        '/dev/null',
        '--write-out',
        '%{http_code}',
        url,
      ],
      { allowFailure: true },
    )
    if (result.stdout === '200') return
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 500))
  }
  throw new Error('Public readiness did not recover after the injected PostgreSQL outage')
}

async function restorePostgresDependentServices() {
  compose(['start', 'postgres'])
  compose(['up', '--detach', '--wait', 'postgres'])
  compose(['restart', 'pgbouncer', 'web-blue'])
  compose(['up', '--detach', '--wait', 'pgbouncer', 'web-blue'])
  await waitForPublicReadiness()
}

function percentile(values: readonly number[], fraction: number) {
  const sorted = [...values].toSorted((left, right) => left - right)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * fraction) - 1))
  return sorted[index] ?? 0
}

function parallelRequests(path: string, count: number) {
  const url = `http://127.0.0.1:${String(input.PHASE12_ORIGIN_PORT)}${path}`
  const result = execute('curl', [
    '--insecure',
    '--noproxy',
    '*',
    '--silent',
    '--show-error',
    '--parallel',
    '--parallel-max',
    String(count),
    '--write-out',
    '%{http_code} %{time_total}\n',
    ...Array.from({ length: count }, () => ['--output', '/dev/null', url]).flat(),
  ])
  return result.stdout
    .trim()
    .split('\n')
    .map((line) => {
      const [status, seconds] = line.split(' ')
      return {
        durationMilliseconds: Number(seconds) * 1_000,
        status: Number(status),
      }
    })
}

let readinessMeasurements: Readonly<Record<string, number>> = Object.freeze({})

async function verifySecurityAndLoad() {
  const port = String(input.PHASE12_ORIGIN_PORT)
  const headers = execute('curl', [
    '--insecure',
    '--noproxy',
    '*',
    '--silent',
    '--dump-header',
    '-',
    '--output',
    '/dev/null',
    `http://127.0.0.1:${port}/`,
  ]).stdout.toLowerCase()
  for (const header of [
    'content-security-policy:',
    'permissions-policy:',
    'referrer-policy:',
    'strict-transport-security:',
    'x-content-type-options:',
    'x-frame-options:',
    'x-request-id:',
  ]) {
    expect(headers.includes(header), `Public response lacks ${header}`)
  }
  curl(['--request', 'TRACE', `http://127.0.0.1:${port}/`], 405)
  curl([`http://127.0.0.1:${port}/api/internal/revalidate`], 404)
  curl([`http://127.0.0.1:${port}/api/search?q=`], 400)

  const contentWorker = compose(['ps', '--quiet', 'content-worker']).stdout.trim()
  const internalRevalidationStatus = execute('docker', [
    'exec',
    contentWorker,
    'node',
    '-e',
    "fetch('http://openresty:8085/api/internal/revalidate',{method:'POST',headers:{'content-type':'application/json'},body:'{}'}).then(r=>console.log(r.status))",
  ]).stdout.trim()
  expect(
    internalRevalidationStatus === '401',
    `Internal revalidation gateway did not reach the active Web slot: ${internalRevalidationStatus}`,
  )

  const baseline = parallelRequests('/', 80)
  expect(
    baseline.every((sample) => sample.status === 200),
    `Representative public load returned errors: ${JSON.stringify(baseline)}`,
  )
  const abusive = parallelRequests('/', 220)
  expect(
    abusive.some((sample) => sample.status === 429),
    'Public origin rate limit did not engage',
  )
  await new Promise((resolveDelay) => setTimeout(resolveDelay, 2_500))
  curl([`http://127.0.0.1:${port}/`], 200)

  const controlAbuse = parallelRequests('/api/ops/status', 100)
  expect(
    controlAbuse.some((sample) => sample.status === 429),
    'Control origin rate limit did not engage',
  )
  expect(
    controlAbuse.some((sample) => sample.status === 401),
    'Control auth boundary disappeared',
  )
  await new Promise((resolveDelay) => setTimeout(resolveDelay, 2_500))
  curl([`http://127.0.0.1:${port}/api/ops/status`], 401)

  const observability = compose(['ps', '--quiet', 'observability-agent']).stdout.trim()
  const poolResult = execute('docker', [
    'exec',
    observability,
    'node',
    '-e',
    "const started=Date.now();Promise.all(Array.from({length:80},()=>fetch('http://openresty:8082/api/ready').then(r=>r.status))).then(statuses=>console.log(JSON.stringify({durationMs:Date.now()-started,failures:statuses.filter(s=>s!==200).length})))",
  ]).stdout.trim()
  const pool = z
    .object({ durationMs: z.number().nonnegative(), failures: z.literal(0) })
    .parse(JSON.parse(poolResult) as unknown)
  const observabilitySnapshot = z
    .object({
      activeAlerts: z.array(z.string()),
      controlStateIntegrity: z.literal('ok'),
      probes: z.object({
        asset: z.object({ ok: z.boolean() }),
        control: z.object({ ok: z.boolean() }),
        deployAgent: z.object({ ok: z.boolean() }),
        worker: z.object({ ok: z.boolean() }),
      }),
    })
    .passthrough()
    .parse(
      JSON.parse(
        execute('docker', [
          'exec',
          observability,
          'node',
          '-e',
          "fetch('http://127.0.0.1:8084/metrics').then(async r=>console.log(await r.text()))",
        ]).stdout,
      ) as unknown,
    )
  expect(observabilitySnapshot.probes.control.ok, 'Control observability probe failed')
  expect(observabilitySnapshot.probes.deployAgent.ok, 'Deploy-agent observability probe failed')
  expect(observabilitySnapshot.probes.worker.ok, 'Worker observability probe failed')
  expect(!observabilitySnapshot.probes.asset.ok, 'Injected S3 failure was not diagnosed')
  expect(
    observabilitySnapshot.activeAlerts.includes('AssetStorageUnavailable'),
    'Injected S3 failure did not produce the storage alert',
  )
  const postgres = compose(['ps', '--quiet', 'postgres']).stdout.trim()
  const slowQueryStartedAt = performance.now()
  execute('docker', [
    'exec',
    postgres,
    'psql',
    '--username',
    'tungchiahui',
    '--dbname',
    'tungchiahui',
    '--command',
    'SELECT pg_sleep(0.2)',
  ])
  const slowQueryDurationMs = performance.now() - slowQueryStartedAt
  expect(slowQueryDurationMs >= 180, 'Injected slow query did not exercise the latency path')
  curl([`http://127.0.0.1:${port}/api/ready`], 200)
  readinessMeasurements = Object.freeze({
    poolSaturation80DurationMs: pool.durationMs,
    publicLoadCount: baseline.length,
    publicLoadP50Ms: Number(
      percentile(
        baseline.map((sample) => sample.durationMilliseconds),
        0.5,
      ).toFixed(2),
    ),
    publicLoadP95Ms: Number(
      percentile(
        baseline.map((sample) => sample.durationMilliseconds),
        0.95,
      ).toFixed(2),
    ),
    publicRateLimitRejected: abusive.filter((sample) => sample.status === 429).length,
    slowQueryDurationMs: Number(slowQueryDurationMs.toFixed(2)),
  })
}

function verifyNoSecretLeakage(secretSentinels: readonly string[]) {
  const runtimeLogs = compose(['logs', '--no-color']).stdout
  const publicResponse = execute('curl', [
    '--insecure',
    '--noproxy',
    '*',
    '--silent',
    '--include',
    `http://127.0.0.1:${String(input.PHASE12_ORIGIN_PORT)}/`,
  ]).stdout
  const controlResponse = execute('curl', [
    '--insecure',
    '--noproxy',
    '*',
    '--silent',
    '--include',
    `http://127.0.0.1:${String(input.PHASE12_ORIGIN_PORT)}/api/ops/status`,
  ]).stdout
  for (const sentinel of secretSentinels) {
    expect(!runtimeLogs.includes(sentinel), 'Runtime logs contain a disposable secret sentinel')
    expect(
      !publicResponse.includes(sentinel),
      'Public response contains a disposable secret sentinel',
    )
    expect(
      !controlResponse.includes(sentinel),
      'Control response contains a disposable secret sentinel',
    )
  }
}

async function verifyRoutingAndIpFamilies() {
  const port = String(input.PHASE12_ORIGIN_PORT)
  curl(['--ipv4', `http://127.0.0.1:${port}/api/health`], 200)
  const ipv6Loopback = execute(
    'curl',
    ['--ipv6', '--noproxy', '*', '--silent', `http://[::1]:${port}/api/health`],
    { allowFailure: true },
  )
  expect(ipv6Loopback.status !== 0, 'V2 gateway must not bind the host IPv6 interface')
  curl([`http://127.0.0.1:${port}/api/ops/status`], 401)
  curl(
    [
      '--request',
      'DELETE',
      '--header',
      'Origin: https://www.tungchiahui.cn',
      `http://127.0.0.1:${port}/api/ops/owner/session`,
    ],
    503,
  )
  compose(['stop', 'web-blue', 'web-green'])
  curl([`http://127.0.0.1:${port}/api/ops/status`], 401)
  compose(['start', 'web-blue', 'web-green'])
  compose(['stop', 'postgres'])
  curl([`http://127.0.0.1:${port}/api/ops/status`], 401)
  const control = compose(['ps', '--quiet', 'control-api']).stdout.trim()
  const postgresDownHealth = z
    .object({
      applicationJobs: z.null(),
      infrastructure: z.object({ integrity: z.literal('ok') }),
      status: z.literal('ok'),
    })
    .passthrough()
    .parse(
      JSON.parse(
        execute('docker', [
          'exec',
          control,
          'node',
          '-e',
          "fetch('http://127.0.0.1:8080/health').then(async r=>console.log(await r.text()))",
        ]).stdout,
      ) as unknown,
    )
  expect(postgresDownHealth.applicationJobs === null, 'PostgreSQL failure was not distinguished')
  await restorePostgresDependentServices()
  const postgresRestoredHealth = z
    .object({
      applicationJobs: z.object({
        backlog_count: z.number().int().nonnegative(),
        budget_stop_count: z.number().int().nonnegative(),
      }),
      status: z.literal('ok'),
    })
    .passthrough()
    .parse(
      JSON.parse(
        execute('docker', [
          'exec',
          control,
          'node',
          '-e',
          "fetch('http://127.0.0.1:8080/health').then(async r=>console.log(await r.text()))",
        ]).stdout,
      ) as unknown,
    )
  expect(
    postgresRestoredHealth.applicationJobs !== null,
    'Application-job observability did not recover with PostgreSQL',
  )
  const config = readFileSync(join(configRoot, 'openresty.conf'), 'utf8')
  expect(config.includes('listen 8082;'), 'Internal OpenResty gateway port drifted')
  expect(config.includes('listen [::]:8082;'), 'Internal OpenResty IPv6 gateway port drifted')
  expect(
    config.includes('set $control_upstream control-api:8080;'),
    'Control API does not use service DNS',
  )
  const configuredIpv4Addresses = config.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g) ?? []
  expect(
    configuredIpv4Addresses.every((address) =>
      ['127.0.0.1', '127.0.0.11', '172.16.0.0'].includes(address),
    ),
    `OpenResty contains an unapproved numeric IPv4: ${configuredIpv4Addresses.join(', ')}`,
  )
}

async function initializeDeploymentFixture(workerPassword: string) {
  const migrationContainer = compose([
    '--profile',
    'deployment',
    'ps',
    '--all',
    '--quiet',
    'database-migrate',
  ]).stdout.trim()
  expect(migrationContainer.length > 0, 'Prepared migration container is missing')
  compose(['--profile', 'deployment', 'start', 'database-migrate'])
  const exitCode = execute('docker', ['wait', migrationContainer]).stdout.trim()
  expect(exitCode === '0', `Initial migration runner exited with ${exitCode}`)

  const postgresContainer = compose(['ps', '--quiet', 'postgres']).stdout.trim()
  const databaseNetwork = `${projectName}_database`
  const postgresIp = execute('docker', [
    'inspect',
    '--format',
    `{{(index .NetworkSettings.Networks "${databaseNetwork}").IPAddress}}`,
    postgresContainer,
  ]).stdout.trim()
  const databaseUrl = `postgresql://site_content_worker_login:${workerPassword}@${postgresIp}:5432/tungchiahui`
  // This fixture starts at the control-schema baseline, before the project enum expand.
  await seedDevelopmentDatabase(databaseUrl, { includeProjects: false })
  const search = new SearchIndexRepository(databaseUrl)
  try {
    await search.reindexLocales(['zh-cn'])
  } finally {
    await search.close()
  }
}

// A data backfill needs genuine recovery evidence even in the disposable deployment gate.
// Use the same pgBackRest/replication engine with local S3Mock, then import its verified record.
async function prepareVerifiedMigrationBackup() {
  const environment = parseEnv(readFileSync(productionEnvPath, 'utf8'))
  const postgres = compose(['ps', '--quiet', 'postgres']).stdout.trim()
  compose([
    'exec',
    '--no-TTY',
    'postgres',
    'pgbackrest',
    '--config=/etc/pgbackrest/pgbackrest.conf',
    '--stanza=tungchiahui',
    'stanza-create',
  ])
  execute('docker', [
    'run',
    '--detach',
    '--name',
    migrationBackupS3,
    '--publish',
    '127.0.0.1::9090',
    '--env',
    'COM_ADOBE_TESTING_S3MOCK_STORE_INITIAL_BUCKETS=migration-primary,migration-offsite',
    'adobe/s3mock:5.1.0@sha256:65cf60155a2e235fe7d5bf6c633747d6fc7ed93f9f5a6727d86470026b83c2a2',
  ])
  const port = execute('docker', ['port', migrationBackupS3, '9090'])
    .stdout.trim()
    .split(':')
    .at(-1)
  const endpoint = `http://127.0.0.1:${z.coerce.number().int().positive().parse(port)}`
  const deadline = Date.now() + 60_000
  let ready = false
  while (Date.now() < deadline) {
    try {
      ready = (await fetch(`${endpoint}/migration-primary`)).ok
    } catch {
      /* wait for disposable S3Mock */
    }
    if (ready) break
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 500))
  }
  expect(ready, 'Migration backup S3Mock did not become ready')
  const fixtureState = join(workRoot, 'migration-backup-state')
  const fixtureWork = join(workRoot, 'migration-backup-work')
  for (const path of [fixtureState, fixtureWork]) {
    mkdirSync(path, { recursive: true, mode: 0o770 })
    execute('chown', ['70:10050', path])
  }
  const backupEnvironment: Record<string, string> = {
    SITE_RUNTIME_MODE: 'test',
    PGBACKREST_REPO1_CIPHER_PASS: z.string().min(1).parse(environment.PGBACKREST_REPO1_CIPHER_PASS),
    BACKUP_AGE_RECIPIENT: z.string().startsWith('age1').parse(environment.BACKUP_AGE_RECIPIENT),
    BACKUP_AGE_IDENTITY_PATH: '/run/secrets/backup-age-identity.txt',
    BACKUP_LOCAL_REPOSITORY_PATH: '/var/lib/pgbackrest',
    BACKUP_PGBACKREST_CONFIG_PATH: '/etc/pgbackrest/pgbackrest.conf',
    BACKUP_PGBACKREST_STANZA: 'tungchiahui',
    BACKUP_POSTGRES_DATA_PATH: '/var/lib/postgresql/18/docker',
    BACKUP_WORK_DIRECTORY: '/backup-work',
    CONTROL_STATE_PATH: '/control-state/control.db',
    BACKUP_S3_ENDPOINT: endpoint,
    BACKUP_S3_BUCKET: 'migration-primary',
    BACKUP_S3_ACCESS_KEY_ID: 'migration-primary-access',
    BACKUP_S3_SECRET_ACCESS_KEY: 'migration-primary-secret',
    BACKUP_S3_FORCE_PATH_STYLE: 'true',
    BACKUP_OFFSITE_S3_ENDPOINT: endpoint,
    BACKUP_OFFSITE_S3_BUCKET: 'migration-offsite',
    BACKUP_OFFSITE_S3_ACCESS_KEY_ID: 'migration-offsite-access',
    BACKUP_OFFSITE_S3_SECRET_ACCESS_KEY: 'migration-offsite-secret',
    BACKUP_OFFSITE_S3_FORCE_PATH_STYLE: 'true',
  }
  migrationBackupEnvironment = backupEnvironment
  execute('docker', [
    'run',
    '--rm',
    '--network',
    'host',
    '--volumes-from',
    postgres,
    '--mount',
    `type=bind,source=${fixtureState},target=/control-state`,
    '--mount',
    `type=bind,source=${fixtureWork},target=/backup-work`,
    '--mount',
    `type=bind,source=${secretRoot}/backup-age-identity.txt,target=/run/secrets/backup-age-identity.txt,readonly`,
    ...Object.entries(backupEnvironment).flatMap(([key, value]) => ['--env', `${key}=${value}`]),
    recoveryImage,
    'node',
    'dist/recovery-drill.cjs',
    'backup',
    'full',
  ])
  const verified = listRecoveryBackups(join(fixtureState, 'control.db'))[0]
  expect(
    verified?.valid === true &&
      verified.primaryReplicaStatus === 'fresh' &&
      verified.offsiteReplicaStatus === 'fresh',
    'Migration backup did not verify both complete replicas',
  )
  recordRecoveryBackup(join(dataRoot, 'control-state/control.db'), verified)
}

const operationResponseSchema = z.object({
  operation: z
    .object({ errorSummary: z.string().nullable().optional(), id: z.uuid(), status: z.string() })
    .passthrough(),
})

async function waitForOperation(id: string) {
  const deadline = Date.now() + 240_000
  while (Date.now() < deadline) {
    try {
      const response = operationResponseSchema.parse(
        await controlRequest(`/api/ops/infrastructure-operations/${id}`, {
          purpose: `phase14-operation-${id}`,
        }),
      )
      if (response.operation.status === 'completed' || response.operation.status === 'failed') {
        return response.operation
      }
    } catch (error: unknown) {
      if (!isTransientControlRequestFailure(error)) throw error
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 500))
  }
  throw new Error(`Deployment operation ${id} timed out`)
}

function prepareRetainedReleaseSchema() {
  const verified = listRecoveryBackups(join(dataRoot, 'control-state/control.db'))[0]
  expect(
    verified?.valid === true &&
      verified.primaryReplicaStatus === 'fresh' &&
      verified.offsiteReplicaStatus === 'fresh',
    'Preparing the retained schema requires the verified disposable backup',
  )
  // Bootstrap intentionally creates only the nine control-schema migrations. Expand to
  // the retained release's fourteen-item journal after taking the genuine backup, then
  // let the shared deployment engine apply the candidate's remaining migrations.
  compose([
    '--profile',
    'deployment',
    'run',
    '--rm',
    '--no-deps',
    '--env',
    'DEPLOYMENT_HAS_FRESH_RECOVERABLE_BACKUP=true',
    '--env',
    'DEPLOYMENT_TECH_V3_COMPATIBLE_PREVIOUS_RELEASE=true',
    'database-migrate',
    'node',
    'dist/database-migrate.cjs',
  ])
  const count = execute('docker', [
    'exec',
    `${projectName}-postgres-1`,
    'psql',
    '--username',
    'tungchiahui',
    '--dbname',
    'tungchiahui',
    '--tuples-only',
    '--no-align',
    '--command',
    'SELECT count(*) FROM drizzle.__drizzle_migrations',
  ]).stdout.trim()
  expect(count === '14', `Retained release expected fourteen migrations, found ${count}`)
}

async function verifyCompleteServerReleases() {
  const settings = hostSettingsSchema.parse({
    configRoot,
    dataRoot,
    projectName,
    manageSystemd: false,
  })
  const path = hostControlPath(settings)
  const initial = {
    sha: initialSha,
    webDigest: initialRegistryDigest,
    serviceDigest: initialServiceRegistryDigest,
    recoveryDigest: initialRecoveryRegistryDigest,
  }
  const candidate = {
    sha: input.PHASE12_GIT_SHA,
    webDigest: registryDigest,
    serviceDigest: serviceRegistryDigest,
    recoveryDigest: recoveryRegistryDigest,
  }
  initializeHostReleaseState(path)
  extractHostGeneration(settings, registryRepository, initial)
  stageHostGeneration(path, initial)
  commitHostGeneration(path, initial.sha)
  process.env.SITE_CONTROL_API_URL = `http://127.0.0.1:${String(input.PHASE12_ORIGIN_PORT)}`
  const postgresBefore = compose(['ps', '--quiet', 'postgres']).stdout.trim()
  const settingsPath = join(workRoot, 'host-settings.json')
  writeFileSync(settingsPath, JSON.stringify(settings), { mode: 0o600 })
  let supervisorEvents = ''
  let supervisor: ChildProcess | undefined
  const start = () => {
    const current = readHostRuntime(path).current_sha
    if (!current) throw new Error('Missing installed host executor')
    const directory = hostGenerationDirectory(settings, current)
    const child = spawn(
      join(directory, 'node'),
      [join(directory, 'release-supervisor.cjs'), settingsPath],
      { stdio: ['ignore', 'pipe', 'pipe'], detached: true },
    )
    child.stdout?.on('data', (chunk: Buffer) => {
      supervisorEvents = (supervisorEvents + chunk.toString('utf8')).slice(-16_000)
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      supervisorEvents = (supervisorEvents + chunk.toString('utf8')).slice(-16_000)
    })
    supervisor = child
  }
  const stop = async (signal: NodeJS.Signals = 'SIGTERM') => {
    const child = supervisor
    supervisor = undefined
    if (!child?.pid || child.exitCode !== null) return
    const exited = new Promise<void>((resolveExit) => child.once('exit', () => resolveExit()))
    process.kill(-child.pid, signal)
    await exited
  }
  const request = async (key: string) =>
    operationResponseSchema.parse(
      await controlRequest('/api/ops/deployments', {
        body: {
          gitSha: candidate.sha,
          imageDigest: candidate.webDigest,
          reason: 'Server complete release verification',
        },
        idempotencyKey: key,
        method: 'POST',
        purpose: key,
      }),
    ).operation
  const serviceShas = () =>
    ['control-api', 'content-worker', 'deploy-agent', 'observability-agent'].map((service) =>
      execute('docker', [
        'inspect',
        '--format',
        '{{index .Config.Labels "org.opencontainers.image.revision"}}',
        `${projectName}-${service}-1`,
      ]).stdout.trim(),
    )
  const legacyBefore = captureHostConvergence(settings)
  try {
    start()
    compose(['up', '--detach', '--no-deps', '--wait', '--force-recreate', 'deploy-agent'], false, {
      TUNGCHIAHUI_DEPLOYMENT_POLLING_ENABLED: 'false',
    })
    const created = await request('server-complete-release-001')
    // Simulate a whole executor unit exiting during its first durable phase.
    const deadline = Date.now() + 60_000
    while (!readHostCheckpoint(path, created.id) && Date.now() < deadline)
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 50))
    expect(
      Boolean(readHostCheckpoint(path, created.id)),
      'Host executor never checkpointed its job',
    )
    await stop('SIGKILL')
    start()
    const deployed = await waitForOperation(created.id)
    expect(
      deployed.status === 'completed',
      `Server restart did not complete the release: ${JSON.stringify(deployed)}; ${supervisorEvents}; ${JSON.stringify(listControlAuditEvents(path, created.id))}`,
    )
    expect(
      serviceShas().every((sha) => sha === candidate.sha),
      'Complete release left an independent service at an old SHA',
    )
    extractHostGeneration(settings, registryRepository, candidate)
    expect(
      readHostRuntime(path).current_sha === candidate.sha,
      'Host execution code did not switch to its verified generation',
    )
    expect(
      compose(['ps', '--quiet', 'postgres']).stdout.trim() === postgresBefore,
      'Ordinary release replaced PostgreSQL',
    )
    const migrationRunnerBeforeRollback = compose([
      'ps',
      '--all',
      '--quiet',
      'database-migrate',
    ]).stdout.trim()
    const migrationLedger = () =>
      execute('docker', [
        'exec',
        `${projectName}-postgres-1`,
        'psql',
        '--username',
        'tungchiahui',
        '--dbname',
        'tungchiahui',
        '--tuples-only',
        '--no-align',
        '--command',
        'SELECT hash,created_at FROM drizzle.__drizzle_migrations ORDER BY created_at',
      ]).stdout.trim()
    const expandedLedger = migrationLedger()
    const expectedLedger = readMigrationFiles({ migrationsFolder: '/workspace/drizzle' })
      .map(({ hash, folderMillis }) => `${hash}|${folderMillis}`)
      .join('\n')
    expect(
      expandedLedger === expectedLedger,
      'Candidate migration ledger does not match the release migration files',
    )
    const rollback = operationResponseSchema.parse(
      await controlRequest('/api/ops/rollbacks', {
        body: { reason: 'Whole server rollback verification' },
        idempotencyKey: 'server-complete-rollback-001',
        method: 'POST',
        purpose: 'server-complete-rollback',
      }),
    )
    const rolledBack = await waitForOperation(rollback.operation.id)
    expect(
      rolledBack.status === 'completed',
      `Whole server rollback failed: ${JSON.stringify(rolledBack)}; ${supervisorEvents}`,
    )
    expect(
      serviceShas().every((sha) => sha === initial.sha) &&
        readHostRuntime(path).current_sha === initial.sha,
      'Whole rollback did not restore independent services and executor',
    )
    expect(migrationLedger() === expandedLedger, 'Rollback changed the expanded migration ledger')
    expect(
      compose(['ps', '--all', '--quiet', 'database-migrate']).stdout.trim() ===
        migrationRunnerBeforeRollback,
      'Normal rollback recreated or replayed the retained release migration runner',
    )
    await stop()

    // Simulate a failed release whose Web slot was already compensated but whose host
    // convergence stopped with a durable `compensating` checkpoint. This is the production
    // 2026-11-12 state; recovery must use the same engine and must not replay an older
    // release's migration journal.
    restoreHostGeneration(path, legacyBefore.hostSha, legacyBefore.hostPreviousSha)
    // The fixture represents a host-supervised release: Deployment Polling must be off,
    // otherwise the standalone deploy-agent can claim the later retry before the supervisor.
    const recoveryBefore = captureHostConvergence(settings)
    expect(
      !recoveryBefore.deploymentPollingEnabled,
      'Recovery fixture left Deployment Polling enabled on the deploy-agent',
    )
    const failedRecovery = createInfrastructureOperation(
      path,
      {
        operationType: 'deploy',
        reason: 'Simulate a host release requiring audited recovery',
        target: { gitSha: candidate.sha, imageDigest: candidate.webDigest },
      },
      {
        id: 'server-console:host-recovery-fixture',
        kind: 'operator',
        capabilities: ['infrastructure-operation:create', 'infrastructure-operation:read'],
      },
      'host-recovery-fixture-001',
    ).operation
    const recoveryFixtureOwner = 'deploy-agent:host-recovery-fixture'
    const recoveryClaim = claimNextInfrastructureOperation(
      path,
      recoveryFixtureOwner,
      3600,
      new Date(),
      ['deploy'],
    )
    if (!recoveryClaim || recoveryClaim.id !== failedRecovery.id)
      throw new Error('Missing failed host recovery fixture claim')
    const recoveryLease = {
      leaseOwner: recoveryFixtureOwner,
      fencingToken: recoveryClaim.fencingToken,
    }
    startInfrastructureOperation(path, failedRecovery.id, recoveryLease)
    checkpointHostRelease(
      path,
      failedRecovery.id,
      recoveryLease,
      candidate,
      recoveryBefore,
      'prepared',
    )
    // The recreated deploy-agent health includes the host executor lease. Keep the
    // supervisor running so host convergence does not fail on a lease-only health check.
    start()
    const executorDeadline = Date.now() + 30_000
    while (!readHostExecutorStatus(path).healthy && Date.now() < executorDeadline)
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 250))
    expect(
      readHostExecutorStatus(path).healthy,
      'Host executor did not become ready before the recovery fixture',
    )
    provisionHost(releaseProvisionRequest(settings, registryRepository, candidate, recoveryBefore))
    checkpointHostRelease(
      path,
      failedRecovery.id,
      recoveryLease,
      candidate,
      recoveryBefore,
      'compensating',
    )
    finishInfrastructureOperation(path, failedRecovery.id, recoveryLease, {
      status: 'failed',
      phase: 'host-release-recovery-required',
      errorSummary: 'Fixture host release requires audited recovery',
    })
    const openrestyName = `${projectName}-openresty-1`
    const migrateContainerId = compose(['ps', '--all', '--quiet', 'database-migrate']).stdout.trim()
    const openrestyBeforeRecovery = execute('docker', [
      'inspect',
      '--format',
      '{{.Id}}',
      openrestyName,
    ]).stdout.trim()
    // Leave the running proxy config older than the restored file it is bound to.
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 1_100))
    const reboundAt = new Date()
    utimesSync(join(configRoot, 'openresty.conf'), reboundAt, reboundAt)
    const recovered = await recoverHostRelease(settings, failedRecovery.id)
    if ('checkOnly' in recovered) throw new Error('Recovery unexpectedly ran in check-only mode')
    expect(
      recovered.status === 'completed' && recovered.phase === 'host-release-recovered',
      `Audited host recovery did not complete: ${JSON.stringify(recovered)}`,
    )
    expect(
      getInfrastructureOperation(path, failedRecovery.id)?.status === 'failed' &&
        getInfrastructureOperation(path, failedRecovery.id)?.phase ===
          'host-release-recovery-required' &&
        readHostCheckpoint(path, failedRecovery.id)?.phase === 'compensating',
      'Recovery rewrote the original failed operation or its checkpoint',
    )
    expect(
      convergenceDifferences(recoveryBefore, captureHostConvergence(settings)).length === 0,
      'Recovery did not restore the durable convergence baseline',
    )
    expect(
      serviceShas().every((sha) => sha === initial.sha) && publicVersion().gitSha === initial.sha,
      'Recovery did not restore the previous services and Web release',
    )
    expect(
      compose(['ps', '--all', '--quiet', 'database-migrate']).stdout.trim() === migrateContainerId,
      'Recovery replayed the previous release migration journal',
    )
    expect(
      execute('docker', ['inspect', '--format', '{{.Id}}', openrestyName]).stdout.trim() !==
        openrestyBeforeRecovery,
      'Recovery did not rebind the stale OpenResty configuration',
    )
    await stop()

    // Persist a prepared operation, then corrupt only its candidate startup artifact.
    // Restart must use the healthy current generation, replay the job, and compensate on failed probe.
    const failed = await request('server-bad-executor-001')
    const fixtureOwner = 'deploy-agent:host:crash-fixture'
    expect(acquireHostExecutor(path, fixtureOwner), 'Fixture could not acquire stopped supervisor')
    const claimed = claimNextInfrastructureOperation(path, fixtureOwner, 3600, new Date(), [
      'deploy',
    ])
    if (!claimed || claimed.id !== failed.id)
      throw new Error('Missing failed executor fixture claim')
    const lease = { leaseOwner: fixtureOwner, fencingToken: claimed.fencingToken }
    startInfrastructureOperation(path, claimed.id, lease)
    extractHostGeneration(settings, registryRepository, candidate)
    checkpointHostRelease(
      path,
      claimed.id,
      lease,
      candidate,
      captureHostConvergence(settings),
      'prepared',
    )
    writeFileSync(
      join(hostGenerationDirectory(settings, candidate.sha), 'host-coordinator.cjs'),
      'process.exit(41)\n',
    )
    releaseHostExecutor(path, fixtureOwner)
    start()
    const rejected = await waitForOperation(failed.id)
    if (
      rejected.status !== 'failed' ||
      getInfrastructureOperation(path, failed.id)?.phase !== 'host-release-reverted'
    )
      console.error(
        JSON.stringify({
          audit: listControlAuditEvents(path, failed.id).slice(-12),
          checkpointPhase: readHostCheckpoint(path, failed.id)?.phase,
          operation: getInfrastructureOperation(path, failed.id),
          rejected,
          supervisor: supervisorEvents.slice(-4_000),
        }),
      )
    expect(
      rejected.status === 'failed' &&
        getInfrastructureOperation(path, failed.id)?.phase === 'host-release-reverted',
      'Bad candidate startup did not restore previous services',
    )
    expect(
      publicVersion().gitSha === initial.sha && serviceShas().every((sha) => sha === initial.sha),
      'Failed startup left new Web or independent services active',
    )
    expect(
      compose(['ps', '--quiet', 'postgres']).stdout.trim() === postgresBefore,
      'Compensation replaced PostgreSQL',
    )
    const retried = await request('server-complete-release-retry-001')
    const retriedOperation = await waitForOperation(retried.id)
    expect(
      retriedOperation.status === 'completed',
      'Clean immutable candidate could not recover after failed startup',
    )
    const retriedShas = serviceShas()
    if (!retriedShas.every((sha) => sha === candidate.sha))
      console.error(
        JSON.stringify({
          audit: listControlAuditEvents(path, retried.id).slice(-10),
          images: ['control-api', 'content-worker', 'deploy-agent', 'observability-agent'].map(
            (service) =>
              execute('docker', [
                'inspect',
                '--format',
                '{{.Config.Image}}|{{index .Config.Labels "org.opencontainers.image.revision"}}',
                `${projectName}-${service}-1`,
              ]).stdout.trim(),
          ),
          retried: retriedOperation,
          shas: retriedShas,
          supervisor: supervisorEvents.slice(-4_000),
        }),
      )
    expect(
      retriedShas.every((sha) => sha === candidate.sha),
      'Retry did not complete independent-service upgrade',
    )

    const bootstrap = createInfrastructureOperation(
      path,
      {
        operationType: 'server-migration',
        reason: 'Verify pre-bootstrap application rollback',
        target: { action: 'provision-only', inventoryHost: 'ddns.tungchiahui.cn' },
      },
      {
        id: 'server-console:bootstrap',
        kind: 'operator',
        capabilities: ['infrastructure-operation:create', 'infrastructure-operation:read'],
      },
      'host-bootstrap:legacy-fixture',
    ).operation
    const owner = 'deploy-agent:bootstrap:legacy-fixture'
    const bootstrapClaim = claimNextInfrastructureOperation(path, owner, 3600, new Date(), [
      'server-migration',
    ])
    if (!bootstrapClaim || bootstrapClaim.id !== bootstrap.id)
      throw new Error('Missing exclusive bootstrap fixture')
    const bootstrapLease = { leaseOwner: owner, fencingToken: bootstrapClaim.fencingToken }
    startInfrastructureOperation(path, bootstrap.id, bootstrapLease)
    recordHostBootstrapBaseline(
      path,
      { ...legacyBefore, hostSha: null, hostPreviousSha: null },
      bootstrap.id,
      bootstrapLease,
    )
    finishInfrastructureOperation(path, bootstrap.id, bootstrapLease, {
      status: 'completed',
      phase: 'host-bootstrap-verified',
    })
    const baseline = operationResponseSchema.parse(
      await controlRequest('/api/ops/rollbacks', {
        body: { reason: 'Verify the retained pre-bootstrap Web slot' },
        idempotencyKey: 'server-bootstrap-baseline-rollback-001',
        method: 'POST',
        purpose: 'server-bootstrap-baseline',
      }),
    )
    const baselineResult = await waitForOperation(baseline.operation.id)
    expect(
      baselineResult.status === 'completed',
      `Pre-bootstrap Web rollback failed: ${JSON.stringify(baselineResult)}; ${supervisorEvents}`,
    )
    expect(
      publicVersion().gitSha === initial.sha &&
        serviceShas().every((sha) => sha === candidate.sha) &&
        readHostRuntime(path).current_sha === candidate.sha,
      'Pre-bootstrap rollback removed the installed execution layer or failed to restore the old Web slot',
    )
    await verifyComponentImageReuse()
  } finally {
    await stop()
    // The following foundation probes exercise the standalone container executor. Restore
    // that fixture's polling mode after stopping the host supervisor for this test scope.
    compose(['up', '--detach', '--no-deps', '--wait', 'deploy-agent'], false, {
      TUNGCHIAHUI_DEPLOYMENT_POLLING_ENABLED: 'true',
    })
  }
}

async function verifyPostgresImageMaintenance() {
  const settings = hostSettingsSchema.parse({
    configRoot,
    dataRoot,
    projectName,
    manageSystemd: false,
  })
  const path = hostControlPath(settings),
    owner = 'deploy-agent:host:postgres-maintenance-fixture'
  if (!acquireHostExecutor(path, owner))
    throw new Error('Maintenance fixture could not acquire Host Adapter')
  const heartbeat = spawn(process.execPath, ['/maintenance-host-heartbeat.cjs', path, owner], {
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  try {
    // The fixture uses a loopback-only registry and S3Mock through the same recovery helper.
    const publish = (source: string, tag: string) => {
      const reference = `${registryRepository}-postgres:${tag}`
      execute('docker', ['tag', source, reference])
      execute('docker', ['push', reference])
      const digest = selectImageRegistryReference(
        JSON.parse(
          execute('docker', ['image', 'inspect', '--format', '{{json .RepoDigests}}', reference])
            .stdout,
        ) as unknown,
        `${registryRepository}-postgres`,
      ).split('@')[1]
      return z
        .string()
        .regex(/^sha256:[a-f0-9]{64}$/)
        .parse(digest)
    }
    const wrapper = join(workRoot, 'postgres-old-fixture')
    mkdirSync(wrapper, { recursive: true })
    writeFileSync(
      join(wrapper, 'Dockerfile'),
      `FROM ${postgresImage}\nLABEL cn.tungchiahui.maintenance-fixture="retained"\n`,
    )
    const oldTag = `${projectName}-postgres-retained:${initialSha}`
    execute('docker', ['build', '--file', join(wrapper, 'Dockerfile'), '--tag', oldTag, wrapper])
    const oldDigest = publish(oldTag, initialSha),
      newDigest = publish(postgresImage, input.PHASE12_GIT_SHA)
    compose(['up', '--detach', '--no-deps', '--wait', 'postgres'], false, {
      TUNGCHIAHUI_POSTGRES_IMAGE: `${registryRepository}-postgres:${initialSha}`,
    })
    compose(['up', '--detach', '--no-deps', '--wait', 'deploy-agent'], false, {
      TUNGCHIAHUI_DEPLOYMENT_POLLING_ENABLED: 'false',
      TUNGCHIAHUI_RECOVERY_IMAGE: recoveryImage,
    })
    const currentPostgresId = compose(['ps', '--quiet', 'postgres']).stdout.trim()
    const gatewayStatus = (route: string) =>
      Number(
        execute('curl', [
          '--noproxy',
          '*',
          '--silent',
          '--output',
          '/dev/null',
          '--write-out',
          '%{http_code}',
          `http://127.0.0.1:${input.PHASE12_ORIGIN_PORT}${route}`,
        ]).stdout,
      )
    const env = parseEnv(readFileSync(productionEnvPath, 'utf8'))
    const databaseUrl = z.string().parse(env.DATABASE_ADMIN_URL)
    const network = `${projectName}_database`
    const ip = execute('docker', [
      'inspect',
      '--format',
      `{{(index .NetworkSettings.Networks "${network}").IPAddress}}`,
      `${projectName}-postgres-1`,
    ]).stdout.trim()
    const url = new URL(databaseUrl)
    url.hostname = ip
    url.port = '5432'
    const search = new SearchIndexRepository(url.toString())
    try {
      await search.reindexLocales(['zh-cn', 'zh-hk', 'zh-tw', 'en-us'])
    } finally {
      await search.close()
    }
    const backup = listRecoveryBackups(path).find(
      (record) => record.valid && record.backupType === 'full',
    )
    if (!backup) throw new Error('Maintenance fixture requires verified full backup')
    const base = {
      action: 'postgres-image-upgrade',
      environment: 'production',
      oldDigest,
      newDigest,
      candidateSha: input.PHASE12_GIT_SHA,
      backupId: backup.backupId,
      mode: 'preflight',
    } as const
    const request = async (target: unknown, key: string) =>
      operationResponseSchema.parse(
        await controlRequest('/api/ops/infrastructure-operations', {
          body: {
            operationType: 'server-migration',
            reason: 'Disposable audited PostgreSQL maintenance',
            target,
          },
          idempotencyKey: key,
          method: 'POST',
          purpose: 'postgres-maintenance-fixture',
        }),
      ).operation
    function claim() {
      const claimed = claimNextInfrastructureOperation(
        path,
        owner,
        3600,
        new Date(),
        ['server-migration'],
        'postgres-image-upgrade',
      )
      if (!claimed) throw new Error('Missing maintenance fixture claim')
      const lease = { leaseOwner: owner, fencingToken: claimed.fencingToken }
      return { operation: startInfrastructureOperation(path, claimed.id, lease), lease }
    }
    function platform(
      operationId: string,
      lease: { leaseOwner: string; fencingToken: number },
      rejectCandidate = false,
    ) {
      class DisposableMaintenance extends HostPostgresMaintenance {
        private rejected = false
        protected override recovery(mode: 'verify' | 'backup', identity: string) {
          return z.record(z.string(), z.unknown()).parse(
            JSON.parse(
              execute('docker', [
                'run',
                '--rm',
                '--network',
                'host',
                '--volumes-from',
                `${projectName}-deploy-agent-1`,
                ...Object.entries({
                  ...migrationBackupEnvironment,
                  BACKUP_WORK_DIRECTORY: '/var/lib/tungchiahui-backup-work',
                }).flatMap(([key, value]) => ['--env', `${key}=${value}`]),
                recoveryImage,
                'node',
                'dist/postgres-maintenance-recovery.cjs',
                mode,
                identity,
                operationId,
                lease.leaseOwner,
                String(lease.fencingToken),
              ]).stdout.trim(),
            ) as unknown,
          )
        }
        override async quiesce(baseline: Readonly<Record<string, unknown>>) {
          await super.quiesce(baseline)
          expect(gatewayStatus('/') === 503, 'Website did not enter maintenance')
          expect(
            gatewayStatus('/api/ops/health/measurements') === 503,
            'Private control route remained open during maintenance',
          )
          expect(
            gatewayStatus(`/api/ops/infrastructure-operations/${operationId}`) !== 503,
            'Recovery status route was blocked',
          )
        }
        override async stop() {
          await super.stop()
          const status = operationResponseSchema.parse(
            await controlRequest(`/api/ops/infrastructure-operations/${operationId}`, {
              purpose: 'postgres-down-maintenance-status',
            }),
          )
          expect(
            status.operation.id === operationId,
            'SQLite maintenance status failed while PostgreSQL was stopped',
          )
        }
        override async verify(
          target: PostgresMaintenanceTarget,
          image: PostgresMaintenanceImage,
          database: Readonly<Record<string, unknown>>,
        ) {
          if (rejectCandidate && image === 'new' && !this.rejected) {
            this.rejected = true
            throw new Error('Injected candidate rejection')
          }
          await super.verify(target, image, database)
        }
      }
      const result = new DisposableMaintenance(settings, operationId)
      result.lease = lease
      return result
    }
    const planned = await request(base, 'postgres-maintenance-preflight-001')
    const preflight = claim()
    const checked = await executePostgresMaintenance(
      path,
      preflight.operation,
      preflight.lease,
      platform(planned.id, preflight.lease),
    )
    expect(
      checked.status === 'completed',
      `Maintenance preflight rejected: ${JSON.stringify(listControlAuditEvents(path, planned.id).slice(-5))}`,
    )
    expect(
      compose(['ps', '--quiet', 'postgres']).stdout.trim() === currentPostgresId,
      'Preflight replaced PostgreSQL',
    )
    const executeTarget = postgresMaintenanceTargetSchema.parse({
      ...base,
      mode: 'execute',
      confirmation: 'POSTGRES-IMAGE-UPGRADE-PRODUCTION',
      preflightOperationId: planned.id,
      restoreEvidenceSha256: 'f'.repeat(64),
    })
    const failed = await request(executeTarget, 'postgres-maintenance-rollback-001')
    const failing = claim()
    const reverted = await executePostgresMaintenance(
      path,
      failing.operation,
      failing.lease,
      platform(failed.id, failing.lease, true),
    )
    expect(
      reverted.phase === 'postgres-image-reverted',
      `Candidate failure did not safely revert: ${JSON.stringify(listControlAuditEvents(path, failed.id).slice(-10))}`,
    )
    expect(gatewayStatus('/') === 200, 'Rollback left the website in maintenance')
    // A new preflight binds the recreated old container and current topology.
    const plannedAgain = await request(base, 'postgres-maintenance-preflight-002')
    const recheck = claim()
    const checkedAgain = await executePostgresMaintenance(
      path,
      recheck.operation,
      recheck.lease,
      platform(plannedAgain.id, recheck.lease),
    )
    expect(checkedAgain.status === 'completed', 'Repeated maintenance preflight failed')
    const target = postgresMaintenanceTargetSchema.parse({
      ...executeTarget,
      preflightOperationId: plannedAgain.id,
    })
    const accepted = await request(target, 'postgres-maintenance-crash-001')
    const running = claim(),
      host = platform(accepted.id, running.lease)
    const baseline = await host.prepare(target)
    checkpointRecoveryOperation(
      path,
      accepted.id,
      running.lease,
      'quiescing',
      { phase: 'quiescing', baseline, startedAt: new Date().toISOString() },
      'postgres-image-upgrade',
    )
    await host.quiesce(baseline)
    const database = await host.drain()
    await host.stop()
    const coldCopySha256 = await host.coldCopy(accepted.id)
    checkpointRecoveryOperation(
      path,
      accepted.id,
      running.lease,
      'candidate-starting',
      {
        phase: 'candidate-starting',
        baseline,
        database,
        coldCopySha256,
        startedAt: new Date().toISOString(),
      },
      'postgres-image-upgrade',
    )
    await host.start(target, 'new')
    releaseHostExecutor(path, owner)
    reconcileInfrastructureOperations(path)
    requeueDeploymentOperationForReconciliation(path, accepted.id)
    expect(acquireHostExecutor(path, owner), 'Host Adapter restart failed')
    const resumed = claim()
    const completed = await executePostgresMaintenance(
      path,
      resumed.operation,
      resumed.lease,
      platform(accepted.id, resumed.lease),
    )
    expect(
      completed.status === 'completed',
      `Interrupted image switch failed: ${JSON.stringify(listControlAuditEvents(path, accepted.id).slice(-10))}`,
    )
    expect(gatewayStatus('/') === 200, 'Completed maintenance left the public site unavailable')
    const postBackup = z
      .object({
        backupId: z.string(),
        valid: z.literal(true),
        primaryReplicaStatus: z.literal('fresh'),
        offsiteReplicaStatus: z.literal('fresh'),
      })
      .parse(completed.result?.postBackup)
    expect(postBackup.backupId !== backup.backupId, 'Maintenance reused the pre-switch backup')
    const converged = captureHostConvergence(settings)
    expect(
      converged.postgresImage === `${registryRepository}-postgres@${newDigest}`,
      'Host convergence lost the maintained PostgreSQL reference',
    )
    const databaseContainer = compose(['ps', '--quiet', 'postgres']).stdout.trim()
    const generationSha = readHostRuntime(path).current_sha
    if (!generationSha) throw new Error('Missing host generation after maintenance')
    provisionHost({
      ...releaseProvisionRequest(
        settings,
        registryRepository,
        readHostGeneration(path, generationSha),
        converged,
      ),
      applyMigrations: false,
    })
    expect(
      compose(['ps', '--quiet', 'postgres']).stdout.trim() === databaseContainer,
      'Ordinary services convergence replaced the maintained database',
    )

    console.log(
      JSON.stringify({
        postgresImageMaintenance: 'pass',
        candidateFailureRollback: 'pass',
        maintenanceCrashResume: 'pass',
        coldCopySha256,
        postBackupId: postBackup.backupId,
        productionTraffic: false,
      }),
    )
  } finally {
    const heartbeatExited = new Promise<void>((resolveExit) =>
      heartbeat.once('exit', () => resolveExit()),
    )
    heartbeat.kill('SIGTERM')
    await heartbeatExited
    releaseHostExecutor(path, owner)
    compose(['up', '--detach', '--no-deps', '--wait', 'deploy-agent'], false, {
      TUNGCHIAHUI_DEPLOYMENT_POLLING_ENABLED: 'true',
      TUNGCHIAHUI_RECOVERY_IMAGE: recoveryImage,
    })
  }
}

function publicVersion() {
  const port = String(input.PHASE12_ORIGIN_PORT)
  return z
    .object({ gitSha: z.string(), slot: z.enum(['blue', 'green']) })
    .passthrough()
    .parse(
      JSON.parse(
        execute('curl', [
          '--insecure',
          '--noproxy',
          '*',
          '--silent',
          `http://127.0.0.1:${port}/api/version`,
        ]).stdout,
      ) as unknown,
    )
}

async function verifyBlueGreenDeployment() {
  const controlContainer = compose(['ps', '--quiet', 'control-api']).stdout.trim()
  const applicationNetwork = `${projectName}_application`
  const controlIp = execute('docker', [
    'inspect',
    '--format',
    `{{(index .NetworkSettings.Networks "${applicationNetwork}").IPAddress}}`,
    controlContainer,
  ]).stdout.trim()
  process.env.SITE_CONTROL_API_URL = `http://${controlIp}:8080`
  process.env.SITE_OPERATOR_KEY_ID = 'phase12-test-operator'
  process.env.SITE_OPERATOR_PRIVATE_KEY_PATH = join(workRoot, 'operator-private.json')

  const digest = z
    .string()
    .regex(/^sha256:[a-f0-9]{64}$/)
    .parse(registryDigest)
  execute('docker', ['image', 'rm', registryTag], { allowFailure: true })
  execute('docker', ['image', 'rm', `${registryRepository}@${digest}`], { allowFailure: true })
  const candidateSha = input.PHASE12_GIT_SHA
  const removeCachedServiceTag = () => {
    execute('docker', ['image', 'rm', serviceRegistryTag], { allowFailure: true })
    execute('docker', ['image', 'rm', `${registryRepository}-service@${serviceRegistryDigest}`], {
      allowFailure: true,
    })
    expect(
      execute('docker', ['image', 'inspect', serviceRegistryTag], { allowFailure: true }).status !==
        0,
      'Migration registry tag was still cached before the deployment pull gate',
    )
  }
  removeCachedServiceTag()
  // Reproduce production skew: the stopped runner belongs to an older release,
  // while the target migration image initially exists only in the registry.
  const staleRevision = candidateSha === 'b'.repeat(40) ? 'c'.repeat(40) : 'b'.repeat(40)
  const staleBuildRoot = join(workRoot, 'stale-service-build')
  mkdirSync(staleBuildRoot, { recursive: true })
  const staleDockerfile = join(staleBuildRoot, 'Dockerfile')
  writeFileSync(
    staleDockerfile,
    `FROM ${serviceImage}\nLABEL org.opencontainers.image.revision=${staleRevision}\n`,
  )
  execute('docker', [
    'build',
    '--file',
    staleDockerfile,
    '--tag',
    staleServiceImage,
    staleBuildRoot,
  ])
  compose(['--profile', 'deployment', 'create', '--force-recreate', 'database-migrate'], false, {
    TUNGCHIAHUI_SERVICE_IMAGE: staleServiceImage,
  })
  const runnerName = `${projectName}-database-migrate-1`
  const inspectId = (name: string) =>
    execute('docker', ['inspect', '--format', '{{.Id}}', name]).stdout.trim()
  const runnerBefore = inspectId(runnerName)
  const postgresContainer = compose(['ps', '--quiet', 'postgres']).stdout.trim()
  const accountsBefore = psql(
    postgresContainer,
    'SELECT json_agg(a ORDER BY id) FROM app.accounts a',
  )
  // Retagging the SHA must not change the migration image selected by the Web release manifest.
  execute('docker', ['tag', staleServiceImage, serviceRegistryTag])
  execute('docker', ['push', serviceRegistryTag])
  removeCachedServiceTag()
  const created = operationResponseSchema.parse(
    await controlRequest('/api/ops/deployments', {
      body: { gitSha: candidateSha, imageDigest: digest, reason: 'Phase 14 production-like gate' },
      idempotencyKey: 'phase14-production-like-deployment-001',
      method: 'POST',
      purpose: 'phase14-deployment-create',
    }),
  )
  const deployed = await waitForOperation(created.operation.id)
  expect(
    deployed.status === 'completed',
    `Production-like deployment did not complete: ${JSON.stringify(deployed)}`,
  )
  const deployedVersion = publicVersion()
  expect(
    deployedVersion.gitSha === candidateSha && deployedVersion.slot === 'green',
    'Public entry did not switch to the green candidate',
  )
  const receipt = operationResponseSchema.parse(
    await controlRequest(`/api/ops/deployment-receipts/${candidateSha}/${digest.slice(7)}`, {
      purpose: 'phase14-completed-receipt-read',
    }),
  )
  expect(
    receipt.operation.id === created.operation.id,
    'Completed receipt did not match the exact deployed SHA/digest',
  )
  const candidateLabels = z
    .record(z.string(), z.string())
    .parse(
      JSON.parse(
        execute('docker', [
          'inspect',
          '--format',
          '{{json .Config.Labels}}',
          `${projectName}-web-green-1`,
        ]).stdout,
      ) as unknown,
    )
  expect(
    candidateLabels['org.opencontainers.image.revision'] === candidateSha,
    'Candidate container retained a stale template revision label',
  )
  expect(
    candidateLabels['cn.tungchiahui.release.service-digest'] === serviceRegistryDigest,
    'Candidate container lost the digest-bound service release label',
  )
  expect(inspectId(runnerName) !== runnerBefore, 'Stale migration runner was not replaced')
  expect(
    execute('docker', ['inspect', '--format', '{{.Image}}', runnerName]).stdout.trim() ===
      execute('docker', ['image', 'inspect', '--format', '{{.Id}}', serviceImage]).stdout.trim(),
    'Migration runner followed a moved tag instead of the digest-bound target service image',
  )
  expect(
    psql(postgresContainer, 'SELECT json_agg(a ORDER BY id) FROM app.accounts a') ===
      accountsBefore,
    'Deployment migration replay changed existing accounts',
  )

  const rollback = operationResponseSchema.parse(
    await controlRequest('/api/ops/rollbacks', {
      body: { reason: 'Phase 14 no-rebuild rollback gate' },
      idempotencyKey: 'phase14-production-like-rollback-001',
      method: 'POST',
      purpose: 'phase14-rollback-create',
    }),
  )
  const rolledBack = await waitForOperation(rollback.operation.id)
  expect(
    rolledBack.status === 'completed',
    `Production-like rollback did not complete: ${JSON.stringify(rolledBack)}`,
  )
  const rollbackVersion = publicVersion()
  expect(
    rollbackVersion.gitSha === initialSha && rollbackVersion.slot === 'blue',
    'Rollback did not switch to the retained blue image',
  )

  const failed = operationResponseSchema.parse(
    await controlRequest('/api/ops/deployments', {
      body: {
        gitSha: 'd'.repeat(40),
        imageDigest: `sha256:${'e'.repeat(64)}`,
        reason: 'Phase 14 missing immutable image failure gate',
      },
      idempotencyKey: 'phase14-production-like-deployment-failure-001',
      method: 'POST',
      purpose: 'phase14-deployment-failure-create',
    }),
  )
  const rejected = await waitForOperation(failed.operation.id)
  expect(rejected.status === 'failed', 'Missing immutable image was not rejected')
  const failureVersion = publicVersion()
  expect(
    failureVersion.gitSha === initialSha && failureVersion.slot === 'blue',
    'Failed inactive deployment changed the active public release',
  )
  const retainedGreen = z
    .array(
      z.object({
        Config: z.object({ Env: z.array(z.string()).nullable() }),
        State: z.object({ Running: z.boolean() }),
      }),
    )
    .parse(
      JSON.parse(execute('docker', ['inspect', `${projectName}-web-green-1`]).stdout) as unknown,
    )[0]
  const retainedGreenEnvironment = new Map(
    retainedGreen?.Config.Env?.map((entry) => {
      const separatorIndex = entry.indexOf('=')
      return [entry.slice(0, separatorIndex), entry.slice(separatorIndex + 1)] as const
    }) ?? [],
  )
  expect(
    retainedGreenEnvironment.get('SITE_DEPLOYMENT_IMAGE_DIGEST') === digest &&
      retainedGreen?.State.Running === true,
    'Preflight failure removed or changed the retained rollback target',
  )

  compose(['stop', 'postgres'])
  try {
    const databaseUnavailable = operationResponseSchema.parse(
      await controlRequest('/api/ops/deployments', {
        body: {
          gitSha: input.PHASE12_GIT_SHA,
          imageDigest: digest,
          reason: 'Phase 14 PostgreSQL dependency failure gate',
        },
        idempotencyKey: 'phase14-postgres-down-deployment-001',
        method: 'POST',
        purpose: 'phase14-postgres-down-deployment-create',
      }),
    )
    const dependencyFailure = await waitForOperation(databaseUnavailable.operation.id)
    expect(
      dependencyFailure.status === 'failed',
      `PostgreSQL-down deployment did not fail explicitly: ${JSON.stringify(dependencyFailure)}`,
    )
    expect(
      dependencyFailure.errorSummary?.includes('Migration container failed') === true,
      `PostgreSQL dependency failure has no useful summary: ${JSON.stringify(dependencyFailure)}`,
    )
    const stillActive = publicVersion()
    expect(
      stillActive.gitSha === initialSha && stillActive.slot === 'blue',
      'PostgreSQL dependency failure changed the active public release',
    )
  } finally {
    await restorePostgresDependentServices()
  }
}

function psql(container: string, sql: string) {
  return execute('docker', [
    'exec',
    container,
    'psql',
    '--username',
    'tungchiahui',
    '--dbname',
    'tungchiahui',
    '--tuples-only',
    '--no-align',
    '--command',
    sql,
  ]).stdout.trim()
}

async function waitFor(description: string, check: () => boolean, timeoutMilliseconds = 90_000) {
  const deadline = Date.now() + timeoutMilliseconds
  while (Date.now() < deadline) {
    if (check()) return
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 500))
  }
  throw new Error(`Timed out waiting for ${description}`)
}

function inspectMigrationTargetHardening() {
  for (const service of [
    'control-api',
    'content-worker',
    'observability-agent',
    'openresty',
    'pgbouncer',
    'postgres',
    'web-blue',
    'web-green',
  ]) {
    const container = targetCompose(['ps', '--quiet', service]).stdout.trim()
    const inspection = z
      .array(
        z.object({
          Config: z.object({ User: z.string() }),
          HostConfig: z.object({
            CapDrop: z.array(z.string()).nullable(),
            Privileged: z.boolean(),
            ReadonlyRootfs: z.boolean(),
          }),
        }),
      )
      .parse(JSON.parse(execute('docker', ['inspect', container]).stdout) as unknown)[0]
    expect(inspection !== undefined, `Unable to inspect migration target ${service}`)
    expect(
      inspection.Config.User !== '' && !inspection.Config.User.startsWith('0:'),
      `${service} is root`,
    )
    expect(inspection.HostConfig.ReadonlyRootfs, `${service} target root is writable`)
    expect(!inspection.HostConfig.Privileged, `${service} target is privileged`)
    expect(
      inspection.HostConfig.CapDrop?.includes('ALL') === true,
      `${service} target does not drop all capabilities`,
    )
  }
}

async function verifyServerMigrationRehearsal() {
  const sourcePostgres = `${projectName}-postgres-1`
  const targetPostgres = `${targetProjectName}-postgres-1`
  const sourceNetwork = `${projectName}_database`
  const replicationRole = `phase17_replication_${process.pid}`
  const replicationSlot = `phase17_slot_${process.pid}`
  const replicationPassword = `phase17-disposable-replication-${process.pid}`
  const targetMarker = join(targetRoot, '.tungchiahui-disposable-server-migration-target')
  const sourceControlPath = join(dataRoot, 'control-state', 'control.db')
  const targetControlPath = join(targetDataRoot, 'control-state', 'control.db')
  const snapshotPath = join(workRoot, 'phase17-control-state.snapshot')
  let sourceStoppedAt = 0
  let measuredDowntimeMilliseconds = 0

  const actor: ActorIdentity = {
    capabilities: ['infrastructure-operation:create', 'infrastructure-operation:read'],
    id: 'operator:phase17-disposable-rehearsal',
    kind: 'operator',
  }
  initializeControlState(sourceControlPath, 'production')
  const created = createInfrastructureOperation(
    sourceControlPath,
    {
      operationType: 'server-migration',
      reason: 'Phase 17 disposable same-major server migration rehearsal',
      target: {
        action: 'planned-migration',
        inventoryHost: 'phase17-nonproduction-target',
      },
    },
    actor,
    `phase17-disposable-rehearsal-${process.pid}`,
  ).operation
  const claimed = claimNextInfrastructureOperation(
    sourceControlPath,
    'deploy-agent:server-migration',
    3_600,
    new Date(),
    ['server-migration'],
  )
  expect(claimed?.id === created.id, 'Server migration operation was not claimed')
  if (!claimed) throw new Error('Server migration operation was not claimed')
  const lease = {
    fencingToken: claimed.fencingToken,
    leaseOwner: 'deploy-agent:server-migration',
  }
  const running = startInfrastructureOperation(sourceControlPath, claimed.id, lease)

  const platform: ServerMigrationPlatform = {
    abortBeforePromotion: async () => {
      targetCompose(['--profile', 'deployment', 'down', '--volumes', '--remove-orphans'], true)
      if (sourceStoppedAt > 0) compose(['start', 'postgres'], true)
    },
    cutoverOrigin: async (inventoryHost) => {
      expect(inventoryHost === 'phase17-nonproduction-target', 'Origin cutover target drifted')
      return { originHostname: 'ddns.tungchiahui.cn' }
    },
    deployCandidateAndSmoke: async () => {
      targetCompose(['up', '--detach', '--wait'])
      const targetPort = String(input.PHASE17_TARGET_ORIGIN_PORT)
      for (const path of [
        '/api/health',
        '/api/ready',
        '/',
        '/blog/phase-3-seed',
        '/zh-cn/search?q=ROS2_Control',
        '/docs/ros2/core/index.html',
      ]) {
        curl([`http://[::1]:${targetPort}${path}`], 200)
      }
      const version = z
        .object({ gitSha: z.string().regex(/^[a-f0-9]{40}$/) })
        .passthrough()
        .parse(
          JSON.parse(
            execute('curl', [
              '--insecure',
              '--noproxy',
              '*',
              '--silent',
              `http://[::1]:${targetPort}/api/version`,
            ]).stdout,
          ) as unknown,
        )
      return { candidateSha: version.gitSha, smokePassed: true }
    },
    openNonWritingRollbackWindow: async () => {
      const sourceState = z
        .array(z.object({ State: z.object({ Running: z.boolean() }) }))
        .parse(JSON.parse(execute('docker', ['inspect', sourcePostgres]).stdout) as unknown)[0]
      expect(sourceState?.State.Running === false, 'Old PostgreSQL source is still writing')
      psql(
        targetPostgres,
        "INSERT INTO app.phase17_migration_probe(note) VALUES ('promoted-write')",
      )
      expect(
        psql(
          targetPostgres,
          "SELECT count(*) FROM app.phase17_migration_probe WHERE note = 'promoted-write'",
        ) === '1',
        'Promoted target does not accept writes',
      )
      return { sourceWriting: false }
    },
    preparePhysicalReplication: async () => {
      execute('docker', [
        'exec',
        sourcePostgres,
        '/bin/sh',
        '-c',
        `printf '%s\\n' 'host replication ${replicationRole} all scram-sha-256' >> /var/lib/postgresql/18/docker/pg_hba.conf`,
      ])
      psql(sourcePostgres, 'SELECT pg_reload_conf()')
      psql(sourcePostgres, `DROP ROLE IF EXISTS ${replicationRole}`)
      psql(
        sourcePostgres,
        `CREATE ROLE ${replicationRole} LOGIN REPLICATION PASSWORD '${replicationPassword}'`,
      )
      psql(
        sourcePostgres,
        `CREATE TABLE IF NOT EXISTS app.phase17_migration_probe (
          id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          note text NOT NULL UNIQUE
        ); TRUNCATE app.phase17_migration_probe RESTART IDENTITY;
        INSERT INTO app.phase17_migration_probe(note) VALUES ('base-backup-row');`,
      )
      writeFileSync(targetMarker, 'phase17-disposable-target\n')
      expect(
        readFileSync(targetMarker, 'utf8').trim() === 'phase17-disposable-target',
        'Migration target marker is missing',
      )
      targetCompose(['--profile', 'deployment', 'down', '--remove-orphans'])
      execute('docker', [
        'run',
        '--rm',
        '--user',
        '0:0',
        '--entrypoint',
        '/bin/sh',
        '--mount',
        `type=bind,source=${join(targetDataRoot, 'postgres')},target=/phase17-target`,
        postgresImage,
        '-c',
        'find /phase17-target -mindepth 1 -delete',
      ])
      execute('docker', [
        'run',
        '--rm',
        '--network',
        sourceNetwork,
        '--env',
        `PGPASSWORD=${replicationPassword}`,
        '--mount',
        `type=bind,source=${join(targetDataRoot, 'postgres')},target=/var/lib/postgresql`,
        postgresImage,
        'pg_basebackup',
        '--host',
        sourcePostgres,
        '--username',
        replicationRole,
        '--pgdata',
        '/var/lib/postgresql/18/docker',
        '--format=plain',
        '--wal-method=stream',
        '--write-recovery-conf',
        '--create-slot',
        `--slot=${replicationSlot}`,
        '--checkpoint=fast',
      ])
      targetCompose(['create', 'postgres'])
      execute('docker', ['network', 'connect', sourceNetwork, targetPostgres])
      execute('docker', ['start', targetPostgres])
      await waitFor('target PostgreSQL streaming recovery', () => {
        const result = execute(
          'docker',
          [
            'exec',
            targetPostgres,
            'psql',
            '--username',
            'tungchiahui',
            '--dbname',
            'tungchiahui',
            '--tuples-only',
            '--no-align',
            '--command',
            'SELECT pg_is_in_recovery()',
          ],
          { allowFailure: true },
        )
        return result.status === 0 && result.stdout.trim() === 't'
      })
      psql(sourcePostgres, "INSERT INTO app.phase17_migration_probe(note) VALUES ('streamed-row')")
      psql(sourcePostgres, 'SELECT pg_switch_wal()')
      await waitFor(
        'streamed migration row',
        () =>
          psql(
            targetPostgres,
            "SELECT count(*) FROM app.phase17_migration_probe WHERE note = 'streamed-row'",
          ) === '1',
      )
      return { postgresMajor: 18, replicationMode: 'physical-streaming' }
    },
    promoteTarget: async () => {
      execute('docker', [
        'exec',
        targetPostgres,
        'pg_ctl',
        'promote',
        '--pgdata=/var/lib/postgresql/18/docker',
        '--wait',
      ])
      expect(psql(targetPostgres, 'SELECT pg_is_in_recovery()') === 'f', 'Target was not promoted')
      const timeline = z.coerce
        .number()
        .int()
        .positive()
        .parse(psql(targetPostgres, 'SELECT timeline_id FROM pg_control_checkpoint()'))
      return { promoted: true, timeline }
    },
    provisionTarget: async (inventoryHost) => {
      expect(
        inventoryHost === 'phase17-nonproduction-target',
        'Numeric bootstrap address persisted',
      )
      runMigrationTargetProvision()
      inspectMigrationTargetHardening()
      return { idempotent: true, stableIdentity: inventoryHost }
    },
    quiesceWritesAndAwaitFinalWal: async () => {
      psql(sourcePostgres, "INSERT INTO app.phase17_migration_probe(note) VALUES ('final-wal-row')")
      psql(sourcePostgres, 'SELECT pg_switch_wal()')
      const finalWalLsn = psql(sourcePostgres, 'SELECT pg_current_wal_lsn()')
      await waitFor('final WAL replay', () => {
        const caughtUp = psql(
          targetPostgres,
          `SELECT pg_last_wal_replay_lsn() >= '${finalWalLsn}'::pg_lsn`,
        )
        return caughtUp === 't'
      })
      sourceStoppedAt = performance.now()
      compose(['stop', 'postgres'])
      return { finalWalLsn, lagBytes: 0, sourceWriting: false }
    },
    reconnectApplication: async () => {
      curl([`http://[::1]:${String(input.PHASE17_TARGET_ORIGIN_PORT)}/api/ready`], 200)
      measuredDowntimeMilliseconds = performance.now() - sourceStoppedAt
      targetCompose(['start', 'control-api', 'deploy-agent'])
      return { ready: true }
    },
    transferControlState: async () => {
      targetCompose(['stop', 'deploy-agent', 'control-api'])
      const sourceEvidence = createConsistentControlStateSnapshot(sourceControlPath, snapshotPath)
      const restored = restoreControlStateSnapshot(snapshotPath, targetControlPath, 'production')
      execute('chown', ['10002:10050', targetControlPath])
      execute('chmod', ['0660', targetControlPath])
      expect(
        restored.auditDigest === sourceEvidence.auditDigest,
        'Control-state audit digest drifted',
      )
      expect(
        JSON.stringify(readDeploymentState(targetControlPath)) ===
          JSON.stringify(readDeploymentState(sourceControlPath)),
        'Active/previous release state drifted during transfer',
      )
      const transferred = getInfrastructureOperation(targetControlPath, running.id)
      expect(
        transferred?.phase === 'final-wal-confirmed' && transferred.leaseOwner === lease.leaseOwner,
        'Migration operation phase or lease did not survive transfer',
      )
      return {
        auditDigest: restored.auditDigest,
        operationPhase: transferred.phase,
        schemaVersion: restored.schemaVersion,
      }
    },
    verifyPostSwitch: async () => {
      const port = String(input.PHASE17_TARGET_ORIGIN_PORT)
      const stableUrl = `http://ddns.tungchiahui.cn:${port}`
      for (const path of ['/api/health', '/api/ready', '/', '/blog/phase-3-seed']) {
        const result = execute('curl', [
          '--ipv6',
          '--noproxy',
          '*',
          '--resolve',
          `ddns.tungchiahui.cn:${port}:[::1]`,
          '--silent',
          '--show-error',
          '--output',
          '/dev/null',
          '--write-out',
          '%{http_code}',
          `${stableUrl}${path}`,
        ])
        expect(result.stdout === '200', `AAAA-only post-switch probe failed for ${path}`)
      }
      expect(
        psql(targetPostgres, 'SELECT count(*) FROM app.phase17_migration_probe') === '3',
        'Promoted target lost a migration probe row',
      )
      return {
        downtimeMilliseconds: Number(measuredDowntimeMilliseconds.toFixed(2)),
        ipv6Only: true,
        noDataLoss: true,
        publicLikeSmokePassed: true,
      }
    },
    verifyReadinessAndAbortCriteria: async () => {
      execute('docker', [
        'exec',
        sourcePostgres,
        'pgbackrest',
        '--config=/etc/pgbackrest/pgbackrest.conf',
        '--stanza=tungchiahui',
        'check',
      ])
      const lagBytes = z.coerce
        .number()
        .nonnegative()
        .parse(
          psql(
            sourcePostgres,
            `SELECT COALESCE(pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn), 0)
             FROM pg_stat_replication WHERE application_name = 'walreceiver'`,
          ) || '0',
        )
      expect(psql(targetPostgres, 'SELECT pg_is_in_recovery()') === 't', 'Target is not a standby')
      return {
        backupFresh: true,
        lagBytes,
        replicationHealthy: true,
        storageReady: true,
        targetReady: true,
      }
    },
  }

  try {
    await executeServerMigrationOperation(running, lease, platform, {
      controlStatePath: sourceControlPath,
    })
    const finished = finishInfrastructureOperation(sourceControlPath, running.id, lease, {
      phase: 'migration-verified',
      status: 'completed',
    })
    expect(finished.status === 'completed', 'Server migration operation did not complete')

    targetCompose(['stop', 'deploy-agent', 'control-api'])
    createConsistentControlStateSnapshot(sourceControlPath, snapshotPath)
    restoreControlStateSnapshot(snapshotPath, targetControlPath, 'production')
    execute('chown', ['10002:10050', targetControlPath])
    execute('chmod', ['0660', targetControlPath])
    targetCompose(['start', 'control-api', 'deploy-agent'])
    expect(
      getInfrastructureOperation(targetControlPath, running.id)?.status === 'completed',
      'Completed migration operation did not survive final control-state reconciliation',
    )
    expect(
      inspectControlStateSnapshot(targetControlPath).integrity === 'ok',
      'Target state is corrupt',
    )
    const auditEvents = listControlAuditEvents(targetControlPath, running.id)
    expect(
      auditEvents.some((event) => event.eventType === 'infrastructure_operation_finished'),
      'Migration completion audit did not survive transfer',
    )
    return Object.freeze({
      auditContinuity: 'pass',
      controlStateTransfer: 'pass',
      measuredDowntimeMilliseconds: Number(measuredDowntimeMilliseconds.toFixed(2)),
      noDataLoss: 'pass',
      physicalStreamingReplication: 'pass',
      promotion: 'pass',
      rollbackWindow: 'old-host-non-writing',
      targetProvisionIdempotency: 'pass',
      targetStableIdentity: 'phase17-nonproduction-target',
      targetIpv6OnlyPublicLikeProbe: 'pass',
    })
  } catch (error: unknown) {
    try {
      finishInfrastructureOperation(sourceControlPath, running.id, lease, {
        errorSummary:
          error instanceof Error ? error.message : 'unknown migration rehearsal failure',
        phase: 'migration-failed',
        status: 'failed',
      })
    } catch (auditError: unknown) {
      console.error(
        `Unable to persist migration rehearsal failure: ${auditError instanceof Error ? auditError.message : 'unknown control-state failure'}`,
      )
    }
    throw error
  }
}

async function verifyComponentImageReuse() {
  const settings = hostSettingsSchema.parse({
    configRoot,
    dataRoot,
    projectName,
    manageSystemd: false,
  })
  const path = hostControlPath(settings)
  const installed = readHostRuntime(path).current_sha
  if (!installed) throw new Error('Component reuse fixture requires the installed host executor')
  const generation = readHostGeneration(path, installed)
  const services = [
    'control-api',
    'content-worker',
    'observability-agent',
    'deploy-agent',
    'postgres',
    'pgbouncer',
  ]
  const ids = () =>
    services.map((name) =>
      execute('docker', [
        'inspect',
        '--format',
        '{{.Id}}',
        `${projectName}-${name}-1`,
      ]).stdout.trim(),
    )
  const sha = input.PHASE12_GIT_SHA === '9'.repeat(40) ? '8'.repeat(40) : '9'.repeat(40)
  const root = join(workRoot, 'component-reuse')
  mkdirSync(root, { recursive: true })
  const dockerfile = join(root, 'Dockerfile')
  writeFileSync(
    dockerfile,
    `FROM ${webImage}\nLABEL org.opencontainers.image.revision=${sha} cn.tungchiahui.release.service-digest=${generation.serviceDigest} cn.tungchiahui.release.recovery-digest=${generation.recoveryDigest} cn.tungchiahui.release.service-sha=${generation.serviceSha ?? generation.sha} cn.tungchiahui.release.recovery-sha=${generation.recoverySha ?? generation.sha}\n`,
  )
  const reference = `${registryRepository}:${sha}`
  execute('docker', ['build', '--file', dockerfile, '--tag', reference, root])
  execute('docker', ['push', reference])
  const digest = z
    .string()
    .regex(/^sha256:[a-f0-9]{64}$/u)
    .parse(
      execute('docker', ['image', 'inspect', '--format', '{{index .RepoDigests 0}}', reference])
        .stdout.trim()
        .split('@')[1],
    )
  // Reuse the running supervisor from the complete-release fixture. Its standalone polling
  // mode transition is outside this deployment's container identity measurements.
  const before = ids()
  const future = new Date(Date.now() + 3600000)
  setReleasePullEnabled(path, true, future)
  try {
    await pollPublishedRelease(
      settings,
      async (url) => {
        const endpoint = String(url)
        if (endpoint.includes('git/ref/heads/main'))
          return Response.json({ object: { type: 'commit', sha } })
        if (endpoint.includes('deployments?'))
          return Response.json([
            {
              id: 900,
              sha,
              environment: 'production',
              creator: { login: 'github-actions[bot]' },
              payload: {
                version: 1,
                gitSha: sha,
                imageDigest: digest,
                serviceSha: generation.serviceSha ?? generation.sha,
                recoverySha: generation.recoverySha ?? generation.sha,
                runId: 900,
                automatic: true,
              },
            },
          ])
        if (endpoint.endsWith('actions/runs/900'))
          return Response.json({
            head_sha: sha,
            head_branch: 'main',
            event: 'push',
            path: '.github/workflows/release.yml',
            status: 'completed',
            conclusion: 'success',
          })
        throw new Error('Unexpected publication fixture request')
      },
      future,
    )
  } finally {
    setReleasePullEnabled(path, false)
  }
  const pulled = readReleasePull(path)
  const operationId = z.uuid().parse(pulled.status.operationId)
  const deployed = await waitForOperation(operationId)
  expect(
    deployed.status === 'completed',
    `Component reuse deployment failed: ${JSON.stringify(deployed)}`,
  )
  expect(publicVersion().gitSha === sha, 'Component reuse did not activate the new Web identity')
  const receiptResponse = await fetch(
    `http://127.0.0.1:${input.PHASE12_ORIGIN_PORT}/api/ops/releases/status?sha=${sha}&digest=${digest}`,
  )
  const receipt = z
    .object({ state: z.literal('completed'), current: z.object({ gitSha: z.literal(sha) }) })
    .parse(await receiptResponse.json())
  expect(
    receiptResponse.ok && receipt.state === 'completed',
    'Anonymous receipt did not confirm server pull deployment',
  )
  const after = ids()
  expect(
    after.every((id, index) => id === before[index]),
    `Unchanged component containers were recreated: ${services.filter((_, index) => after[index] !== before[index]).join(',')}`,
  )
  const current = readHostGeneration(path, sha)
  expect(
    current.serviceSha === (generation.serviceSha ?? generation.sha) &&
      current.recoverySha === (generation.recoverySha ?? generation.sha),
    'Component provenance was lost from the host journal',
  )
  const rollback = operationResponseSchema.parse(
    await controlRequest('/api/ops/rollbacks', {
      body: { reason: 'Verify rollback after component reuse' },
      idempotencyKey: 'component-reuse-rollback',
      method: 'POST',
      purpose: 'component-reuse-rollback',
    }),
  )
  const restored = await waitForOperation(rollback.operation.id)
  expect(
    restored.status === 'completed',
    `Component reuse rollback failed: ${JSON.stringify(restored)}`,
  )
  expect(
    ids().every((id, index) => id === before[index]),
    'Component reuse rollback recreated unchanged services',
  )
  console.log(
    JSON.stringify({
      immutableComponentReuse: 'pass',
      publishedReleasePull: 'pass',
      unchangedServiceContainers: services.length,
    }),
  )
}

async function main() {
  const productionEnv = createProductionEnv()
  try {
    startRegistry()
    buildImages()
    await verifyImageSecurity()
    runProvision()
    inspectHardening()
    verifyDatabaseRoleBindings(productionEnv.workerPassword)
    await initializeDeploymentFixture(productionEnv.workerPassword)
    await prepareVerifiedMigrationBackup()
    prepareRetainedReleaseSchema()
    await verifyBlueGreenDeployment()
    await verifyCompleteServerReleases()
    await verifyPostgresImageMaintenance()
    await verifyRoutingAndIpFamilies()
    await verifySecurityAndLoad()
    const migrationReadiness = await verifyServerMigrationRehearsal()
    verifyNoSecretLeakage(productionEnv.secretSentinels)
    console.log(
      JSON.stringify({
        hostBootstrapIdempotency: 'pass',
        blueGreenDeployment: 'pass',
        wholeServerReleaseAndRollback: 'pass',
        executorRestartAndStartupFailure: 'pass',
        containerHardening: 'pass',
        databaseRoleSeparation: 'pass',
        immutableImageFailureIsolation: 'pass',
        ipv4AndIpv6Origin: 'pass',
        nextDownControlRoute: 'pass',
        noRebuildRollback: 'pass',
        registryDigestPull: 'pass',
        openRestyValidationAndReload: 'pass',
        ...migrationReadiness,
        postgresDownDeploymentDependency: 'pass',
        postgresDownControlRoute: 'pass',
        productionTraffic: false,
        secretInjection: 'single-source-service-scoped-runtime',
        secretLogAndResponseLeakage: 'pass',
        sbomAndCriticalVulnerabilityScan: 'pass',
        securityHeadersAndAbuseControls: 'pass',
        ...readinessMeasurements,
        status: 'pass',
      }),
    )
  } catch (error) {
    const diagnostics = compose(['logs', '--no-color'], true)
    console.error(diagnostics.stdout)
    console.error(diagnostics.stderr)
    throw error
  } finally {
    targetCompose(['--profile', 'deployment', 'down', '--volumes', '--remove-orphans'], true)
    compose(['--profile', 'deployment', 'down', '--volumes', '--remove-orphans'], true)
    execute('docker', ['rm', '--force', registryContainer], { allowFailure: true })
    execute('docker', ['rm', '--force', migrationBackupS3], { allowFailure: true })
    execute(
      'chown',
      [
        '--recursive',
        `${String(input.PHASE12_HOST_UID)}:${String(input.PHASE12_HOST_GID)}`,
        input.PHASE12_HOST_ROOT,
      ],
      { allowFailure: true },
    )
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Unknown Phase 14 infrastructure failure')
  process.exitCode = 1
})
