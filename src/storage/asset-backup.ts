import { createHash } from 'node:crypto'

import { z } from 'zod'

import type {
  ObjectStorage,
  ReadOnlyObjectStorage,
  StorageObject,
  StorageObjectDescriptor,
} from './contracts'
import { StorageObjectNotFoundError } from './contracts'

/**
 * `asset-backups/` holds the mirror manifest itself. `backups/` holds the
 * PostgreSQL repository and control-state artifacts, which are replicated by
 * the recovery engine. Copying `backups/` here would duplicate the entire
 * database backup repository into the off-site asset mirror and read it back
 * on every run, so both namespaces are excluded from the asset set.
 */
const mirrorNamespacePrefix = 'asset-backups/'
const recoveryNamespacePrefix = 'backups/'
const excludedAssetPrefixes = Object.freeze([mirrorNamespacePrefix, recoveryNamespacePrefix])
const latestManifestKey = 'asset-backups/latest.json'
const progressKey = 'asset-backups/progress.json'

const manifestObjectSchema = z.object({
  bytes: z.number().int().nonnegative(),
  cacheControl: z.string().optional(),
  contentType: z.string().optional(),
  key: z.string().min(1),
  sha256: z.string().regex(/^[a-f0-9]{64}$/u),
  sourceEtag: z.string().optional(),
  sourceLastModified: z.string().optional(),
})

const assetBackupManifestSchema = z.object({
  completedAt: z.iso.datetime(),
  objectCount: z.number().int().nonnegative(),
  objects: z.array(manifestObjectSchema),
  schemaVersion: z.union([z.literal(1), z.literal(2)]),
  semantics: z.literal('copy-add-update-preserve-target-only'),
  sourceRevision: z
    .string()
    .regex(/^[a-f0-9]{64}$/u)
    .optional(),
  totalBytes: z.number().int().nonnegative(),
})

const latestManifestSchema = z
  .object({
    manifestKey: z.string().min(1),
    manifestSha256: z.string().regex(/^[a-f0-9]{64}$/u),
    schemaVersion: z.number().int().min(1),
  })
  .passthrough()

const assetBackupProgressSchema = z
  .object({
    objects: z.array(manifestObjectSchema),
    schemaVersion: z.literal(1),
    sourceRevision: z.string().regex(/^[a-f0-9]{64}$/u),
    startedAt: z.iso.datetime(),
  })
  .strict()

export type AssetBackupProgress = Readonly<{
  bytes: number
  checked: number
  copied: number
  elapsedMilliseconds: number
  listedSourceObjects: number
  phase: 'finalizing' | 'listing' | 'verifying' | 'writing'
  sourceObjects: number
  sourceUnavailable: number
  unchanged: number
  updated: number
}>

export type AssetBackupReport = Readonly<{
  checked: number
  copied: number
  durationMilliseconds: number
  listedSourceObjects: number
  manifestKey?: string
  manifestSha256?: string
  preservedTargetOnly: number
  resumedObjects: number
  reusedManifestObjects: number
  sourceObjects: number
  sourceUnavailable: number
  totalBytes: number
  unchanged: number
  updated: number
  verifiedWrites: number
}>

export class AssetBackupYieldError extends Error {
  override readonly name = 'AssetBackupYieldError'

  constructor() {
    super('Asset backup yielded so a pending deployment can proceed')
  }
}

export class AssetBackupDeadlineError extends Error {
  override readonly name = 'AssetBackupDeadlineError'

  constructor() {
    super('Asset backup reached its configured deadline')
  }
}

export function isAssetBackupYieldError(error: unknown) {
  return error instanceof AssetBackupYieldError
}

type AssetBackupOptions = Readonly<{
  concurrency?: number
  deadline?: Date
  execute: boolean
  now?: Date
  onProgress?: (progress: AssetBackupProgress) => void
  progressIntervalObjects?: number
  requestTimeoutMilliseconds?: number
  shouldYield?: () => boolean
}>

type ManifestObject = z.infer<typeof manifestObjectSchema>

async function readObject(object: StorageObject) {
  const reader = object.body.getReader()
  const chunks: Uint8Array[] = []
  let bytes = 0
  while (true) {
    const result = await reader.read()
    if (result.done) break
    chunks.push(result.value)
    bytes += result.value.byteLength
  }
  const body = new Uint8Array(bytes)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return Object.freeze({
    body,
    sha256: createHash('sha256').update(body).digest('hex'),
  })
}

function manifestTimestamp(now: Date) {
  return now.toISOString().replaceAll(':', '-').replace('.000Z', 'Z')
}

function isExcludedAssetKey(key: string) {
  return excludedAssetPrefixes.some((prefix) => key.startsWith(prefix))
}

function isMirrorNamespaceKey(key: string) {
  return key.startsWith(mirrorNamespacePrefix)
}

function requestSignal(timeoutMilliseconds: number) {
  return AbortSignal.timeout(timeoutMilliseconds)
}

async function getObjectOnce(
  storage: ReadOnlyObjectStorage,
  key: string,
  timeoutMilliseconds: number,
) {
  return storage.getObject(key, { signal: requestSignal(timeoutMilliseconds) })
}

function isTransientRequestFailure(error: unknown) {
  if (!(error instanceof Error)) return false
  return (
    error.name === 'AbortError' ||
    error.name === 'TimeoutError' ||
    /abort|timed out|timeout|ECONNRESET|ETIMEDOUT|socket hang up/iu.test(error.message)
  )
}

function delay(milliseconds: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, milliseconds))
}

/**
 * A single stalled AList/R2 response must not fail the whole daily protection.
 * Each attempt gets a fresh timeout signal, so a retry is not immediately
 * aborted by the signal that timed out the previous attempt.
 */
async function getObjectWithTransientRetry(
  storage: ReadOnlyObjectStorage,
  key: string,
  timeoutMilliseconds: number,
  attempts = 3,
) {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await storage.getObject(key, {
        signal: requestSignal(timeoutMilliseconds),
      })
    } catch (error: unknown) {
      if (error instanceof StorageObjectNotFoundError) {
        if (attempt === attempts) throw error
        await delay(attempt * 250)
        continue
      }
      if (isTransientRequestFailure(error) && attempt < attempts) {
        await delay(attempt * 1_000)
        continue
      }
      throw error
    }
  }
  throw new Error('Unreachable object retry state')
}

async function putAndVerify(
  target: ObjectStorage,
  sourceObject: Readonly<{
    cacheControl?: string
    contentType?: string
    metadata: Readonly<Record<string, string>>
  }>,
  key: string,
  body: Uint8Array,
  expectedSha256: string,
  timeoutMilliseconds: number,
) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await target.putObject(
        {
          body,
          cacheControl: sourceObject.cacheControl ?? 'no-cache',
          contentType: sourceObject.contentType ?? 'application/octet-stream',
          key,
          metadata: {
            ...sourceObject.metadata,
            'source-sha256': expectedSha256,
          },
        },
        { signal: requestSignal(timeoutMilliseconds) },
      )
      const verified = await readObject(
        await getObjectWithTransientRetry(target, key, timeoutMilliseconds),
      )
      if (verified.sha256 !== expectedSha256) {
        throw new Error(`Asset backup read-back hash mismatch for ${key}`)
      }
      return
    } catch (error: unknown) {
      if (isTransientRequestFailure(error) && attempt < 3) {
        await delay(attempt * 1_000)
        continue
      }
      throw error
    }
  }
}

function descriptorMatchesManifest(descriptor: StorageObjectDescriptor, entry: ManifestObject) {
  if (descriptor.size !== entry.bytes) return false
  if (entry.sourceEtag !== undefined && descriptor.etag !== undefined) {
    return entry.sourceEtag === descriptor.etag
  }
  if (entry.sourceLastModified !== undefined && descriptor.lastModified !== undefined) {
    return entry.sourceLastModified === descriptor.lastModified
  }
  return false
}

function sourceRevision(descriptors: readonly StorageObjectDescriptor[]) {
  const digest = createHash('sha256')
  for (const descriptor of descriptors) {
    digest.update(
      `${descriptor.key}\u0000${String(descriptor.size)}\u0000${descriptor.etag ?? ''}\u0000${descriptor.lastModified ?? ''}\n`,
    )
  }
  return digest.digest('hex')
}

async function listDescriptors(
  storage: ReadOnlyObjectStorage,
  timeoutMilliseconds: number,
  excludePrefixes: readonly string[],
): Promise<readonly StorageObjectDescriptor[]> {
  const options = { excludePrefixes, signal: requestSignal(timeoutMilliseconds) }
  if (storage.listObjectDescriptors) {
    return storage.listObjectDescriptors('', options)
  }
  const keys = await storage.listObjects('', options)
  return keys
    .filter((key) => !excludePrefixes.some((prefix) => key.startsWith(prefix)))
    .map((key) => Object.freeze({ key, size: -1 }))
}

function decodeJson(body: Uint8Array) {
  return JSON.parse(new TextDecoder().decode(body)) as unknown
}

async function loadLatestManifest(
  target: ObjectStorage,
  timeoutMilliseconds: number,
): Promise<readonly ManifestObject[]> {
  let latestBody: Uint8Array
  try {
    latestBody = (
      await readObject(await getObjectOnce(target, latestManifestKey, timeoutMilliseconds))
    ).body
  } catch (error: unknown) {
    if (error instanceof StorageObjectNotFoundError) return []
    throw error
  }
  const latest = latestManifestSchema.parse(decodeJson(latestBody))
  const manifest = await readObject(
    await getObjectWithTransientRetry(target, latest.manifestKey, timeoutMilliseconds),
  )
  const actualSha256 = createHash('sha256').update(manifest.body).digest('hex')
  if (actualSha256 !== latest.manifestSha256) {
    throw new Error('Asset backup manifest read-back hash does not match latest.json')
  }
  return assetBackupManifestSchema.parse(decodeJson(manifest.body)).objects
}

async function loadProgress(
  target: ObjectStorage,
  revision: string,
  timeoutMilliseconds: number,
): Promise<readonly ManifestObject[]> {
  try {
    const body = (await readObject(await getObjectOnce(target, progressKey, timeoutMilliseconds)))
      .body
    const progress = assetBackupProgressSchema.parse(decodeJson(body))
    return progress.sourceRevision === revision ? progress.objects : []
  } catch (error: unknown) {
    if (error instanceof StorageObjectNotFoundError) return []
    // Losing a readable checkpoint to a transient network failure would force
    // a full re-read. Fail closed instead of silently discarding it.
    if (isTransientRequestFailure(error)) throw error
    // A malformed checkpoint is only an accelerator; fall back to verification.
    return []
  }
}

type TargetComparison = 'match' | 'mismatch' | 'missing'

async function compareTarget(
  target: ObjectStorage,
  key: string,
  expectedSha256: string,
  expectedBytes: number,
  timeoutMilliseconds: number,
): Promise<TargetComparison> {
  try {
    const metadata = await target.headObject(key, {
      signal: requestSignal(timeoutMilliseconds),
    })
    const recordedSha256 = metadata.metadata['source-sha256']
    if (recordedSha256 !== undefined) {
      return recordedSha256 === expectedSha256 ? 'match' : 'mismatch'
    }
    if (metadata.contentLength !== undefined && metadata.contentLength !== expectedBytes) {
      return 'mismatch'
    }
    const content = await readObject(
      await getObjectWithTransientRetry(target, key, timeoutMilliseconds),
    )
    return content.sha256 === expectedSha256 ? 'match' : 'mismatch'
  } catch (error: unknown) {
    if (error instanceof StorageObjectNotFoundError) return 'missing'
    throw error
  }
}

export async function backupAssets(
  source: ReadOnlyObjectStorage,
  target: ObjectStorage,
  options: AssetBackupOptions,
): Promise<AssetBackupReport> {
  const startedAt = Date.now()
  const timeoutMilliseconds = z
    .number()
    .int()
    .min(1_000)
    .max(600_000)
    .parse(options.requestTimeoutMilliseconds ?? 120_000)
  const progressIntervalObjects = z
    .number()
    .int()
    .min(1)
    .max(10_000)
    .parse(options.progressIntervalObjects ?? 50)
  const concurrency = z
    .number()
    .int()
    .min(1)
    .max(32)
    .parse(options.concurrency ?? 12)

  options.onProgress?.({
    bytes: 0,
    checked: 0,
    copied: 0,
    elapsedMilliseconds: 0,
    listedSourceObjects: 0,
    phase: 'listing',
    sourceObjects: 0,
    sourceUnavailable: 0,
    unchanged: 0,
    updated: 0,
  })

  if (options.shouldYield?.()) throw new AssetBackupYieldError()

  // The source bucket also holds the recovery repository. Do not descend into
  // it, but still detect an unexpected `asset-backups/` collision.
  const listedSource = await listDescriptors(source, timeoutMilliseconds, [recoveryNamespacePrefix])
  const mirrorNamespaceCollision = listedSource.find((descriptor) =>
    isMirrorNamespaceKey(descriptor.key),
  )
  if (mirrorNamespaceCollision !== undefined) {
    throw new Error(
      `Asset source key collides with reserved backup namespace: ${mirrorNamespaceCollision.key}`,
    )
  }
  const sourceDescriptors = listedSource.filter((descriptor) => !isExcludedAssetKey(descriptor.key))
  const revision = sourceRevision(sourceDescriptors)
  const listedTarget = await listDescriptors(target, timeoutMilliseconds, excludedAssetPrefixes)
  const targetAssetKeys = listedTarget
    .filter((descriptor) => !isExcludedAssetKey(descriptor.key))
    .map((descriptor) => descriptor.key)
  const targetAssetSet = new Set(targetAssetKeys)

  const previousObjects = await loadLatestManifest(target, timeoutMilliseconds)
  const previousByKey = new Map(previousObjects.map((entry) => [entry.key, entry]))
  const resumedObjects = options.execute
    ? await loadProgress(target, revision, timeoutMilliseconds)
    : []
  const completedByKey = new Map(resumedObjects.map((entry) => [entry.key, entry]))

  const objects: Array<ManifestObject | undefined> = new Array(sourceDescriptors.length)
  const availableSourceSet = new Set<string>()
  let copied = 0
  let completed = 0
  let nextIndex = 0
  let reusedManifestObjects = 0
  let resumed = 0
  let sourceUnavailable = 0
  let totalBytes = 0
  let unchanged = 0
  let updated = 0
  let verifiedWrites = 0
  let yieldRequested = false
  let deadlineReached = false
  let lastProgressAt = Date.now()

  const emitProgress = (phase: AssetBackupProgress['phase']) => {
    options.onProgress?.({
      bytes: totalBytes,
      checked: completed,
      copied,
      elapsedMilliseconds: Date.now() - startedAt,
      listedSourceObjects: sourceDescriptors.length,
      phase,
      sourceObjects: completed - sourceUnavailable,
      sourceUnavailable,
      unchanged,
      updated,
    })
  }

  const writeProgress = async () => {
    if (!options.execute) return
    const checkpoint = {
      objects: [...completedByKey.values()].sort((left, right) =>
        left.key < right.key ? -1 : left.key > right.key ? 1 : 0,
      ),
      schemaVersion: 1 as const,
      sourceRevision: revision,
      startedAt: new Date(startedAt).toISOString(),
    }
    try {
      await target.putObject(
        {
          body: new TextEncoder().encode(`${JSON.stringify(checkpoint)}\n`),
          cacheControl: 'private, no-store',
          contentType: 'application/json',
          key: progressKey,
          metadata: {},
        },
        { signal: requestSignal(timeoutMilliseconds) },
      )
    } catch {
      // A failure to persist the resume accelerator must not fail the mirror.
    }
    lastProgressAt = Date.now()
  }

  async function copyFromSource(
    descriptor: StorageObjectDescriptor,
    knownSha256: string | undefined,
    knownComparison?: TargetComparison,
  ) {
    let sourceObject: StorageObject
    try {
      sourceObject = await getObjectWithTransientRetry(source, descriptor.key, timeoutMilliseconds)
    } catch (error: unknown) {
      if (!(error instanceof StorageObjectNotFoundError)) throw error
      sourceUnavailable += 1
      return undefined
    }
    availableSourceSet.add(descriptor.key)
    const content = await readObject(sourceObject)
    totalBytes += content.body.byteLength
    const sha256 =
      knownSha256 !== undefined && knownSha256 === content.sha256 ? knownSha256 : content.sha256
    const comparison =
      knownComparison ??
      (targetAssetSet.has(descriptor.key)
        ? await compareTarget(
            target,
            descriptor.key,
            sha256,
            content.body.byteLength,
            timeoutMilliseconds,
          )
        : 'missing')
    if (comparison === 'match') {
      unchanged += 1
    } else if (options.execute) {
      await putAndVerify(
        target,
        sourceObject,
        descriptor.key,
        content.body,
        sha256,
        timeoutMilliseconds,
      )
      verifiedWrites += 1
      if (comparison === 'mismatch') updated += 1
      else copied += 1
      targetAssetSet.add(descriptor.key)
    } else if (comparison === 'mismatch') {
      updated += 1
    } else {
      copied += 1
    }
    return {
      bytes: content.body.byteLength,
      ...(sourceObject.cacheControl === undefined
        ? {}
        : { cacheControl: sourceObject.cacheControl }),
      ...(sourceObject.contentType === undefined ? {} : { contentType: sourceObject.contentType }),
      key: descriptor.key,
      sha256,
      ...(descriptor.etag === undefined ? {} : { sourceEtag: descriptor.etag }),
      ...(descriptor.lastModified === undefined
        ? {}
        : { sourceLastModified: descriptor.lastModified }),
    } satisfies ManifestObject
  }

  async function verifyManifestEntry(
    descriptor: StorageObjectDescriptor,
    entry: ManifestObject,
    viaResume: boolean,
  ) {
    // The source listing proves the object still has the same size and
    // ETag/mtime as the verified manifest entry, so its bytes do not need to
    // be read again. The target side is checked with a cheap HEAD.
    availableSourceSet.add(descriptor.key)
    const comparison = targetAssetSet.has(descriptor.key)
      ? await compareTarget(target, descriptor.key, entry.sha256, entry.bytes, timeoutMilliseconds)
      : 'missing'
    if (comparison === 'match') {
      totalBytes += entry.bytes
      unchanged += 1
      if (viaResume) resumed += 1
      else reusedManifestObjects += 1
      return {
        ...entry,
        ...(descriptor.etag === undefined ? {} : { sourceEtag: descriptor.etag }),
        ...(descriptor.lastModified === undefined
          ? {}
          : { sourceLastModified: descriptor.lastModified }),
      }
    }
    return copyFromSource(descriptor, entry.sha256, comparison)
  }

  async function worker() {
    while (true) {
      if (yieldRequested || deadlineReached) return
      const index = nextIndex
      nextIndex += 1
      const descriptor = sourceDescriptors[index]
      if (descriptor === undefined) return

      const prior = previousByKey.get(descriptor.key)
      const resumedEntry = completedByKey.get(descriptor.key)
      let entry: ManifestObject | undefined
      if (resumedEntry !== undefined) {
        entry = await verifyManifestEntry(descriptor, resumedEntry, true)
      } else if (prior !== undefined && descriptorMatchesManifest(descriptor, prior)) {
        entry = await verifyManifestEntry(descriptor, prior, false)
      } else {
        entry = await copyFromSource(descriptor, undefined)
      }

      if (entry !== undefined) {
        objects[index] = entry
        completedByKey.set(entry.key, entry)
      }
      completed += 1

      if (completed % progressIntervalObjects === 0) {
        emitProgress('verifying')
        if (options.shouldYield?.()) yieldRequested = true
        if (options.deadline !== undefined && Date.now() >= options.deadline.getTime()) {
          deadlineReached = true
        }
        if (Date.now() - lastProgressAt >= 10_000) await writeProgress()
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, sourceDescriptors.length) }, async () => worker()),
  )

  if (yieldRequested || deadlineReached) {
    await writeProgress()
    emitProgress('verifying')
    throw yieldRequested ? new AssetBackupYieldError() : new AssetBackupDeadlineError()
  }

  const completedObjects = objects
    .filter((object): object is ManifestObject => object !== undefined)
    .sort((left, right) => (left.key < right.key ? -1 : left.key > right.key ? 1 : 0))
  const preservedTargetOnly = targetAssetKeys.filter((key) => !availableSourceSet.has(key)).length
  let manifestKey: string | undefined
  let manifestSha256: string | undefined
  if (options.execute) {
    const completedAt = options.now ?? new Date()
    const manifest = assetBackupManifestSchema.parse({
      completedAt: completedAt.toISOString(),
      objectCount: completedObjects.length,
      objects: completedObjects,
      schemaVersion: 2,
      semantics: 'copy-add-update-preserve-target-only',
      sourceRevision: revision,
      totalBytes,
    })
    const manifestBody = new TextEncoder().encode(`${JSON.stringify(manifest)}\n`)
    manifestSha256 = createHash('sha256').update(manifestBody).digest('hex')
    manifestKey = `asset-backups/manifests/${manifestTimestamp(completedAt)}-${manifestSha256}.json`
    await putAndVerify(
      target,
      {
        cacheControl: 'private, no-store',
        contentType: 'application/json',
        metadata: {},
      },
      manifestKey,
      manifestBody,
      manifestSha256,
      timeoutMilliseconds,
    )
    const latestBody = new TextEncoder().encode(
      `${JSON.stringify({ manifestKey, manifestSha256, schemaVersion: 2 })}\n`,
    )
    await putAndVerify(
      target,
      {
        cacheControl: 'private, no-store',
        contentType: 'application/json',
        metadata: {},
      },
      latestManifestKey,
      latestBody,
      createHash('sha256').update(latestBody).digest('hex'),
      timeoutMilliseconds,
    )
    try {
      await target.deleteObject(progressKey)
    } catch {
      // The next run ignores a stale progress file whose source revision differs.
    }
  }

  emitProgress('finalizing')
  return Object.freeze({
    checked: sourceDescriptors.length,
    copied,
    durationMilliseconds: Date.now() - startedAt,
    listedSourceObjects: sourceDescriptors.length,
    ...(manifestKey === undefined ? {} : { manifestKey }),
    ...(manifestSha256 === undefined ? {} : { manifestSha256 }),
    preservedTargetOnly,
    resumedObjects: resumed,
    reusedManifestObjects,
    sourceObjects: completedObjects.length,
    sourceUnavailable,
    totalBytes,
    unchanged,
    updated,
    verifiedWrites,
  })
}
