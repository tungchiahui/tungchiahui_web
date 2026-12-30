import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import type { ActorIdentity } from '../../src/control-plane/contracts'
import {
  assertAuditAppendOnly,
  ControlStateConflictError,
  ControlStateLeaseError,
  checkpointControlState,
  checkpointDailyProtectionOperation,
  claimNextInfrastructureOperation,
  consumeControlNonce,
  createInfrastructureOperation,
  finishInfrastructureOperation,
  getInfrastructureOperation,
  heartbeatInfrastructureOperation,
  initializeControlState,
  listControlAuditEvents,
  listRecoveryBackups,
  readControlState,
  reconcileInfrastructureOperations,
  recordInfrastructureOperationDiagnostic,
  recordRecoveryBackup,
  retireRecoveryBackup,
  startInfrastructureOperation,
  yieldDailyProtectionOperation,
} from '../../src/control-plane/control-state'
import { deploymentAttemptIdentity } from '../../tools/deployment/control-client'

const temporaryDirectories: string[] = []
const actor: ActorIdentity = {
  capabilities: ['infrastructure-operation:create', 'infrastructure-operation:read'],
  id: 'operator:test',
  kind: 'operator',
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true })
  }
})

function statePath() {
  const directory = mkdtempSync(join(tmpdir(), 'control-state-unit-'))
  temporaryDirectories.push(directory)
  return join(directory, 'control.db')
}

function restoreRequest(backupId = 'backup-001') {
  return {
    operationType: 'restore' as const,
    reason: 'Phase 4 recovery-state test',
    target: { backupId, environment: 'test' as const },
  }
}

describe('control-state SQLite engine', () => {
  it('preserves failed deployment history while a new workflow attempt can be claimed', () => {
    const path = statePath()
    initializeControlState(path, 'test')
    const request = {
      operationType: 'deploy' as const,
      reason: 'Retry the same immutable release',
      target: { gitSha: 'a'.repeat(40), imageDigest: `sha256:${'b'.repeat(64)}` },
    }
    const environment = { GITHUB_ACTIONS: 'true', GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '1' }
    const key = deploymentAttemptIdentity(environment)
    const original = createInfrastructureOperation(path, request, actor, key).operation
    const claimed = claimNextInfrastructureOperation(path, 'test-agent', 30)
    if (!claimed) throw new Error('Expected deployment claim')
    finishInfrastructureOperation(
      path,
      original.id,
      {
        fencingToken: claimed.fencingToken,
        leaseOwner: 'test-agent',
      },
      { status: 'failed', phase: 'deployment-failed', errorSummary: 'socket permission denied' },
    )
    expect(createInfrastructureOperation(path, request, actor, key)).toMatchObject({
      created: false,
      operation: { id: original.id, status: 'failed' },
    })
    const retry = createInfrastructureOperation(
      path,
      request,
      actor,
      deploymentAttemptIdentity({ ...environment, GITHUB_RUN_ATTEMPT: '2' }),
    )
    expect(retry.created).toBe(true)
    expect(retry.operation.id).not.toBe(original.id)
    expect(claimNextInfrastructureOperation(path, 'test-agent', 30)?.id).toBe(retry.operation.id)
    expect(getInfrastructureOperation(path, original.id)).toMatchObject({
      status: 'failed',
      errorSummary: 'socket permission denied',
    })
  })

  it('uses a versioned WAL/FULL/checkpoint baseline and migrates a Phase 2 database', () => {
    const path = statePath()
    const legacy = new DatabaseSync(path)
    legacy.exec(`
      CREATE TABLE control_schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL) STRICT;
      CREATE TABLE local_control_metadata (
        singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
        environment TEXT NOT NULL CHECK (environment IN ('local', 'test')),
        initialized_at TEXT NOT NULL
      ) STRICT;
      INSERT INTO control_schema_migrations VALUES (1, '2026-08-23T00:00:00.000Z');
      INSERT INTO local_control_metadata VALUES (1, 'test', '2026-08-23T00:00:00.000Z');
    `)
    legacy.close()

    expect(initializeControlState(path, 'test')).toEqual({
      checkpointPolicy: 'wal_autocheckpoint=1000',
      environment: 'test',
      incompleteOperations: 0,
      initializedAt: '2026-08-23T00:00:00.000Z',
      journalMode: 'wal',
      schemaVersion: 8,
      synchronous: 2,
    })
    checkpointControlState(path)
    expect(readControlState(path).schemaVersion).toBe(8)
  })

  it('refuses to reuse state from another environment', () => {
    const path = statePath()
    initializeControlState(path, 'local')
    expect(() => initializeControlState(path, 'test')).toThrow(
      'Control-state environment does not match',
    )
  })

  it('initializes the dedicated production recovery-state environment', () => {
    const path = statePath()
    const summary = initializeControlState(path, 'production')

    expect(summary.environment).toBe('production')
    expect(summary.schemaVersion).toBe(8)
  })

  it('invalidates pre-dual-replica backup records during the Version 7 migration', () => {
    const path = statePath()
    initializeControlState(path, 'test')
    const legacy = new DatabaseSync(path)
    legacy.exec(`
      DELETE FROM control_schema_migrations WHERE version = 7;
      INSERT INTO recovery_backup_records (
        backup_id, backup_type, stanza, repository_generation, manifest_sha256,
        wal_archive_max, primary_replica_status, r2_replica_status,
        offsite_replica_status, valid, measured_seconds, measured_bytes,
        created_at, completed_at
      ) VALUES (
        'legacy-r2-only', 'full', 'tungchiahui', 'generation-1',
        '${'a'.repeat(64)}', '000000010000000000000001', 'fresh', 'fresh',
        'fresh', 1, 1, 1024,
        '2026-09-07T00:00:00.000Z', '2026-09-07T00:00:01.000Z'
      );
    `)
    legacy.close()

    initializeControlState(path, 'test')

    expect(listRecoveryBackups(path)).toMatchObject([
      {
        backupId: 'legacy-r2-only',
        offsiteReplicaStatus: 'fresh',
        primaryReplicaStatus: 'pending',
        valid: false,
      },
    ])
  })

  it('does not relabel an existing pre-Version-3 state database as production', () => {
    const path = statePath()
    const legacy = new DatabaseSync(path)
    legacy.exec(`
      CREATE TABLE control_schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL) STRICT;
      CREATE TABLE local_control_metadata (
        singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
        environment TEXT NOT NULL CHECK (environment IN ('local', 'test')),
        initialized_at TEXT NOT NULL
      ) STRICT;
      INSERT INTO control_schema_migrations VALUES (1, '2026-08-23T00:00:00.000Z');
      INSERT INTO local_control_metadata VALUES (1, 'test', '2026-08-23T00:00:00.000Z');
    `)
    legacy.close()

    expect(() => initializeControlState(path, 'production')).toThrow(
      'Control-state environment does not match',
    )
    expect(readControlState(path).environment).toBe('test')
  })

  it('enforces replay nonces and infrastructure idempotency semantics', () => {
    const path = statePath()
    initializeControlState(path, 'test')
    const nonce = {
      actorId: actor.id,
      bodyHash: 'a'.repeat(64),
      expiresAt: '2026-08-24T12:05:00.000Z',
      nonce: 'nonce-000000000001',
    }
    expect(consumeControlNonce(path, nonce, new Date('2026-08-24T12:00:00.000Z'))).toBe(true)
    expect(consumeControlNonce(path, nonce, new Date('2026-08-24T12:00:01.000Z'))).toBe(false)

    const first = createInfrastructureOperation(
      path,
      restoreRequest(),
      actor,
      'restore:test:001',
      new Date('2026-08-24T12:00:00.000Z'),
    )
    const duplicate = createInfrastructureOperation(
      path,
      restoreRequest(),
      actor,
      'restore:test:001',
      new Date('2026-08-24T12:00:01.000Z'),
    )
    expect(first.created).toBe(true)
    expect(duplicate).toEqual({ created: false, operation: first.operation })
    expect(() =>
      createInfrastructureOperation(path, restoreRequest('other'), actor, 'restore:test:001'),
    ).toThrow(ControlStateConflictError)
  })

  it('persists cleanup plans and retires deleted recovery generations under the active lease', () => {
    const path = statePath()
    initializeControlState(path, 'test')
    recordRecoveryBackup(path, {
      backupId: '20260101-000000F',
      backupType: 'full',
      completedAt: '2026-01-01T00:00:01.000Z',
      createdAt: '2026-01-01T00:00:00.000Z',
      manifestSha256: 'a'.repeat(64),
      measuredBytes: 1,
      measuredSeconds: 1,
      offsiteReplicaStatus: 'fresh',
      primaryReplicaStatus: 'fresh',
      repositoryGeneration: '20260101-000000F',
      stanza: 'tungchiahui',
      valid: true,
      walArchiveMax: '000000010000000000000001',
    })
    const created = createInfrastructureOperation(
      path,
      {
        operationType: 'recovery',
        reason: 'test retention cleanup',
        target: {
          action: 'retention-cleanup',
          confirmation: 'RETENTION-CLEANUP-PRODUCTION',
          environment: 'production',
          evaluatedAt: '2026-09-23T00:00:00.000Z',
          mode: 'execute',
          planSha256: 'b'.repeat(64),
        },
      },
      actor,
      'retention:test:001',
    ).operation
    const claimed = claimNextInfrastructureOperation(path, 'deploy-agent:recovery', 30)
    if (!claimed) throw new Error('Expected retention cleanup claim')
    const lease = { fencingToken: claimed.fencingToken, leaseOwner: 'deploy-agent:recovery' }
    startInfrastructureOperation(path, created.id, lease)
    const retired = retireRecoveryBackup(
      path,
      '20260101-000000F',
      created.id,
      lease,
      'b'.repeat(64),
    )
    expect(retired.retiredAt).not.toBeNull()
    expect(retired.valid).toBe(false)
    expect(listRecoveryBackups(path)).toEqual([])
    expect(() => recordRecoveryBackup(path, { ...retired, retiredAt: null })).toThrow(
      'Retired recovery backup records cannot be rewritten',
    )
    finishInfrastructureOperation(path, created.id, lease, {
      phase: 'recovery-verified',
      result: { planSha256: 'b'.repeat(64) },
      status: 'completed',
    })
    expect(getInfrastructureOperation(path, created.id)?.result).toEqual({
      planSha256: 'b'.repeat(64),
    })
  })

  it('serializes competing claims, fences expired leases and reconciles after restart', async () => {
    const path = statePath()
    initializeControlState(path, 'test')
    const created = createInfrastructureOperation(
      path,
      restoreRequest(),
      actor,
      'restore:test:claim',
      new Date('2026-08-24T12:00:00.000Z'),
    ).operation

    const claims = await Promise.all([
      Promise.resolve().then(() =>
        claimNextInfrastructureOperation(
          path,
          'deploy-agent:one',
          30,
          new Date('2026-08-24T12:00:01.000Z'),
        ),
      ),
      Promise.resolve().then(() =>
        claimNextInfrastructureOperation(
          path,
          'deploy-agent:two',
          30,
          new Date('2026-08-24T12:00:01.000Z'),
        ),
      ),
    ])
    expect(claims.filter(Boolean)).toHaveLength(1)
    expect(getInfrastructureOperation(path, created.id)).toMatchObject({
      fencingToken: 1,
      status: 'claimed',
    })

    initializeControlState(path, 'test')
    expect(reconcileInfrastructureOperations(path, new Date('2026-08-24T12:01:00.000Z'))).toBe(1)
    const reclaimed = claimNextInfrastructureOperation(
      path,
      'deploy-agent:two',
      30,
      new Date('2026-08-24T12:01:01.000Z'),
    )
    expect(reclaimed).toMatchObject({ fencingToken: 2, status: 'claimed' })

    if (!reclaimed) throw new Error('Expected reclaimed infrastructure operation')
    expect(() =>
      startInfrastructureOperation(
        path,
        reclaimed.id,
        { fencingToken: 1, leaseOwner: 'deploy-agent:one' },
        new Date('2026-08-24T12:01:02.000Z'),
      ),
    ).toThrow(ControlStateLeaseError)
    const running = startInfrastructureOperation(
      path,
      reclaimed.id,
      { fencingToken: reclaimed.fencingToken, leaseOwner: 'deploy-agent:two' },
      new Date('2026-08-24T12:01:02.000Z'),
    )
    expect(running).toMatchObject({ phase: 'executing', status: 'running' })
    const renewed = heartbeatInfrastructureOperation(
      path,
      running.id,
      { fencingToken: running.fencingToken, leaseOwner: 'deploy-agent:two' },
      60,
      new Date('2026-08-24T12:01:03.000Z'),
    )
    expect(renewed.leaseExpiresAt).toBe('2026-08-24T12:02:03.000Z')
    expect(
      reconcileInfrastructureOperations(
        path,
        new Date('2026-08-24T12:02:04.000Z'),
        'daily-protection',
      ),
    ).toBe(0)
    expect(reconcileInfrastructureOperations(path, new Date('2026-08-24T12:02:04.000Z'))).toBe(1)
    expect(getInfrastructureOperation(path, running.id)).toMatchObject({
      phase: 'reconcile-required',
      status: 'needs-attention',
    })
  })

  it('finishes an actively fenced operation and rejects further lease use', () => {
    const path = statePath()
    initializeControlState(path, 'test')
    createInfrastructureOperation(path, restoreRequest(), actor, 'restore:test:finish')
    const claimed = claimNextInfrastructureOperation(
      path,
      'deploy-agent:test',
      30,
      new Date('2026-08-24T12:00:00.000Z'),
    )
    if (!claimed) throw new Error('Expected claimed infrastructure operation')
    const lease = {
      fencingToken: claimed.fencingToken,
      leaseOwner: 'deploy-agent:test',
    }
    startInfrastructureOperation(path, claimed.id, lease, new Date('2026-08-24T12:00:01.000Z'))
    const completed = finishInfrastructureOperation(
      path,
      claimed.id,
      lease,
      { phase: 'verified', status: 'completed' },
      new Date('2026-08-24T12:00:02.000Z'),
    )
    expect(completed).toMatchObject({
      finishedAt: '2026-08-24T12:00:02.000Z',
      leaseExpiresAt: null,
      leaseOwner: null,
      phase: 'verified',
      status: 'completed',
    })
    expect(() =>
      heartbeatInfrastructureOperation(
        path,
        claimed.id,
        lease,
        30,
        new Date('2026-08-24T12:00:03.000Z'),
      ),
    ).toThrow(ControlStateLeaseError)
  })

  it('stores a fenced release-job diagnostic without modifying the running deployment', () => {
    const path = statePath()
    initializeControlState(path, 'test')
    const operation = createInfrastructureOperation(
      path,
      {
        operationType: 'deploy',
        reason: 'Synthetic failed deployment',
        target: { gitSha: 'a'.repeat(40), imageDigest: ['sha256:', 'b'.repeat(64)].join('') },
      },
      actor,
      'deployment:diagnostic-test',
    ).operation
    const claim = claimNextInfrastructureOperation(path, 'deploy-agent:fixture', 3600)
    if (!claim) throw new Error('Expected deployment claim')
    const lease = { leaseOwner: 'deploy-agent:fixture', fencingToken: claim.fencingToken }
    startInfrastructureOperation(path, operation.id, lease)
    const before = getInfrastructureOperation(path, operation.id)
    recordInfrastructureOperationDiagnostic(path, operation.id, lease, {
      error_type: 'Error',
      message: 'Migration requires a health-compatible release: 0014',
    })
    expect(getInfrastructureOperation(path, operation.id)).toEqual(before)
    expect(
      listControlAuditEvents(path, operation.id).filter(
        (event) => event.eventType === 'release_job_diagnostic',
      ),
    ).toMatchObject([
      {
        operationId: operation.id,
        outcome: 'failed',
        details: {
          error_type: 'Error',
          message: 'Migration requires a health-compatible release: 0014',
          phase: 'executing',
        },
      },
    ])
    expect(() =>
      recordInfrastructureOperationDiagnostic(
        path,
        operation.id,
        { ...lease, fencingToken: lease.fencingToken + 1 },
        { error_type: 'Error', message: 'not allowed' },
      ),
    ).toThrow(ControlStateLeaseError)
    finishInfrastructureOperation(path, operation.id, lease, {
      phase: 'host-release-reverted',
      status: 'failed',
    })
    expect(
      listControlAuditEvents(path, operation.id).filter(
        (event) => event.eventType === 'release_job_diagnostic',
      ),
    ).toHaveLength(1)
  })

  it('keeps audit events append-only across retry and restart', () => {
    const path = statePath()
    initializeControlState(path, 'test')
    const operation = createInfrastructureOperation(
      path,
      restoreRequest(),
      actor,
      'restore:test:audit',
    ).operation
    claimNextInfrastructureOperation(path, 'deploy-agent:test', 1)
    reconcileInfrastructureOperations(path, new Date(Date.now() + 2_000))
    const events = listControlAuditEvents(path, operation.id)
    expect(events.map((event) => event.eventType)).toEqual([
      'infrastructure_operation_created',
      'infrastructure_operation_claimed',
      'infrastructure_operation_lease_expired',
    ])
    expect(() => assertAuditAppendOnly(path)).toThrow('append-only')
    initializeControlState(path, 'test')
    expect(listControlAuditEvents(path, operation.id)).toEqual(events)
  })

  it('reconciles only expired daily leases after a worker restarted early', () => {
    const path = statePath()
    initializeControlState(path, 'production')
    const now = new Date()
    const job = createInfrastructureOperation(
      path,
      {
        operationType: 'recovery',
        reason: 'interrupted daily protection',
        target: {
          action: 'daily-protection',
          databaseBackupType: 'diff',
          date: '2026-12-27',
          environment: 'production',
        },
      },
      actor,
      'daily-protection:interrupted',
      now,
    ).operation
    const claimed = claimNextInfrastructureOperation(path, 'deploy-agent:recovery', 30, now)
    if (!claimed) throw new Error('Missing claim')
    const lease = { leaseOwner: 'deploy-agent:recovery', fencingToken: claimed.fencingToken }
    startInfrastructureOperation(path, job.id, lease, now)
    expect(reconcileInfrastructureOperations(path, now, 'daily-protection')).toBe(0)
    const later = new Date(now.getTime() + 31000)
    expect(reconcileInfrastructureOperations(path, later, 'daily-protection')).toBe(1)
    expect(reconcileInfrastructureOperations(path, later, 'daily-protection')).toBe(0)
    expect(getInfrastructureOperation(path, job.id)?.status).toBe('needs-attention')
    expect(() => heartbeatInfrastructureOperation(path, job.id, lease, 30, later)).toThrow(
      ControlStateLeaseError,
    )
  })

  it('yields running daily protection without discarding completed checkpoints', () => {
    const path = statePath()
    initializeControlState(path, 'production')
    const operation = createInfrastructureOperation(
      path,
      {
        operationType: 'recovery',
        reason: 'Daily protection yield test',
        target: {
          action: 'daily-protection',
          databaseBackupType: 'diff',
          date: '2026-12-10',
          environment: 'production',
        },
      },
      actor,
      'daily-protection:yield',
    ).operation
    const claimed = claimNextInfrastructureOperation(
      path,
      'deploy-agent:recovery',
      3600,
      new Date(),
      ['recovery', 'restore'],
    )
    if (!claimed) throw new Error('Missing daily protection operation')
    const lease = { fencingToken: claimed.fencingToken, leaseOwner: 'deploy-agent:recovery' }
    startInfrastructureOperation(path, claimed.id, lease)
    checkpointDailyProtectionOperation(path, claimed.id, lease, 'control-state-verified', {
      controlState: {
        status: 'completed',
        objectKey: 'backups/control-state/test.age',
        sha256: 'a'.repeat(64),
      },
    })

    const yielded = yieldDailyProtectionOperation(path, claimed.id, lease)

    expect(yielded).toMatchObject({
      phase: 'resume-queued',
      leaseExpiresAt: null,
      leaseOwner: null,
      status: 'queued',
    })
    expect(yielded.result).toEqual({
      controlState: {
        status: 'completed',
        objectKey: 'backups/control-state/test.age',
        sha256: 'a'.repeat(64),
      },
    })
    expect(listControlAuditEvents(path, operation.id).map((event) => event.eventType)).toContain(
      'daily_protection_yielded',
    )
  })
})
