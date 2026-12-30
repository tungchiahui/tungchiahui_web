import { spawnSync } from 'node:child_process'
import { z } from 'zod'
import {
  type TranslationOperationRequest,
  translationOperationRequestSchema,
} from '../src/translation/contracts'
import { parseReleasePullCommand } from './ci/release-pull-command'
import {
  type PostgresMaintenanceCommand,
  type PostgresMaintenanceRetryCommand,
  parsePostgresMaintenanceCommand,
} from './maintenance/postgres-command'
import {
  type LocalTranslationCommand,
  parseLocalTranslationCommand,
} from './translation/local-command'

const defaultProductionEnvFile = '/etc/tungchiahui/.env'

export type SiteCommand =
  | ReturnType<typeof parseReleasePullCommand>
  | PostgresMaintenanceCommand
  | PostgresMaintenanceRetryCommand
  | Readonly<{ kind: 'music-studio' }>
  | Readonly<{ kind: 'music-prepare'; inputDirectory: string; outputDirectory: string }>
  | LocalTranslationCommand
  | Readonly<{
      databaseUrl: string
      kind: 'account-create'
      role: 'owner' | 'user'
      username: string
    }>
  | Readonly<{ envFile: string; execute: boolean; kind: 'asset-backup' }>
  | Readonly<{
      backupType: 'diff' | 'full' | 'incr'
      environment: 'local' | 'production' | 'test'
      kind: 'backup-create'
      reason: string
    }>
  | Readonly<{ kind: 'backup-status' }>
  | Readonly<{
      backupId: string
      environment: 'local' | 'production' | 'test'
      kind: 'backup-offsite-retry'
      reason: string
    }>
  | Readonly<{ kind: 'check' }>
  | Readonly<{
      execute: boolean
      dockerOnly: boolean
      kind: 'retention-cleanup'
      reason: string
    }>
  | Readonly<{
      gitSha?: string
      imageDigest?: string
      kind: 'deployment-create'
      reason: string
      wait: boolean
    }>
  | Readonly<{ kind: 'content-sync'; sourceCommit: string; refreshAliases: boolean }>
  | Readonly<{ kind: 'dev-reset' }>
  | Readonly<{ kind: 'dev-start' }>
  | Readonly<{ kind: 'dev-stop' }>
  | Readonly<{ kind: 'help' }>
  | Readonly<{
      composeFile: string
      envFile: string
      kind: 'production-doctor'
      projectName: string
    }>
  | Readonly<{
      kind: 'production-bootstrap'
      sha: string
      digest: string
      configRoot: string
      dataRoot: string
      projectName: string
    }>
  | Readonly<{ kind: 'production-secrets-init'; outputFile: string }>
  | Readonly<{
      envFile: string
      kind: 'production-secrets-export'
      outputFile: string
      recipient: string
    }>
  | Readonly<{
      identityFile: string
      inputFile: string
      kind: 'production-secrets-restore'
      outputFile: string
    }>
  | Readonly<{ envFile: string; kind: 'production-secrets-validate' }>
  | Readonly<{
      action: 'planned-migration' | 'provision-only'
      inventoryHost: string
      kind: 'server-migration-create'
      reason: string
    }>
  | Readonly<{ kind: 'rollback-create'; reason: string }>
  | Readonly<{ kind: 'status' }>
  | Readonly<{ kind: 'storage-contract-s3' }>
  | Readonly<{ kind: 'test' }>
  | Readonly<{
      maintenanceOperationId?: string
      breakGlass: boolean
      confirmation: string
      environment: 'local' | 'production' | 'test'
      inventoryHost?: string
      kind: 'restore'
      reason: string
      selector: Readonly<{ backupId: string }> | Readonly<{ targetTime: string }>
    }>
  | Readonly<{
      action: 'create'
      kind: 'translate'
      request: TranslationOperationRequest
    }>
  | Readonly<{ action: 'status'; jobId?: string; kind: 'translate' }>
  | Readonly<{ action: 'cancel'; jobId: string; kind: 'translate' }>

export class SiteUsageError extends Error {
  override readonly name = 'SiteUsageError'
}

export function assertToolchain(nodeVersion: string) {
  if (nodeVersion !== '24.19.0') {
    throw new SiteUsageError(`Node.js 24.19.0 is required; received ${nodeVersion}`)
  }
}

export function parseSiteCommand(arguments_: readonly string[]): SiteCommand {
  if (arguments_[0] === 'release-pull') return parseReleasePullCommand(arguments_.slice(1))
  if (arguments_[0] === 'postgres-image')
    return parsePostgresMaintenanceCommand(arguments_.slice(1))
  if (arguments_.length === 2 && arguments_[0] === 'music' && arguments_[1] === 'studio')
    return { kind: 'music-studio' }
  if (arguments_[0] === 'music' && arguments_[1] === 'prepare') {
    if (arguments_.length !== 6)
      throw new SiteUsageError(
        'Usage: ./site music prepare --input <directory> --output <directory>',
      )
    const options = new Map<string, string>()
    for (let i = 2; i < arguments_.length; i += 2) {
      const key = arguments_[i],
        value = arguments_[i + 1]
      if (!key || !value || !['--input', '--output'].includes(key) || options.has(key))
        throw new SiteUsageError('Invalid music preparation arguments')
      options.set(key, value)
    }
    const inputDirectory = options.get('--input'),
      outputDirectory = options.get('--output')
    if (!inputDirectory || !outputDirectory)
      throw new SiteUsageError('Input and output directories are required')
    return { kind: 'music-prepare', inputDirectory, outputDirectory }
  }
  if (arguments_[0] === 'translate' && arguments_.includes('--content-root'))
    return parseLocalTranslationCommand(arguments_.slice(1))
  if (arguments_.length === 0) {
    return Object.freeze({ kind: 'help' })
  }

  if (arguments_[0] === 'account' && arguments_[1] === 'create') {
    let username = ''
    let role: 'owner' | 'user' = 'user'
    let databaseUrl = process.env.CONTROL_API_DATABASE_URL ?? process.env.DATABASE_URL ?? ''
    let index = 2
    while (index < arguments_.length) {
      const argument = arguments_[index]
      if (argument === '--username')
        username = z
          .string()
          .min(1)
          .max(80)
          .parse(arguments_[index + 1])
      else if (argument === '--role') role = z.enum(['owner', 'user']).parse(arguments_[index + 1])
      else if (argument === '--database-url')
        databaseUrl = z
          .string()
          .url()
          .parse(arguments_[index + 1])
      else throw new SiteUsageError(`Unknown account argument: ${String(argument)}`)
      index += 2
    }
    if (!username || !databaseUrl)
      throw new SiteUsageError(
        'account create requires --username and --database-url (or CONTROL_API_DATABASE_URL)',
      )
    return Object.freeze({ databaseUrl, kind: 'account-create', role, username })
  }

  if (arguments_[0] === 'cleanup' && arguments_[1] === 'retention') {
    let execute = false
    let confirmed = false
    let dockerOnly = false
    let reason = 'manual production retention cleanup'
    let index = 2
    while (index < arguments_.length) {
      const argument = arguments_[index]
      if (argument === '--docker-only') {
        dockerOnly = true
        index += 1
        continue
      }
      if (argument === '--execute') {
        execute = true
        index += 1
        continue
      }
      if (argument === '--confirm') {
        confirmed = arguments_[index + 1] === 'RETENTION-CLEANUP-PRODUCTION'
        index += 2
        continue
      }
      if (argument === '--reason') {
        reason = z
          .string()
          .trim()
          .min(1)
          .max(1_000)
          .parse(arguments_[index + 1])
        index += 2
        continue
      }
      throw new SiteUsageError(`Unknown retention cleanup argument: ${String(argument)}`)
    }
    if (execute && !confirmed) {
      throw new SiteUsageError(
        'Retention cleanup execution requires --confirm RETENTION-CLEANUP-PRODUCTION',
      )
    }
    return Object.freeze({ dockerOnly, execute, kind: 'retention-cleanup', reason })
  }

  if (arguments_[0] === 'production' && arguments_[1] === 'secrets' && arguments_[2] === 'init') {
    let outputFile = defaultProductionEnvFile
    let index = 3
    while (index < arguments_.length) {
      const argument = arguments_[index]
      if (argument === '--output') {
        outputFile = z
          .string()
          .min(1)
          .parse(arguments_[index + 1])
        index += 2
        continue
      }
      throw new SiteUsageError(`Unknown production secrets init argument: ${String(argument)}`)
    }
    return Object.freeze({ kind: 'production-secrets-init', outputFile })
  }

  if (arguments_[0] === 'production' && arguments_[1] === 'bootstrap') {
    let sha = '',
      digest = '',
      configRoot = '/etc/tungchiahui',
      dataRoot = '/var/lib/tungchiahui',
      projectName = 'tungchiahui-production'
    for (let index = 2; index < arguments_.length; index += 2) {
      const value = z
        .string()
        .min(1)
        .parse(arguments_[index + 1])
      const argument = arguments_[index]
      if (argument === '--sha')
        sha = z
          .string()
          .regex(/^[a-f0-9]{40}$/)
          .parse(value)
      else if (argument === '--web-digest')
        digest = z
          .string()
          .regex(/^sha256:[a-f0-9]{64}$/)
          .parse(value)
      else if (argument === '--config-root') configRoot = value
      else if (argument === '--data-root') dataRoot = value
      else if (argument === '--project-name') projectName = value
      else throw new SiteUsageError(`Unknown server bootstrap argument: ${String(argument)}`)
    }
    if (!sha || !digest)
      throw new SiteUsageError('production bootstrap requires --sha and --web-digest')
    return Object.freeze({
      kind: 'production-bootstrap',
      sha,
      digest,
      configRoot,
      dataRoot,
      projectName,
    })
  }

  if (arguments_[0] === 'production' && arguments_[1] === 'doctor') {
    let envFile = defaultProductionEnvFile
    let composeFile = '/etc/tungchiahui/compose.yaml'
    let projectName = 'tungchiahui-production'
    let index = 2
    while (index < arguments_.length) {
      const argument = arguments_[index]
      const value = z
        .string()
        .min(1)
        .parse(arguments_[index + 1])
      if (argument === '--env-file') envFile = value
      else if (argument === '--compose-file') composeFile = value
      else if (argument === '--project-name') projectName = value
      else throw new SiteUsageError(`Unknown production doctor argument: ${String(argument)}`)
      index += 2
    }
    return Object.freeze({ composeFile, envFile, kind: 'production-doctor', projectName })
  }

  if (arguments_[0] === 'production' && arguments_[1] === 'secrets') {
    const action = arguments_[2]
    if (action === 'export') {
      let envFile = defaultProductionEnvFile
      let outputFile = ''
      let recipient = ''
      let index = 3
      while (index < arguments_.length) {
        const argument = arguments_[index]
        const value = z
          .string()
          .min(1)
          .parse(arguments_[index + 1])
        if (argument === '--env-file') envFile = value
        else if (argument === '--output') outputFile = value
        else if (argument === '--recipient') recipient = value
        else
          throw new SiteUsageError(
            `Unknown production secrets export argument: ${String(argument)}`,
          )
        index += 2
      }
      if (!outputFile || !recipient) {
        throw new SiteUsageError('production secrets export requires --recipient and --output')
      }
      return Object.freeze({ envFile, kind: 'production-secrets-export', outputFile, recipient })
    }
    if (action === 'restore') {
      let identityFile = ''
      let inputFile = ''
      let outputFile = defaultProductionEnvFile
      let index = 3
      while (index < arguments_.length) {
        const argument = arguments_[index]
        const value = z
          .string()
          .min(1)
          .parse(arguments_[index + 1])
        if (argument === '--identity') identityFile = value
        else if (argument === '--input') inputFile = value
        else if (argument === '--output') outputFile = value
        else
          throw new SiteUsageError(
            `Unknown production secrets restore argument: ${String(argument)}`,
          )
        index += 2
      }
      if (!identityFile || !inputFile) {
        throw new SiteUsageError('production secrets restore requires --identity and --input')
      }
      return Object.freeze({
        identityFile,
        inputFile,
        kind: 'production-secrets-restore',
        outputFile,
      })
    }
  }

  if (arguments_[0] === 'storage' && arguments_[1] === 'backup' && arguments_[2] === 'assets') {
    let execute = false
    let confirmed = false
    let envFile = defaultProductionEnvFile
    let index = 3
    while (index < arguments_.length) {
      const argument = arguments_[index]
      if (argument === '--execute') {
        execute = true
        index += 1
        continue
      }
      if (argument === '--confirm') {
        confirmed = arguments_[index + 1] === 'ASSET-BACKUP-PRESERVE-R2-ONLY'
        index += 2
        continue
      }
      if (argument === '--env-file') {
        envFile = z
          .string()
          .min(1)
          .parse(arguments_[index + 1])
        index += 2
        continue
      }
      if (argument === '--secret-file') {
        throw new SiteUsageError('storage backup assets now uses --env-file <path>')
      }
      throw new SiteUsageError(`Unknown asset backup argument: ${String(argument)}`)
    }
    if (execute && !confirmed) {
      throw new SiteUsageError(
        'Asset backup execution requires --confirm ASSET-BACKUP-PRESERVE-R2-ONLY',
      )
    }
    return Object.freeze({ envFile, execute, kind: 'asset-backup' })
  }

  if (
    arguments_[0] === 'production' &&
    arguments_[1] === 'secrets' &&
    arguments_[2] === 'validate'
  ) {
    let envFile = defaultProductionEnvFile
    let index = 3
    while (index < arguments_.length) {
      const argument = arguments_[index]
      if (argument === '--env-file') {
        envFile = z
          .string()
          .min(1)
          .parse(arguments_[index + 1])
        index += 2
        continue
      }
      throw new SiteUsageError(`Unknown production secrets validate argument: ${String(argument)}`)
    }
    return Object.freeze({ envFile, kind: 'production-secrets-validate' })
  }

  if (arguments_[0] === 'deploy') {
    let gitSha: string | undefined
    let imageDigest: string | undefined
    let reason = 'manual operator deployment'
    let wait = false
    let index = 1
    if (arguments_[index] !== undefined && !arguments_[index]?.startsWith('--')) {
      gitSha = z
        .string()
        .regex(/^[a-f0-9]{40}$/)
        .parse(arguments_[index])
      index += 1
    }
    while (index < arguments_.length) {
      const argument = arguments_[index]
      if (argument === '--image-digest') {
        imageDigest = z
          .string()
          .regex(/^sha256:[a-f0-9]{64}$/)
          .parse(arguments_[index + 1])
        index += 2
        continue
      }
      if (argument === '--reason') {
        reason = z
          .string()
          .trim()
          .min(1)
          .max(1_000)
          .parse(arguments_[index + 1])
        index += 2
        continue
      }
      if (argument === '--wait') {
        wait = true
        index += 1
        continue
      }
      throw new SiteUsageError(`Unknown deploy argument: ${String(argument)}`)
    }
    return Object.freeze({
      ...(gitSha === undefined ? {} : { gitSha }),
      ...(imageDigest === undefined ? {} : { imageDigest }),
      kind: 'deployment-create',
      reason,
      wait,
    })
  }

  if (arguments_[0] === 'migrate-server' || arguments_[0] === 'provision') {
    const inventoryHost = z
      .string()
      .regex(/^[a-zA-Z][a-zA-Z0-9._-]{0,252}$/)
      .safeParse(arguments_[1])
    if (!inventoryHost.success) {
      throw new SiteUsageError(`${arguments_[0]} requires a stable inventory hostname or SSH alias`)
    }
    let reason =
      arguments_[0] === 'provision'
        ? 'manual operator target provisioning'
        : 'manual operator planned server migration'
    let index = 2
    while (index < arguments_.length) {
      if (arguments_[index] !== '--reason') {
        throw new SiteUsageError(`Unknown ${arguments_[0]} argument: ${String(arguments_[index])}`)
      }
      reason = z
        .string()
        .trim()
        .min(1)
        .max(1_000)
        .parse(arguments_[index + 1])
      index += 2
    }
    return Object.freeze({
      action: arguments_[0] === 'provision' ? 'provision-only' : 'planned-migration',
      inventoryHost: inventoryHost.data,
      kind: 'server-migration-create',
      reason,
    })
  }

  if (
    arguments_[0] === 'content' &&
    arguments_[1] === 'sync' &&
    (arguments_.length === 3 || (arguments_.length === 4 && arguments_[3] === '--refresh-aliases'))
  ) {
    return Object.freeze({
      kind: 'content-sync',
      refreshAliases: arguments_[3] === '--refresh-aliases',
      sourceCommit: z
        .string()
        .regex(/^[a-f0-9]{40}$/)
        .parse(arguments_[2]),
    })
  }

  if (arguments_[0] === 'rollback') {
    let reason = 'manual operator rollback'
    if (arguments_.length > 1) {
      if (arguments_.length !== 3 || arguments_[1] !== '--reason') {
        throw new SiteUsageError('rollback accepts only --reason <text>')
      }
      reason = z.string().trim().min(1).max(1_000).parse(arguments_[2])
    }
    return Object.freeze({ kind: 'rollback-create', reason })
  }

  if (arguments_.length === 1) {
    switch (arguments_[0]) {
      case 'check':
        return Object.freeze({ kind: 'check' })
      case 'dev':
        return Object.freeze({ kind: 'dev-start' })
      case 'help':
        return Object.freeze({ kind: 'help' })
      case 'status':
        return Object.freeze({ kind: 'status' })
      case 'test':
        return Object.freeze({ kind: 'test' })
      default:
        throw new SiteUsageError(`Unknown command: ${arguments_[0]}`)
    }
  }

  if (arguments_.length === 2 && arguments_[0] === 'dev' && arguments_[1] === 'stop') {
    return Object.freeze({ kind: 'dev-stop' })
  }

  if (arguments_.length === 2 && arguments_[0] === 'backup' && arguments_[1] === 'status') {
    return Object.freeze({ kind: 'backup-status' })
  }

  if (arguments_[0] === 'backup' && arguments_[1] === 'retry-offsite') {
    const backupId = z.string().min(1).max(200).parse(arguments_[2])
    let environment: 'local' | 'production' | 'test' | undefined
    let reason: string | undefined
    let index = 3
    while (index < arguments_.length) {
      const argument = arguments_[index]
      if (argument === '--environment') {
        environment = z.enum(['local', 'test', 'production']).parse(arguments_[index + 1])
        index += 2
        continue
      }
      if (argument === '--reason') {
        reason = z
          .string()
          .trim()
          .min(1)
          .max(1_000)
          .parse(arguments_[index + 1])
        index += 2
        continue
      }
      throw new SiteUsageError(`Unknown backup retry argument: ${String(argument)}`)
    }
    if (!environment || !reason) {
      throw new SiteUsageError('backup retry-offsite requires --environment and --reason')
    }
    return Object.freeze({ backupId, environment, kind: 'backup-offsite-retry', reason })
  }

  if (arguments_[0] === 'backup') {
    let backupType: 'diff' | 'full' | 'incr' = 'full'
    let environment: 'local' | 'production' | 'test' | undefined
    let reason: string | undefined
    let index = 1
    while (index < arguments_.length) {
      const argument = arguments_[index]
      if (argument === '--environment') {
        environment = z.enum(['local', 'test', 'production']).parse(arguments_[index + 1])
        index += 2
        continue
      }
      if (argument === '--type') {
        backupType = z.enum(['full', 'diff', 'incr']).parse(arguments_[index + 1])
        index += 2
        continue
      }
      if (argument === '--reason') {
        reason = z
          .string()
          .trim()
          .min(1)
          .max(1_000)
          .parse(arguments_[index + 1])
        index += 2
        continue
      }
      throw new SiteUsageError(`Unknown backup argument: ${String(argument)}`)
    }
    if (!environment || !reason) {
      throw new SiteUsageError('backup requires --environment and --reason')
    }
    return Object.freeze({ backupType, environment, kind: 'backup-create', reason })
  }

  if (arguments_[0] === 'restore') {
    const selectorValue = arguments_[1]
    if (!selectorValue || selectorValue.startsWith('--')) {
      throw new SiteUsageError('restore requires a backup id or ISO timestamp')
    }
    const timestamp = z.iso.datetime({ offset: true }).safeParse(selectorValue)
    const selector = timestamp.success
      ? Object.freeze({ targetTime: timestamp.data })
      : Object.freeze({ backupId: z.string().min(1).max(200).parse(selectorValue) })
    let maintenanceOperationId: string | undefined
    let breakGlass = false
    let confirmation: string | undefined
    let environment: 'local' | 'production' | 'test' | undefined
    let inventoryHost: string | undefined
    let reason: string | undefined
    let index = 2
    while (index < arguments_.length) {
      const argument = arguments_[index]
      if (argument === '--maintenance-operation') {
        maintenanceOperationId = z.uuid().parse(arguments_[index + 1])
        index += 2
        continue
      }
      if (argument === '--environment') {
        environment = z.enum(['local', 'test', 'production']).parse(arguments_[index + 1])
        index += 2
        continue
      }
      if (argument === '--confirm') {
        confirmation = z
          .string()
          .min(1)
          .max(100)
          .parse(arguments_[index + 1])
        index += 2
        continue
      }
      if (argument === '--reason') {
        reason = z
          .string()
          .trim()
          .min(1)
          .max(1_000)
          .parse(arguments_[index + 1])
        index += 2
        continue
      }
      if (argument === '--break-glass') {
        breakGlass = true
        index += 1
        continue
      }
      if (argument === '--inventory-host') {
        inventoryHost = z
          .string()
          .regex(/^[a-zA-Z][a-zA-Z0-9._-]{0,252}$/)
          .parse(arguments_[index + 1])
        index += 2
        continue
      }
      throw new SiteUsageError(`Unknown restore argument: ${String(argument)}`)
    }
    if (!environment || !confirmation || !reason) {
      throw new SiteUsageError('restore requires --environment, --confirm, and --reason')
    }
    const expectedConfirmation = `RESTORE-${environment.toUpperCase()}`
    if (confirmation !== expectedConfirmation) {
      throw new SiteUsageError(`restore confirmation must be ${expectedConfirmation}`)
    }
    if (breakGlass !== (inventoryHost !== undefined)) {
      throw new SiteUsageError(
        'break-glass restore requires both --break-glass and --inventory-host',
      )
    }
    return Object.freeze({
      ...(maintenanceOperationId ? { maintenanceOperationId } : {}),
      breakGlass,
      confirmation,
      environment,
      ...(inventoryHost === undefined ? {} : { inventoryHost }),
      kind: 'restore',
      reason,
      selector,
    })
  }

  if (
    arguments_.length === 6 &&
    arguments_[0] === 'dev' &&
    arguments_[1] === 'reset' &&
    arguments_[2] === '--environment' &&
    arguments_[3] === 'local' &&
    arguments_[4] === '--confirm' &&
    arguments_[5] === 'RESET-LOCAL-DATA'
  ) {
    return Object.freeze({ kind: 'dev-reset' })
  }

  if (arguments_[0] === 'dev' && arguments_[1] === 'reset') {
    throw new SiteUsageError('Local reset requires: --environment local --confirm RESET-LOCAL-DATA')
  }

  if (arguments_[0] === 'translate') {
    const translationArguments = arguments_.slice(1)
    if (translationArguments[0] === 'status') {
      if (translationArguments.length > 2)
        throw new SiteUsageError('translate status accepts at most one job id')
      return Object.freeze({
        action: 'status' as const,
        ...(translationArguments[1] === undefined
          ? {}
          : { jobId: z.uuid().parse(translationArguments[1]) }),
        kind: 'translate' as const,
      })
    }
    if (translationArguments[0] === 'cancel') {
      if (translationArguments.length !== 2)
        throw new SiteUsageError('translate cancel requires one job id')
      return Object.freeze({
        action: 'cancel' as const,
        jobId: z.uuid().parse(translationArguments[1]),
        kind: 'translate' as const,
      })
    }
    const scope = z
      .enum(['pending', 'changed', 'article', 'all'])
      .safeParse(translationArguments[0])
    if (!scope.success)
      throw new SiteUsageError(
        'translate requires pending, changed, article, all, status, or cancel',
      )
    let index = 1
    let articleSourcePath: string | undefined
    if (scope.data === 'article') {
      articleSourcePath = translationArguments[index]
      if (!articleSourcePath || articleSourcePath.startsWith('--')) {
        throw new SiteUsageError('translate article requires a source path')
      }
      index += 1
    }
    let mode: 'dry-run' | 'execute' | undefined
    let budgetUsd: number | undefined
    let force = false
    let retranslationConfirmation: 'RETRANSLATE' | undefined
    while (index < translationArguments.length) {
      const argument = translationArguments[index]
      if (argument === '--dry-run' || argument === '--execute') {
        if (mode !== undefined) throw new SiteUsageError('choose exactly one translation mode')
        mode = argument === '--dry-run' ? 'dry-run' : 'execute'
        index += 1
        continue
      }
      if (argument === '--budget-usd') {
        budgetUsd = z.coerce
          .number()
          .finite()
          .nonnegative()
          .parse(translationArguments[index + 1])
        index += 2
        continue
      }
      if (argument === '--force') {
        force = true
        index += 1
        continue
      }
      if (argument === '--confirm-retranslation') {
        retranslationConfirmation = z.literal('RETRANSLATE').parse(translationArguments[index + 1])
        index += 2
        continue
      }
      throw new SiteUsageError(`Unknown translate argument: ${String(argument)}`)
    }
    if (mode === undefined) throw new SiteUsageError('translate requires --dry-run or --execute')
    const request = translationOperationRequestSchema.parse({
      ...(articleSourcePath === undefined ? {} : { articleSourcePath }),
      ...(budgetUsd === undefined ? {} : { budgetUsd }),
      ...(mode === 'execute' ? { executionConfirmation: 'EXECUTE_PAID_TRANSLATION' as const } : {}),
      force,
      mode,
      ...(retranslationConfirmation === undefined ? {} : { retranslationConfirmation }),
      scope: scope.data,
    })
    return Object.freeze({ action: 'create', kind: 'translate', request })
  }

  if (
    arguments_.length === 5 &&
    arguments_[0] === 'storage' &&
    arguments_[1] === 'contract' &&
    arguments_[2] === 's3' &&
    arguments_[3] === '--confirm' &&
    arguments_[4] === 'S3-NON-PRODUCTION'
  ) {
    return Object.freeze({ kind: 'storage-contract-s3' })
  }

  if (arguments_[0] === 'storage') {
    throw new SiteUsageError(
      'External S3 contract requires: storage contract s3 --confirm S3-NON-PRODUCTION',
    )
  }

  throw new SiteUsageError('Invalid or ambiguous command arguments')
}

export function executePackageScript(script: 'site:check' | 'site:test') {
  const executable = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'
  const result = spawnSync(executable, ['run', script], { stdio: 'inherit' })

  if (result.error) {
    throw new Error(`Unable to run pnpm: ${result.error.message}`)
  }

  return result.status ?? 1
}
