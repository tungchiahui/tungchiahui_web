import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'

import { z } from 'zod'
import { tcrReleaseRepository } from '../../src/deployment/image-repositories'

import { controlRequest, isTransientControlRequestFailure, publicRequest } from '../control/client'

const digestSchema = z.string().regex(/^sha256:[a-f0-9]{64}$/)
const gitShaSchema = z.string().regex(/^[a-f0-9]{40}$/)
const imageRepositorySchema = z.string().regex(/^[a-z0-9.-]+(?::[0-9]{2,5})?\/[a-z0-9._/-]+$/)
const operationEnvelopeSchema = z.object({
  mode: z.enum(['production', 'local', 'test']).optional(),
  operation: z
    .object({ errorSummary: z.string().nullable().optional(), id: z.uuid(), status: z.string() })
    .passthrough(),
})

const activeReleaseStatusSchema = z.object({
  mode: z.enum(['production', 'local', 'test']),
  controlState: z.object({ incompleteOperations: z.number().int().nonnegative() }),
  deployment: z.object({
    activeSlot: z.enum(['blue', 'green', 'none']),
    currentSha: gitShaSchema.nullable(),
    currentDigest: digestSchema.nullable(),
    previousSlot: z.enum(['blue', 'green', 'none']),
    lastSha: gitShaSchema.nullable(),
    lastDigest: digestSchema.nullable(),
    pendingSlot: z.enum(['blue', 'green', 'none']),
  }),
  hostExecutor: z.object({
    installed: z.boolean(),
    healthy: z.boolean(),
    currentSha: gitShaSchema.nullable(),
    pendingSha: gitShaSchema.nullable(),
  }),
})

function isConvergedActiveRelease(input: unknown, sha: string, digest: string) {
  const status = activeReleaseStatusSchema.parse(input)
  return (
    status.mode === 'production' &&
    status.controlState.incompleteOperations === 0 &&
    status.deployment.activeSlot !== 'none' &&
    status.deployment.currentSha === sha &&
    status.deployment.currentDigest === digest &&
    status.deployment.previousSlot !== 'none' &&
    status.deployment.previousSlot !== status.deployment.activeSlot &&
    status.deployment.lastSha !== null &&
    status.deployment.lastDigest !== null &&
    status.deployment.pendingSlot === 'none' &&
    status.hostExecutor.installed &&
    status.hostExecutor.healthy &&
    status.hostExecutor.currentSha === sha &&
    status.hostExecutor.pendingSha === null
  )
}

async function confirmCompletedDeployment(sha: string, digest: string) {
  const status = await controlRequest('/api/ops/status', { purpose: 'deployment-confirm-status' })
  const active = activeReleaseStatusSchema.parse(status)
  if (
    active.mode !== 'production' ||
    active.deployment.currentSha !== sha ||
    active.deployment.currentDigest !== digest
  )
    return null
  if (!isConvergedActiveRelease(status, sha, digest))
    throw new Error('Active release is still converging; no duplicate deployment was created')
  const receipt = z.object({ operation: operationEnvelopeSchema.shape.operation.nullable() }).parse(
    await controlRequest(`/api/ops/deployment-receipts/${sha}/${digest.slice(7)}`, {
      purpose: 'deployment-confirm-receipt',
    }),
  )
  if (receipt.operation?.status !== 'completed') {
    throw new Error('Active release has no completed deployment receipt')
  }
  validateCompleteRelease(receipt.operation, sha, digest)
  const responses = await Promise.all(
    ['/api/version', '/api/health', '/api/ready'].map(publicRequest),
  )
  z.object({ gitSha: z.literal(sha) }).parse(responses[0])
  z.object({ status: z.literal('ok') }).parse(responses[1])
  z.object({
    status: z.literal('ready'),
    dependencies: z.object({ postgresql: z.literal('ready') }),
  }).parse(responses[2])
  if (
    !isConvergedActiveRelease(
      await controlRequest('/api/ops/status', { purpose: 'deployment-confirm-final-status' }),
      sha,
      digest,
    )
  )
    throw new Error('Active release changed during deployment confirmation')
  return { mode: 'production' as const, operation: receipt.operation }
}

type DigestCommandRunner = (executable: string, arguments_: readonly string[]) => string

const defaultImageRepository = tcrReleaseRepository

function commandOutput(executable: string, arguments_: readonly string[]) {
  return execFileSync(executable, [...arguments_], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

function descriptorDigest(input: unknown): string | undefined {
  if (input === null || typeof input !== 'object') return undefined
  const record = input as Record<string, unknown>
  const descriptor = record.Descriptor
  if (descriptor !== null && typeof descriptor === 'object') {
    const digest = (descriptor as Record<string, unknown>).digest
    if (typeof digest === 'string' && digestSchema.safeParse(digest).success) return digest
  }
  const digest = record.digest
  if (typeof digest === 'string' && digestSchema.safeParse(digest).success) return digest
  return undefined
}

function digestFromOutput(output: string) {
  try {
    const parsed = JSON.parse(output) as unknown
    const digest = Array.isArray(parsed)
      ? parsed.map(descriptorDigest).find((candidate) => candidate !== undefined)
      : descriptorDigest(parsed)
    if (digest !== undefined) return digest
  } catch {
    // Text output from docker buildx imagetools inspect is handled below.
  }
  const match = /(?:^|[\n\r\s"'])(?:Digest|digest)["']?\s*[:=]\s*"?(sha256:[a-f0-9]{64})"?/u.exec(
    output,
  )
  return match?.[1]
}

export function deploymentImageRepositoryFromEnvironment(environment: NodeJS.ProcessEnv) {
  return imageRepositorySchema.parse(
    environment.SITE_DEPLOYMENT_IMAGE_REPOSITORY ??
      environment.DEPLOYMENT_IMAGE_REPOSITORY ??
      defaultImageRepository,
  )
}

export function resolveDeploymentImageDigest(
  input: Readonly<{
    gitSha: string
    repository?: string
    runner?: DigestCommandRunner
  }>,
) {
  const gitSha = gitShaSchema.parse(input.gitSha)
  const repository = imageRepositorySchema.parse(input.repository ?? defaultImageRepository)
  const reference = `${repository}:${gitSha}`
  const runner = input.runner ?? commandOutput
  const attempts: readonly (readonly string[])[] = [
    ['buildx', 'imagetools', 'inspect', reference],
    ['manifest', 'inspect', '--verbose', reference],
  ]
  for (const arguments_ of attempts) {
    try {
      const digest = digestFromOutput(runner('docker', arguments_))
      if (digest !== undefined) return digestSchema.parse(digest)
    } catch {
      // Fall through to the next Docker manifest inspection strategy.
    }
  }
  throw new Error(
    `Unable to resolve image digest for ${reference}; run docker login if needed or pass --image-digest sha256:<digest>`,
  )
}

export function validateCompleteRelease(
  operation: unknown,
  sha: string,
  digest: string,
  mode: 'production' | 'local' | 'test' = 'production',
) {
  switch (mode) {
    case 'production':
      z.object({
        result: z.object({
          hostRelease: z.object({
            sha: z.literal(sha),
            webDigest: z.literal(digest),
            serviceDigest: digestSchema,
            recoveryDigest: digestSchema,
            status: z.literal('converged'),
          }),
        }),
      }).parse(operation)
      return
    case 'local':
    case 'test':
      return
    default: {
      const unreachable: never = mode
      throw new Error(`Unsupported deployment mode: ${String(unreachable)}`)
    }
  }
}

async function waitForDeployment(
  operationId: string,
  sha: string,
  digest: string,
  mode: 'production' | 'local' | 'test',
) {
  const timeoutMilliseconds = z.coerce
    .number()
    .int()
    .min(1_000)
    .max(1_800_000)
    .default(900_000)
    .parse(process.env.SITE_DEPLOYMENT_WAIT_TIMEOUT_MILLISECONDS)
  const deadline = Date.now() + timeoutMilliseconds
  while (Date.now() < deadline) {
    try {
      const result = operationEnvelopeSchema.parse(
        await controlRequest(`/api/ops/infrastructure-operations/${operationId}`, {
          purpose: `deployment-wait-${operationId}`,
        }),
      )
      if (result.operation.status === 'completed') {
        validateCompleteRelease(result.operation, sha, digest, mode)
        return result
      }
      if (['failed', 'cancelled', 'needs-attention'].includes(result.operation.status)) {
        throw new Error(
          `Deployment operation ${operationId} ended in ${result.operation.status}: ${result.operation.errorSummary ?? 'no error summary'}`,
        )
      }
    } catch (error: unknown) {
      if (!isTransientControlRequestFailure(error)) throw error
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 2_000))
  }
  throw new Error(`Deployment operation ${operationId} did not complete before the timeout`)
}

export async function createDeployment(
  input: Readonly<{
    gitSha?: string
    imageDigest?: string
    reason: string
    wait?: boolean
  }>,
) {
  const reason = z.string().trim().min(1).max(1_000).parse(input.reason)
  const gitSha = gitShaSchema.parse(
    input.gitSha ?? execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  )
  const imageDigest = digestSchema.parse(
    input.imageDigest ??
      process.env.SITE_DEPLOYMENT_IMAGE_DIGEST ??
      resolveDeploymentImageDigest({
        gitSha,
        repository: deploymentImageRepositoryFromEnvironment(process.env),
      }),
  )
  if (input.wait === true && process.env.GITHUB_ACTIONS === 'true') {
    const confirmed = await confirmCompletedDeployment(gitSha, imageDigest)
    if (confirmed) return confirmed
  }
  const created = operationEnvelopeSchema.parse(
    await controlRequest('/api/ops/deployments', {
      body: { gitSha, imageDigest, reason },
      idempotencyKey: `deployment:${gitSha}:${imageDigest.slice(7)}:${deploymentAttemptIdentity(process.env)}`,
      method: 'POST',
      purpose: 'deployment-create',
    }),
  )
  return input.wait === true
    ? waitForDeployment(
        created.operation.id,
        gitSha,
        imageDigest,
        process.env.GITHUB_ACTIONS === 'true' ? 'production' : (created.mode ?? 'production'),
      )
    : created
}

export function deploymentAttemptIdentity(
  environment: Readonly<Record<string, string | undefined>>,
) {
  if (environment.GITHUB_ACTIONS === 'true') {
    const positiveInteger = z.string().regex(/^[1-9][0-9]*$/)
    const runId = positiveInteger.parse(environment.GITHUB_RUN_ID)
    const attempt = positiveInteger.parse(environment.GITHUB_RUN_ATTEMPT)
    return `github:${runId}:${attempt}`
  }
  return `operator:${randomUUID()}`
}

export async function createRollback(reason: string) {
  return controlRequest('/api/ops/rollbacks', {
    body: { reason },
    idempotencyKey: `rollback:${randomUUID()}`,
    method: 'POST',
    purpose: 'rollback-create',
  })
}

export async function readDeploymentStatus() {
  return controlRequest('/api/ops/status', { purpose: 'deployment-status' })
}
