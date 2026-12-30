import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

import {
  createInfrastructureOperation,
  type InfrastructureOperation,
  initializeControlState,
  type RecoveryBackupRecord,
} from '../../src/control-plane/control-state'
import * as dockerPlatform from '../../src/deployment/docker-platform'
import {
  createRetentionCleanupPlan,
  planBackupRetention,
  planDockerRetention,
  retentionPolicy,
} from '../../src/maintenance/retention'
import {
  enqueueScheduledRetentionPlan,
  retentionSchedulerActor,
  scheduledRetentionOccurrence,
} from '../../src/maintenance/retention-schedule'
import type { RecoveryConfiguration } from '../../src/recovery/configuration'
import {
  type GhcrPackageVersion,
  manifestComponentReferences,
  planGhcrRetention,
  retainedComponentReferences,
} from '../../tools/maintenance/ghcr-retention'

function backup(
  backupId: string,
  backupType: RecoveryBackupRecord['backupType'],
  completedAt: string,
): RecoveryBackupRecord {
  return {
    backupId,
    backupType,
    completedAt,
    createdAt: completedAt,
    manifestSha256: 'a'.repeat(64),
    measuredBytes: 1,
    measuredSeconds: 1,
    offsiteReplicaStatus: 'fresh',
    primaryReplicaStatus: 'fresh',
    repositoryGeneration: backupId,
    retiredAt: null,
    stanza: 'tungchiahui',
    valid: true,
    walArchiveMax: '000000010000000000000001',
  }
}

function ghcrVersion(id: number, sha: string, createdAt: string): GhcrPackageVersion {
  return {
    created_at: createdAt,
    id,
    metadata: { container: { tags: [sha] } },
    name: `sha256:${'a'.repeat(64)}`,
  }
}

describe('audited retention policy', () => {
  it('keeps one weekly operation across restarts, including a legacy plan with an exact timestamp', () => {
    const directory = mkdtempSync(join(tmpdir(), 'retention-scheduler-'))
    try {
      const path = join(directory, 'control.db')
      initializeControlState(path, 'production')
      const existing = createInfrastructureOperation(
        path,
        {
          operationType: 'recovery',
          reason: 'Scheduled weekly production retention dry-run for 2026-12-06 Asia/Hong_Kong',
          target: {
            action: 'retention-cleanup',
            environment: 'production',
            evaluatedAt: '2026-12-05T22:30:13.000Z',
            mode: 'plan',
          },
        },
        retentionSchedulerActor,
        'scheduled-retention-plan:production:2026-12-06',
        new Date('2026-12-05T22:30:13.000Z'),
      ).operation
      const retry = enqueueScheduledRetentionPlan(path, new Date('2026-12-07T16:05:00.000Z'))
      expect(retry.operation).toEqual(existing)
      expect(scheduledRetentionOccurrence(new Date('2026-12-12T22:29:59.000Z')).date).toBe(
        '2026-12-06',
      )
      const next = enqueueScheduledRetentionPlan(path, new Date('2026-12-12T22:30:00.000Z'))
      expect(next.occurrence).toEqual({
        date: '2026-12-13',
        evaluatedAt: '2026-12-12T22:30:00.000Z',
      })
      expect(
        enqueueScheduledRetentionPlan(path, new Date('2026-12-13T16:00:00Z')).operation.id,
      ).toBe(next.operation.id)
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('keeps 90 days and the newest four verified Full chains', () => {
    const records = [
      backup('20260101-000000F', 'full', '2026-01-01T00:00:00.000Z'),
      backup('20260201-000000F', 'full', '2026-02-01T00:00:00.000Z'),
      backup('20260301-000000F', 'full', '2026-03-01T00:00:00.000Z'),
      backup('20260401-000000F', 'full', '2026-04-01T00:00:00.000Z'),
      backup('20260501-000000F', 'full', '2026-05-01T00:00:00.000Z'),
      backup('20260501-000000F_20260502-000000D', 'diff', '2026-05-02T00:00:00.000Z'),
      backup('20260920-000000F', 'full', '2026-09-20T00:00:00.000Z'),
    ]
    const planned = planBackupRetention(records, [], new Date('2026-09-23T00:00:00.000Z'))
    expect(planned.protectedFullChains).toEqual([
      '20260920-000000F',
      '20260501-000000F',
      '20260401-000000F',
      '20260301-000000F',
    ])
    expect(planned.candidates.map((record) => record.backupId)).toEqual([
      '20260101-000000F',
      '20260201-000000F',
    ])
  })

  it('fails closed for backup deletion while another recovery operation is incomplete', () => {
    const operation = {
      id: '11111111-1111-4111-8111-111111111111',
      operationType: 'restore',
      status: 'running',
    } as InfrastructureOperation
    const planned = planBackupRetention(
      [
        backup('20260101-000000F', 'full', '2026-01-01T00:00:00.000Z'),
        backup('20260201-000000F', 'full', '2026-02-01T00:00:00.000Z'),
        backup('20260301-000000F', 'full', '2026-03-01T00:00:00.000Z'),
        backup('20260401-000000F', 'full', '2026-04-01T00:00:00.000Z'),
      ],
      [operation],
      new Date('2026-09-23T00:00:00.000Z'),
    )
    expect(planned.blockedReason).toContain('restore')
    expect(planned.candidates).toEqual([])
  })

  it('protects every container image and the newest five project releases on the host', () => {
    const repository = 'ghcr.io/tungchiahui/tungchiahui_web'
    const shas = Array.from({ length: 7 }, (_, index) => String(index + 1).repeat(40))
    const images = shas.map((sha, index) => ({
      Created: index + 1,
      Id: `sha256:${String(index + 1).repeat(64)}`,
      RepoTags: [`${repository}:${sha}`],
    }))
    const planned = planDockerRetention(
      images,
      [{ ImageID: images[0]?.Id }],
      [repository, `${repository}-postgres`, `${repository}-recovery`, `${repository}-service`],
      [],
    )
    expect(planned.protectedReleaseShas).toHaveLength(retentionPolicy.dockerReleaseCount)
    expect(planned.delete.map((image) => image.releaseShas[0])).toEqual([shas[1]])
  })

  it('recognizes digest pulls across mirrors and keeps rollback dependencies and unknown references', () => {
    const base = 'ghcr.io/tungchiahui/tungchiahui_web'
    const mirror = 'hkccr.ccs.tencentyun.com/tungchiahui/tungchiahui_web'
    const sha = (n: number) => n.toString(16).padStart(40, '0')
    const digest = (n: number) => `sha256:${n.toString(16).padStart(64, '0')}`
    const image = (n: number, repo: string) => ({
      Created: n,
      Id: digest(n + 100),
      Labels: { 'org.opencontainers.image.revision': sha(n) },
      RepoTags: n % 2 === 0 ? [`${repo}@${digest(n)}`] : null,
      RepoDigests: [`${repo}@${digest(n)}`],
    })
    const web = Array.from({ length: 9 }, (_, i) => {
      const item = image(i + 1, i % 2 === 0 ? base : mirror)
      return {
        ...item,
        Labels: {
          ...item.Labels,
          'cn.tungchiahui.release.service-digest': digest(50),
          'cn.tungchiahui.release.recovery-digest': digest(51),
          'cn.tungchiahui.release.recovery-sha': sha(52),
        },
      }
    })
    const images = [
      ...web,
      image(50, `${mirror}-service`),
      image(52, `${base}-recovery`),
      image(53, `${base}-postgres`),
      image(54, `${base}-pgbouncer`),
      image(55, `${mirror}-service`),
      image(56, `${base}-recovery`),
      { ...image(57, base), Labels: null },
      { ...image(58, base), RepoTags: ['other/app:latest'] },
      { ...image(59, base), RepoTags: [`${base}:${sha(60)}`] },
      { ...image(61, base), RepoDigests: [`${base}@invalid`] },
      image(62, 'other/app'),
    ]
    const repos = [
      base,
      mirror,
      `${base}-recovery`,
      `${mirror}-service`,
      `${base}-postgres`,
      `${base}-pgbouncer`,
    ]
    const plan = (rows: unknown) =>
      planDockerRetention(rows, [{ ImageID: digest(101) }], repos, [sha(2)])
    // Keep invalid references without counting their untrusted labels as newer releases.
    const valid = images.slice(0, 15)
    expect(plan(valid).delete.map((i) => i.imageId)).toEqual([103, 104, 155, 156].map(digest))
    expect(plan(valid.toReversed())).toEqual(plan(valid))
    expect(plan(images).delete.map((i) => i.imageId)).toEqual([103, 104].map(digest))
  })

  it('keeps components when the retained Web manifest is missing and skips unrecognized aliases', () => {
    const base = 'ghcr.io/tungchiahui/tungchiahui_web'
    const digest = `sha256:${'b'.repeat(64)}`
    const plan = planDockerRetention(
      [
        { Created: 1, Id: digest, RepoTags: [`${base}:${'a'.repeat(40)}`] },
        {
          Created: 2,
          Id: `sha256:${'c'.repeat(64)}`,
          RepoTags: [`${base}-service:${'d'.repeat(40)}`],
        },
      ],
      [],
      [base, `${base}-service`],
      [],
    )
    expect(plan.delete).toEqual([])
  })

  it('binds Docker-only scope into the plan and never lists eligible remote generations', async () => {
    const docker = vi
      .spyOn(dockerPlatform, 'requestDockerJson')
      .mockResolvedValue({ status: 200, body: [] })
    try {
      const input = {
        backups: ['01', '02', '03', '04', '05'].map((month) =>
          backup(`2026${month}01-000000F`, 'full', `2026-${month}-01T00:00:00.000Z`),
        ),
        deployment: { DEPLOYMENT_IMAGE_REPOSITORY: 'ghcr.io/tungchiahui/tungchiahui_web' },
        dockerSocketPath: '/test/docker.sock',
        evaluatedAt: new Date('2026-12-28T00:00:00Z'),
        operations: [],
        recovery: { replicaPolicy: 'dual' } as RecoveryConfiguration,
        runtimeReleaseShas: [],
      }
      expect(planBackupRetention(input.backups, [], input.evaluatedAt).candidates).toHaveLength(1)
      const scoped = await createRetentionCleanupPlan({ ...input, dockerOnly: true })
      expect(scoped.backup.delete).toEqual([])
      expect(scoped.docker.repositories).toContain(
        'hkccr.ccs.tencentyun.com/tungchiahui/tungchiahui_web',
      )
      expect(scoped.docker.repositories.some((r) => r.endsWith('-postgres'))).toBe(false)
      const ordinary = await createRetentionCleanupPlan({ ...input, backups: [] })
      expect(scoped.planSha256).not.toBe(ordinary.planSha256)
    } finally {
      docker.mockRestore()
    }
  })

  it('deletes GHCR versions only after 30 days and outside the newest 20 releases', () => {
    const old = Array.from({ length: 22 }, (_, index) =>
      ghcrVersion(
        index + 1,
        index.toString(16).padStart(40, '0'),
        new Date(Date.UTC(2026, 0, index + 1)).toISOString(),
      ),
    )
    const plan = planGhcrRetention({ tungchiahui_web: old }, new Date('2026-09-23T00:00:00.000Z'))
    expect(plan.protectedReleaseShas).toHaveLength(retentionPolicy.ghcrReleaseCount)
    expect(plan.delete.map((version) => version.versionId)).toEqual([1, 2])
  })

  it('protects old components referenced by a retained Web manifest', () => {
    const old = Array.from({ length: 22 }, (_, index) =>
      ghcrVersion(
        index + 1,
        index.toString(16).padStart(40, '0'),
        new Date(Date.UTC(2026, 0, index + 1)).toISOString(),
      ),
    )
    const reference = `tungchiahui_web-service@sha256:${'a'.repeat(64)}`
    const plan = planGhcrRetention(
      {
        tungchiahui_web: old,
        'tungchiahui_web-service': [ghcrVersion(99, 'b'.repeat(40), '2025-01-01T00:00:00.000Z')],
      },
      new Date('2026-09-23T00:00:00.000Z'),
      [reference],
    )
    expect(plan.delete.some((entry) => entry.packageName === 'tungchiahui_web-service')).toBe(false)
    expect(
      manifestComponentReferences({
        'cn.tungchiahui.release.service-digest': `sha256:${'a'.repeat(64)}`,
      }),
    ).toEqual([reference])
    expect(() =>
      manifestComponentReferences({ 'cn.tungchiahui.release.service-digest': 'invalid' }),
    ).toThrow()
  })

  it('keeps host-pinned PostgreSQL versions outside generic Web image cleanup', () => {
    const old = Array.from({ length: 25 }, (_, index) =>
      ghcrVersion(
        index + 1,
        index.toString(16).padStart(40, '0'),
        new Date(Date.UTC(2026, 0, index + 1)).toISOString(),
      ),
    )
    const plan = planGhcrRetention(
      { 'tungchiahui_web-postgres': old },
      new Date('2026-11-13T00:00:00.000Z'),
    )
    expect(plan.delete).toEqual([])
    expect(plan.policy.postgresMaintenanceOnly).toBe(true)
  })

  it('reads retained OCI indexes before allowing component cleanup', async () => {
    const digest = `sha256:${'b'.repeat(64)}`
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ token: 'synthetic-registry-token' }))
      .mockResolvedValueOnce(
        Response.json({
          manifests: [{ digest, platform: { os: 'linux', architecture: 'amd64' } }],
        }),
      )
      .mockResolvedValueOnce(Response.json({ config: { digest } }))
      .mockResolvedValueOnce(
        Response.json({ config: { Labels: { 'cn.tungchiahui.release.recovery-digest': digest } } }),
      )
    vi.stubGlobal('fetch', fetcher)
    try {
      expect(
        await retainedComponentReferences('synthetic-github-token', 'fixture', [
          ghcrVersion(1, 'a'.repeat(40), '2026-01-01T00:00:00.000Z'),
        ]),
      ).toEqual([`tungchiahui_web-recovery@${digest}`])
      fetcher.mockResolvedValueOnce(new Response('', { status: 503 }))
      await expect(
        retainedComponentReferences('synthetic-github-token', 'fixture', []),
      ).rejects.toThrow('authenticate')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
