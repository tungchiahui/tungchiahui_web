import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { parse } from 'yaml'
import { z } from 'zod'

const workflowSchema = z
  .object({
    concurrency: z.unknown().optional(),
    jobs: z.record(z.string(), z.unknown()),
    name: z.string().min(1),
    on: z.record(z.string(), z.unknown()),
    permissions: z.unknown().optional(),
  })
  .passthrough()

const workflowJobSchema = z
  .object({
    environment: z.union([z.string(), z.object({ name: z.string() }).passthrough()]).optional(),
    if: z.string().optional(),
    needs: z.union([z.string(), z.array(z.string())]).optional(),
    outputs: z.record(z.string(), z.string()).optional(),
    permissions: z.record(z.string(), z.string()).optional(),
    concurrency: z
      .object({ group: z.string(), 'cancel-in-progress': z.union([z.boolean(), z.string()]) })
      .optional(),
  })
  .passthrough()

const pinnedActionPattern = /uses:\s+[^\s@]+@([a-f0-9]{40})(?:\s|$)/g
const everyActionPattern = /uses:\s+[^\s@]+@([^\s#]+)/g
const workflowShaReference = 'ref: $' + '{{ github.workflow_sha }}'
const serviceDigestReference =
  'SITE_SERVICE_IMAGE_DIGEST=$' + '{{ needs.build-service.outputs.image_digest }}'
const recoveryDigestReference =
  'SITE_RECOVERY_IMAGE_DIGEST=$' + '{{ needs.build-recovery.outputs.image_digest }}'
const pgbouncerImageReference =
  'SITE_PGBOUNCER_IMAGE=ghcr.io/tungchiahui/tungchiahui_web-pgbouncer@$' +
  '{{ needs.build-pgbouncer.outputs.image_digest }}'
const releaseShaBuildArgument =
  'SITE_DEPLOYMENT_SHA=$' + '{{ needs.resolve-release.outputs.git_sha }}'

export type WorkflowPolicyIssue = Readonly<{ file: string; message: string }>

function workflow(root: string, file: string) {
  const source = readFileSync(join(root, '.github', 'workflows', file), 'utf8')
  return Object.freeze({ parsed: workflowSchema.parse(parse(source) as unknown), source })
}

function requireFragments(
  issues: WorkflowPolicyIssue[],
  file: string,
  source: string,
  fragments: readonly string[],
) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) issues.push({ file, message: `Missing policy: ${fragment}` })
  }
}

function rejectFragments(
  issues: WorkflowPolicyIssue[],
  file: string,
  source: string,
  fragments: readonly string[],
) {
  for (const fragment of fragments) {
    if (source.includes(fragment)) issues.push({ file, message: `Forbidden policy: ${fragment}` })
  }
}

function verifyPinnedActions(issues: WorkflowPolicyIssue[], file: string, source: string) {
  const references = [...source.matchAll(everyActionPattern)]
  const pinned = [...source.matchAll(pinnedActionPattern)]
  if (references.length !== pinned.length) {
    issues.push({ file, message: 'Every third-party action must use a full commit digest' })
  }
}

function normalizedNeeds(job: z.infer<typeof workflowJobSchema>) {
  return typeof job.needs === 'string' ? [job.needs] : (job.needs ?? [])
}

function requireReleaseJobStructure(
  issues: WorkflowPolicyIssue[],
  jobs: Readonly<Record<string, unknown>>,
) {
  const parsedJobs = new Map(
    Object.entries(jobs).map(
      ([name, value]) => [name, workflowJobSchema.safeParse(value)] as const,
    ),
  )
  const requireJob = (name: string) => {
    const parsed = parsedJobs.get(name)
    if (!parsed?.success) {
      issues.push({ file: 'release.yml', message: `Missing or invalid release job: ${name}` })
      return undefined
    }
    return parsed.data
  }

  const qualityGate = requireJob('quality-gate')
  const qualityJobs = [
    'quality-static',
    'quality-unit',
    'quality-infrastructure',
    'quality-integration',
    'quality-migration',
  ]
  for (const qualityJob of qualityJobs) requireJob(qualityJob)
  if (
    qualityGate &&
    (JSON.stringify(normalizedNeeds(qualityGate).toSorted()) !==
      JSON.stringify(['resolve-release', ...qualityJobs].toSorted()) ||
      qualityGate.if !== 'always()')
  ) {
    issues.push({
      file: 'release.yml',
      message: 'Quality gate must fail closed across every parallel quality job',
    })
  }
  for (const name of ['quality-infrastructure', 'quality-migration']) {
    if (requireJob(name)?.if !== "needs.resolve-release.outputs.quality_mode == 'full'")
      issues.push({ file: 'release.yml', message: `${name} must require the full impact gate` })
  }
  for (const name of ['quality-unit', 'quality-integration']) {
    if (requireJob(name)?.if !== "needs.resolve-release.outputs.quality_mode != 'docs'")
      issues.push({
        file: 'release.yml',
        message: `${name} must run for every application release`,
      })
  }
  const plan = requireJob('plan-components')
  if (
    plan?.permissions?.deployments !== 'read' ||
    plan.permissions.packages !== 'read' ||
    plan.permissions?.['id-token'] !== undefined ||
    JSON.stringify(normalizedNeeds(plan).toSorted()) !==
      JSON.stringify(['resolve-release', 'quality-gate'].toSorted())
  )
    issues.push({
      file: 'release.yml',
      message: 'Component planning must use read-only publication history',
    })

  const publishJobs = [
    'build-pgbouncer',
    'build-postgres',
    'build-recovery',
    'build-service',
    'build-web',
  ]
  for (const name of publishJobs) {
    const publish = requireJob(name)
    if (publish?.permissions?.packages !== 'write') {
      issues.push({ file: 'release.yml', message: `${name} must retain packages: write` })
    }
  }

  const webBuild = requireJob('build-web')
  const recoveryBuild = requireJob('build-recovery')
  if (
    recoveryBuild &&
    JSON.stringify(normalizedNeeds(recoveryBuild).toSorted()) !==
      JSON.stringify(
        ['resolve-release', 'quality-gate', 'build-pgbouncer', 'plan-components'].toSorted(),
      )
  )
    issues.push({
      file: 'release.yml',
      message: 'Recovery topology must bind the reviewed PgBouncer image digest',
    })
  if (
    webBuild &&
    JSON.stringify(normalizedNeeds(webBuild).toSorted()) !==
      JSON.stringify(['resolve-release', 'build-service', 'build-recovery'].toSorted())
  )
    issues.push({
      file: 'release.yml',
      message: 'Web release must bind both reviewed Service and Recovery image digests',
    })

  const build = requireJob('build')
  if (build) {
    const requiredOutputs = [
      'git_sha',
      'image_digest',
      'postgres_image_digest',
      'postgres_source_sha',
      'pgbouncer_image_digest',
      'pgbouncer_source_sha',
      'recovery_image_digest',
      'service_image_digest',
      'service_source_sha',
      'recovery_source_sha',
    ]
    if (
      JSON.stringify(Object.keys(build.outputs ?? {}).toSorted()) !==
      JSON.stringify(requiredOutputs.toSorted())
    ) {
      issues.push({
        file: 'release.yml',
        message: 'Build job must expose every immutable release image digest',
      })
    }
    if (
      JSON.stringify(normalizedNeeds(build).toSorted()) !==
      JSON.stringify(['resolve-release', ...publishJobs].toSorted())
    ) {
      issues.push({
        file: 'release.yml',
        message: 'Build manifest must require every immutable image publication',
      })
    }
  }

  const mirror = requireJob('mirror-tcr')
  if (
    mirror &&
    (JSON.stringify(normalizedNeeds(mirror)) !== JSON.stringify(['build']) ||
      mirror.permissions?.packages !== 'read')
  ) {
    issues.push({
      file: 'release.yml',
      message: 'TCR mirroring requires the complete immutable build with read-only package access',
    })
  }
  const publish = requireJob('publish')
  if (
    publish &&
    (JSON.stringify(normalizedNeeds(publish).toSorted()) !==
      JSON.stringify(['build', 'mirror-tcr']) ||
      publish.permissions?.deployments !== 'write' ||
      publish.permissions?.['id-token'] !== undefined ||
      publish.environment !== undefined)
  ) {
    issues.push({
      file: 'release.yml',
      message:
        'Publication must require the immutable build and TCR mirror with deployment-metadata permission',
    })
  }

  const result = requireJob('release-result')
  if (
    result &&
    (JSON.stringify(normalizedNeeds(result).toSorted()) !==
      JSON.stringify(['resolve-release', 'quality-gate', 'build', 'publish'].toSorted()) ||
      result.if !== 'always()')
  ) {
    issues.push({
      file: 'release.yml',
      message: 'Release result job must fail closed across quality and publication outcomes',
    })
  }
}

export function analyzeWorkflowPolicies(root: string): readonly WorkflowPolicyIssue[] {
  const issues: WorkflowPolicyIssue[] = []
  const release = workflow(root, 'release.yml')
  const content = workflow(root, 'content-sync.yml')
  const translation = workflow(root, 'translation.yml')
  const maintenance = workflow(root, 'maintenance.yml')
  const verification = workflow(root, 'host-release-diagnostics-verification.yml')
  verifyPinnedActions(issues, 'host-release-diagnostics-verification.yml', verification.source)
  requireFragments(issues, 'host-release-diagnostics-verification.yml', verification.source, [
    "cron: '0 20 * * *'",
    'contents: read',
    'pnpm run test:infra && pnpm run test:recovery',
    'pnpm run test:migration',
  ])
  rejectFragments(issues, 'host-release-diagnostics-verification.yml', verification.source, [
    'id-token: write',
    'packages: write',
    './site deploy',
    'secrets.',
  ])

  const maintenanceTriggers = Object.keys(maintenance.parsed.on).toSorted()
  if (JSON.stringify(maintenanceTriggers) !== JSON.stringify(['schedule', 'workflow_dispatch'])) {
    issues.push({ file: 'maintenance.yml', message: 'Retention Maintenance triggers changed' })
  }
  verifyPinnedActions(issues, 'maintenance.yml', maintenance.source)
  requireFragments(issues, 'maintenance.yml', maintenance.source, [
    "cron: '30 23 * * 6'",
    'packages: write',
    'group: production-retention-maintenance',
    'cancel-in-progress: false',
    "github.event.inputs.execute != 'true'",
    "github.event.inputs.execute == 'true'",
    'tools/maintenance/ghcr-retention.ts --execute --confirm GHCR-RETENTION-CLEANUP',
  ])
  rejectFragments(issues, 'maintenance.yml', maintenance.source, [
    'id-token: write',
    'secrets.',
    '/var/run/docker.sock',
    './site deploy',
  ])

  const releaseTriggers = Object.keys(release.parsed.on).toSorted()
  if (JSON.stringify(releaseTriggers) !== JSON.stringify(['push', 'workflow_dispatch'])) {
    issues.push({ file: 'release.yml', message: 'Main Release triggers changed' })
  }
  requireReleaseJobStructure(issues, release.parsed.jobs)
  requireFragments(issues, 'release.yml', release.source, [
    'branches: [main]',
    'git merge-base --is-ancestor "$release_sha" origin/main',
    'pnpm run check:biome',
    'pnpm run check:source',
    'pnpm run check:workflows',
    'pnpm run check:drizzle',
    'pnpm run typecheck',
    'pnpm run test:unit',
    'pnpm run test:infra && pnpm run test:recovery',
    'pnpm run test:integration',
    'pnpm run test:migration',
    'pnpm run renovate:validate',
    'pnpm run build',
    'packages: write',
    'ghcr.io/tungchiahui/tungchiahui_web',
    'registry: hkccr.ccs.tencentyun.com',
    'run: node tools/ci/mirror-release-image.ts',
    'docker/setup-buildx-action@',
    'docker/build-push-action@',
    'cache-from: type=gha,scope=production-web',
    'cache-to: type=gha,mode=max,scope=production-web',
    workflowShaReference,
    serviceDigestReference,
    recoveryDigestReference,
    pgbouncerImageReference,
    'run: node tools/ci/resolve-pgbouncer-image.ts',
    'build-args: SITE_DEPLOYMENT_SHA=$' + '{{ steps.resolve.outputs.source_sha }}',
    'SITE_PGBOUNCER_SHA=$' + '{{ needs.build-pgbouncer.outputs.source_sha }}',
    '### Immutable release manifest',
    'run: node tools/ci/quality-gate.ts',
    'run: node tools/ci/release-result.ts',
    'run: pnpm exec tsx tools/ci/release-impact.ts',
    'pnpm exec tsx tools/ci/publish-release.ts',
    'deployments: write',
    'SITE_SERVICE_SOURCE_SHA=$' + '{{ needs.build-service.outputs.source_sha }}',
    'SITE_RECOVERY_SOURCE_SHA=$' + '{{ needs.build-recovery.outputs.source_sha }}',
    'pnpm exec tsx tools/ci/plan-components.ts',
  ])
  if (release.source.split(releaseShaBuildArgument).length - 1 !== 1) {
    issues.push({
      file: 'release.yml',
      message: 'The Web manifest must bind the exact release SHA',
    })
  }
  rejectFragments(issues, 'release.yml', release.source, [
    'pull_request:',
    'merge_group:',
    'workflow_run:',
    'DATABASE_URL',
    'AI_API',
    'SITE_OPERATOR_PRIVATE_KEY',
    '/var/run/docker.sock',
    'id-token: write',
    'SITE_CONTROL_API_URL',
    './site deploy',
    '--wait',
  ])
  const { 'mirror-tcr': mirrorJob, ...otherReleaseJobs } = release.parsed.jobs
  rejectFragments(
    issues,
    'release.yml',
    JSON.stringify({ ...release.parsed, jobs: otherReleaseJobs }),
    ['secrets.'],
  )
  const mirrorSecretReferences = [
    '$' + '{{ secrets.TCR_USERNAME }}',
    '$' + '{{ secrets.TCR_PASSWORD }}',
  ]
  const mirrorSource = JSON.stringify(mirrorJob) ?? ''
  requireFragments(issues, 'release.yml', mirrorSource, mirrorSecretReferences)
  rejectFragments(
    issues,
    'release.yml',
    mirrorSecretReferences.reduce(
      (source, reference) => source.replace(reference, ''),
      mirrorSource,
    ),
    ['secrets.'],
  )

  const status = workflow(root, 'production-status.yml')
  verifyPinnedActions(issues, 'production-status.yml', status.source)
  requireFragments(issues, 'production-status.yml', status.source, [
    "cron: '*/15 * * * *'",
    'deployments: write',
    'workflows: [Main Release]',
    'branches: [main]',
    workflowShaReference,
    'tools/ci/observe-production.ts',
  ])
  rejectFragments(issues, 'production-status.yml', status.source, [
    'id-token: write',
    'packages: write',
    'secrets.',
    './site deploy',
    'DATABASE_URL',
  ])

  if (JSON.stringify(Object.keys(content.parsed.on)) !== JSON.stringify(['workflow_call'])) {
    issues.push({
      file: 'content-sync.yml',
      message: 'Content sync must only be a reusable content-repository workflow',
    })
  }
  requireFragments(issues, 'content-sync.yml', content.source, [
    'id-token: write',
    'environment: production',
    './site content sync',
  ])
  rejectFragments(issues, 'content-sync.yml', content.source, [
    'docker build',
    'docker push',
    './site deploy',
    './site translate',
    'packages: write',
    'DATABASE_URL',
    'secrets.',
  ])

  if (
    JSON.stringify(Object.keys(translation.parsed.on)) !== JSON.stringify(['workflow_dispatch'])
  ) {
    issues.push({
      file: 'translation.yml',
      message: 'Translation memory validation must remain manual only',
    })
  }
  requireFragments(issues, 'translation.yml', translation.source, [
    './site translate validate --content-root',
    'tungchiahui/tungchiahui_content',
  ])
  rejectFragments(issues, 'translation.yml', translation.source, [
    'id-token: write',
    '--execute',
    'DEEPSEEK_API_KEY',
    'DATABASE_URL',
    'AI_API',
    '/var/run/docker.sock',
    'secrets.',
  ])

  for (const [file, source] of [
    ['release.yml', release.source],
    ['content-sync.yml', content.source],
    ['translation.yml', translation.source],
  ] as const) {
    verifyPinnedActions(issues, file, source)
  }
  return issues
}
