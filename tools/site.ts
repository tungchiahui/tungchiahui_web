import { activateHostExecutor } from '../src/host-release/bootstrap'
import { hostSettingsSchema } from '../src/host-release/contracts'
import { createAccount } from './account/create'
import { configurePublishedReleases } from './ci/release-pull-command'
import { createContentSync } from './content/control-client'
import { createDeployment, createRollback, readDeploymentStatus } from './deployment/control-client'
import { resetDevelopmentStack, startDevelopmentStack, stopDevelopmentStack } from './dev/runtime'
import { runRetentionCleanup } from './maintenance/control-client'
import { createPostgresMaintenance, retryPostgresMaintenance } from './maintenance/postgres-client'
import { prepareMusic } from './music/prepare'
import { startMusicStudio } from './music/studio'
import {
  exportProductionConfiguration,
  restoreProductionConfiguration,
} from './production/config-backup'
import { runProductionDoctor } from './production/doctor'
import {
  initializeProductionSecrets,
  validateProductionSecrets,
} from './production/initialize-secrets'
import {
  createBackup,
  createBreakGlassRestore,
  createRestore,
  readBackupStatus,
  retryOffsiteBackup,
} from './recovery/control-client'
import { createServerMigration } from './server-migration/control-client'
import {
  assertToolchain,
  executePackageScript,
  parseSiteCommand,
  SiteUsageError,
} from './site-command'
import { runProductionAssetBackup } from './storage/run-asset-backup'
import { runExternalS3ContractFromEnvironment } from './storage/run-s3-contract'
import {
  cancelTranslationJob,
  createTranslationJob,
  readTranslationStatus,
} from './translation/control-client'
import { runLocalTranslation } from './translation/local-memory'

const usage = `Usage: ./site <command>

Development:
  dev       Start or reconcile the isolated local stack
  dev stop  Stop the stack without deleting local data
  dev reset --environment local --confirm RESET-LOCAL-DATA
            Delete only the displayed local Compose volumes and control-state directory

Validation:
  check     Run formatting, lint, source policy, typecheck, Renovate validation, and build
  test      Run unit, disposable integration, critical E2E, and migration suites
  help      Show this help

Accounts:
  account create --username <name> --role <owner|user> --database-url <url>

Deployment:
  status
  deploy [git-sha] [--image-digest sha256:<digest>] [--reason <text>] [--wait]
  rollback [--reason <text>]

Production setup:
  production bootstrap --sha <sha> --web-digest <digest> [--config-root /etc/tungchiahui]
  production doctor [--env-file /etc/tungchiahui/.env]
                    [--compose-file /etc/tungchiahui/compose.yaml]
                    [--project-name tungchiahui-production]
            Validate the canonical env, derived files and live service environment boundaries
  production secrets init [--output /etc/tungchiahui/.env]
            Generate the single plaintext production env file; refuses to overwrite
  production secrets validate [--env-file /etc/tungchiahui/.env]
            Validate the single production env file without printing values
  production secrets export --recipient <offline-age-recipient> --output <file.age>
                            [--env-file /etc/tungchiahui/.env]
            Encrypt the validated env for off-host recovery with a separate recipient
  production secrets restore --identity <offline-age-identity> --input <file.age>
                             [--output /etc/tungchiahui/.env]
            Restore only to a missing output path, validate, and write mode 0600

Server lifecycle:
  provision <inventory-hostname-or-alias> [--reason <text>]
  migrate-server <inventory-hostname-or-alias> [--reason <text>]

Automation:
  content sync <40-char-source-commit> [--refresh-aliases]

Recovery:
  backup --environment <local|test|production> --type <full|diff|incr> --reason <text>
  backup retry-offsite <backup-id> --environment <environment> --reason <text>
  backup status
  restore <backup-id-or-ISO-time> --environment <environment> --confirm RESTORE-<ENV> --reason <text>
  restore ... --break-glass --inventory-host <stable-ssh-alias>

Maintenance:
  release-pull enable|disable --confirm RELEASE-PULL-PRODUCTION --reason <reason>
  postgres-image preflight|execute --old-digest sha256:<digest> --new-digest sha256:<digest>
    [--old-registry <approved-domain> --new-registry <approved-domain>]
    --candidate-sha <40-char-sha> --backup-id <full-backup-id>
    --reason <text> --idempotency-key <stable-key>
    Execute additionally requires --preflight-operation <uuid>
    --restore-evidence-sha256 <sha256> --confirm POSTGRES-IMAGE-UPGRADE-PRODUCTION
  postgres-image retry --operation-id <held-uuid> --confirm POSTGRES-MAINTENANCE-RETRY
    --reason <approved-compensation-reason> --idempotency-key <stable-key>
  cleanup retention [--docker-only]
            Create and wait for an exact production dry-run plan
  cleanup retention [--docker-only] --execute --confirm RETENTION-CLEANUP-PRODUCTION [--reason <text>]
            Re-plan, fail closed on drift, then delete only approved retained resources

Translation:
  translate pending|changed|all --content-root <path> --dry-run
  translate article <source-path> --content-root <path> --dry-run
  translate <scope> --content-root <path> --execute --budget-usd <amount> --key-file <private-json>
  translate status [job-id] --content-root <path>
  translate cancel [job-id] --content-root <path>
  translate validate --content-root <path>

Music:
  music studio
            Open the loopback-only browser conversion tool
  music prepare --input <directory> --output <directory>
            Convert ordinary audio locally; preserve source files and existing destinations

Storage:
  storage contract s3 --confirm S3-NON-PRODUCTION
            Run the generic contract against the configured non-production S3-compatible target
  storage backup assets [--env-file /etc/tungchiahui/.env]
                        [--execute --confirm ASSET-BACKUP-PRESERVE-R2-ONLY]
            Hash-verify AList assets into R2 while preserving every R2-only object`

async function main() {
  assertToolchain(process.versions.node)
  const command = parseSiteCommand(process.argv.slice(2))

  switch (command.kind) {
    case 'release-pull-configure':
      console.log(JSON.stringify(await configurePublishedReleases(command), null, 2))
      return 0
    case 'postgres-image-maintenance-retry':
      console.log(JSON.stringify(await retryPostgresMaintenance(command), null, 2))
      return 0
    case 'postgres-image-maintenance':
      console.log(JSON.stringify(await createPostgresMaintenance(command), null, 2))
      return 0
    case 'music-studio':
      await startMusicStudio()
      return 0
    case 'music-prepare': {
      const result = await prepareMusic(command.inputDirectory, command.outputDirectory)
      console.log(JSON.stringify(result, null, 2))
      return result.results.some((row) => row.status === 'failed') ? 2 : 0
    }
    case 'account-create':
      console.log(
        JSON.stringify(await createAccount(command.databaseUrl, command.username, command.role)),
      )
      return 0
    case 'asset-backup':
      await runProductionAssetBackup({
        envFile: command.envFile,
        execute: command.execute,
      })
      return 0
    case 'backup-create': {
      console.log(JSON.stringify(await createBackup(command), null, 2))
      return 0
    }
    case 'backup-offsite-retry': {
      console.log(
        JSON.stringify(
          await retryOffsiteBackup(command.backupId, {
            environment: command.environment,
            reason: command.reason,
          }),
          null,
          2,
        ),
      )
      return 0
    }
    case 'backup-status': {
      console.log(JSON.stringify(await readBackupStatus(), null, 2))
      return 0
    }
    case 'check':
      return executePackageScript('site:check')
    case 'content-sync': {
      console.log(
        JSON.stringify(
          await createContentSync(command.sourceCommit, command.refreshAliases),
          null,
          2,
        ),
      )
      return 0
    }
    case 'deployment-create': {
      console.log(JSON.stringify(await createDeployment(command), null, 2))
      return 0
    }
    case 'dev-reset':
      resetDevelopmentStack()
      return 0
    case 'dev-start':
      await startDevelopmentStack()
      return 0
    case 'dev-stop':
      stopDevelopmentStack()
      return 0
    case 'help':
      console.log(usage)
      return 0
    case 'production-bootstrap':
      await activateHostExecutor(
        hostSettingsSchema.parse({
          configRoot: command.configRoot,
          dataRoot: command.dataRoot,
          projectName: command.projectName,
        }),
        command.sha,
        command.digest,
      )
      return 0
    case 'production-doctor':
      console.log(
        JSON.stringify(
          runProductionDoctor(command.envFile, command.composeFile, command.projectName),
          null,
          2,
        ),
      )
      return 0
    case 'production-secrets-init':
      initializeProductionSecrets(command.outputFile)
      return 0
    case 'production-secrets-export':
      console.log(JSON.stringify(exportProductionConfiguration(command), null, 2))
      return 0
    case 'production-secrets-restore':
      console.log(JSON.stringify(restoreProductionConfiguration(command), null, 2))
      return 0
    case 'production-secrets-validate':
      validateProductionSecrets(command.envFile)
      return 0
    case 'retention-cleanup':
      console.log(JSON.stringify(await runRetentionCleanup(command), null, 2))
      return 0
    case 'rollback-create': {
      console.log(JSON.stringify(await createRollback(command.reason), null, 2))
      return 0
    }
    case 'server-migration-create': {
      console.log(JSON.stringify(await createServerMigration(command), null, 2))
      return 0
    }
    case 'status': {
      console.log(JSON.stringify(await readDeploymentStatus(), null, 2))
      return 0
    }
    case 'test':
      return executePackageScript('site:test')
    case 'storage-contract-s3':
      await runExternalS3ContractFromEnvironment()
      return 0
    case 'restore': {
      const request = {
        ...(command.maintenanceOperationId
          ? { maintenanceOperationId: command.maintenanceOperationId }
          : {}),
        confirmation: command.confirmation,
        environment: command.environment,
        reason: command.reason,
        selector: command.selector,
      }
      const result = command.breakGlass
        ? await createBreakGlassRestore(request, command.inventoryHost ?? '')
        : await createRestore(request)
      console.log(JSON.stringify(result, null, 2))
      return 0
    }
    case 'translate': {
      const result =
        command.action === 'create'
          ? await createTranslationJob(command.request)
          : command.action === 'cancel'
            ? await cancelTranslationJob(command.jobId)
            : await readTranslationStatus(command.jobId)
      console.log(JSON.stringify(result, null, 2))
      return 0
    }
    case 'translate-local': {
      console.log(JSON.stringify(await runLocalTranslation(command), null, 2))
      return 0
    }
  }
}

main()
  .then((exitCode) => {
    process.exitCode = exitCode
  })
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : 'Unknown CLI failure'
    console.error(error instanceof SiteUsageError ? `${message}\n\n${usage}` : message)
    process.exitCode = 2
  })
