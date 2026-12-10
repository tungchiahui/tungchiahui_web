import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'

import {
  type ObjectStorage,
  type PutStorageObject,
  parseS3ConnectionConfiguration,
  type ReadOnlyObjectStorage,
  type S3ConnectionConfiguration,
  type StorageListOptions,
  type StorageObject,
  type StorageObjectDescriptor,
  type StorageObjectMetadata,
  StorageObjectNotFoundError,
  type StorageRequestOptions,
  storageMetadataSchema,
  storageObjectIdentifierSchema,
  storageObjectKeySchema,
  storageObjectPrefixSchema,
} from './contracts'

const directoryListConcurrency = 8

function sendOptions(options: StorageRequestOptions | undefined) {
  return options?.signal === undefined ? undefined : { abortSignal: options.signal }
}

function normalizeEtag(etag: string | undefined) {
  const normalized = etag?.replaceAll('"', '').trim()
  return normalized === undefined || normalized === '' ? undefined : normalized
}

function isMissingObject(error: unknown) {
  if (typeof error !== 'object' || error === null) return false
  const candidate = error as Readonly<{
    $metadata?: Readonly<{ httpStatusCode?: number }>
    name?: string
  }>
  return (
    candidate.$metadata?.httpStatusCode === 404 ||
    candidate.name === 'NoSuchKey' ||
    candidate.name === 'NotFound'
  )
}

function metadataFromOutput(output: {
  CacheControl?: string | undefined
  ContentLength?: number | undefined
  ContentType?: string | undefined
  ETag?: string | undefined
  Metadata?: Record<string, string> | undefined
}): StorageObjectMetadata {
  const metadata = storageMetadataSchema.parse(output.Metadata ?? {})
  const etag = normalizeEtag(output.ETag)
  return Object.freeze({
    ...(output.CacheControl === undefined ? {} : { cacheControl: output.CacheControl }),
    ...(output.ContentLength === undefined ? {} : { contentLength: output.ContentLength }),
    ...(output.ContentType === undefined ? {} : { contentType: output.ContentType }),
    ...(etag === undefined ? {} : { etag }),
    metadata: Object.freeze(metadata),
  })
}

export class S3ObjectStorageAdapter implements ObjectStorage {
  readonly #bucket: string
  readonly #client: S3Client

  constructor(configuration: S3ConnectionConfiguration, maxAttempts?: number) {
    const validated = parseS3ConnectionConfiguration({
      accessKeyId: configuration.accessKeyId,
      bucket: configuration.bucket,
      endpoint: configuration.endpoint.toString(),
      forcePathStyle: configuration.forcePathStyle,
      region: configuration.region,
      secretAccessKey: configuration.secretAccessKey,
    })
    this.#bucket = validated.bucket
    this.#client = new S3Client({
      credentials: {
        accessKeyId: validated.accessKeyId,
        secretAccessKey: validated.secretAccessKey,
      },
      endpoint: validated.endpoint.toString(),
      forcePathStyle: validated.forcePathStyle,
      ...(maxAttempts === undefined ? {} : { maxAttempts }),
      region: validated.region,
    })
  }

  destroy() {
    this.#client.destroy()
  }

  async deleteObject(key: string) {
    await this.#client.send(
      new DeleteObjectCommand({
        Bucket: this.#bucket,
        Key: storageObjectIdentifierSchema.parse(key),
      }),
    )
  }

  async getObject(key: string, options?: StorageRequestOptions): Promise<StorageObject> {
    const parsedKey = storageObjectKeySchema.parse(key)
    try {
      const output = await this.#client.send(
        new GetObjectCommand({ Bucket: this.#bucket, Key: parsedKey }),
        sendOptions(options),
      )
      if (!output.Body) throw new Error('S3 response did not include an object body')
      return Object.freeze({
        ...metadataFromOutput(output),
        body: output.Body.transformToWebStream() as ReadableStream<Uint8Array>,
      })
    } catch (error: unknown) {
      if (isMissingObject(error)) throw new StorageObjectNotFoundError(parsedKey)
      throw error
    }
  }

  async headObject(key: string, options?: StorageRequestOptions): Promise<StorageObjectMetadata> {
    const parsedKey = storageObjectKeySchema.parse(key)
    try {
      const output = await this.#client.send(
        new HeadObjectCommand({ Bucket: this.#bucket, Key: parsedKey }),
        sendOptions(options),
      )
      return metadataFromOutput(output)
    } catch (error: unknown) {
      if (isMissingObject(error)) throw new StorageObjectNotFoundError(parsedKey)
      throw error
    }
  }

  async listObjectDescriptors(
    prefix: string,
    options?: StorageListOptions,
  ): Promise<readonly StorageObjectDescriptor[]> {
    const parsedPrefix = storageObjectPrefixSchema.parse(prefix)
    const excludedPrefixes = options?.excludePrefixes ?? []
    const isExcluded = (key: string) =>
      excludedPrefixes.some((excluded) => key.startsWith(excluded))
    if (isExcluded(parsedPrefix)) return []
    const objects = new Map<string, StorageObjectDescriptor>()
    const directories = new Set([parsedPrefix])
    const pending = [parsedPrefix]
    // AList scans the full subtree before paginating a recursive request.
    let offset = 0
    while (offset < pending.length) {
      const batch = pending.slice(offset, offset + directoryListConcurrency)
      offset += batch.length
      await Promise.all(
        batch.map(async (directory) => {
          await this.#listDirectory(directory, objects, options, isExcluded, (child) => {
            if (directories.has(child) || isExcluded(child)) return
            directories.add(child)
            pending.push(child)
          })
        }),
      )
    }
    return Object.freeze(
      [...objects.values()].sort((left, right) =>
        left.key < right.key ? -1 : left.key > right.key ? 1 : 0,
      ),
    )
  }

  async listObjects(prefix: string, options?: StorageListOptions) {
    const descriptors = await this.listObjectDescriptors(prefix, options)
    return Object.freeze(descriptors.map((descriptor) => descriptor.key))
  }

  async #listDirectory(
    prefix: string,
    objects: Map<string, StorageObjectDescriptor>,
    options: StorageListOptions | undefined,
    isExcluded: (key: string) => boolean,
    visit: (prefix: string) => void,
  ) {
    const tokens = new Set<string>()
    let continuationToken: string | undefined

    do {
      const output = await this.#client.send(
        new ListObjectsV2Command({
          Bucket: this.#bucket,
          ...(continuationToken === undefined ? {} : { ContinuationToken: continuationToken }),
          Delimiter: '/',
          Prefix: prefix,
        }),
        sendOptions(options),
      )
      for (const object of output.Contents ?? []) {
        if (object.Key === undefined) continue
        const key = storageObjectIdentifierSchema.parse(object.Key)
        if (!key.startsWith(prefix) || isExcluded(key)) continue
        if (
          key === prefix &&
          key.endsWith('/') &&
          object.Size === 0 &&
          !object.LastModified &&
          !object.ETag &&
          (await this.#isVirtualDirectory(key, options))
        )
          continue
        const etag = normalizeEtag(object.ETag)
        const lastModified = object.LastModified?.toISOString()
        objects.set(
          key,
          Object.freeze({
            ...(etag === undefined ? {} : { etag }),
            key,
            ...(lastModified === undefined ? {} : { lastModified }),
            size: object.Size ?? 0,
          }),
        )
      }
      for (const common of output.CommonPrefixes ?? []) {
        const key = storageObjectIdentifierSchema.parse(common.Prefix)
        // AList does not append the delimiter to CommonPrefixes.
        const child = key.endsWith('/') ? key : storageObjectIdentifierSchema.parse(`${key}/`)
        if (!child.startsWith(prefix) || child === prefix)
          throw new Error('S3 listing returned a directory outside the requested prefix')
        visit(child)
      }

      if (!output.IsTruncated) return
      continuationToken = output.NextContinuationToken
      if (!continuationToken || tokens.has(continuationToken))
        throw new Error('S3 listing did not advance its continuation token')
      tokens.add(continuationToken)
    } while (continuationToken !== undefined)
  }

  async #isVirtualDirectory(key: string, options: StorageRequestOptions | undefined) {
    // AList synthesizes the requested directory as a zero-byte entry in each shallow list.
    try {
      await this.#client.send(
        new HeadObjectCommand({ Bucket: this.#bucket, Key: key }),
        sendOptions(options),
      )
      return false
    } catch (error: unknown) {
      if (isMissingObject(error)) return true
      throw error
    }
  }

  async putObject(
    object: PutStorageObject,
    options?: StorageRequestOptions,
  ): Promise<StorageObjectMetadata> {
    const key = storageObjectKeySchema.parse(object.key)
    const metadata = storageMetadataSchema.parse(object.metadata ?? {})
    const output = await this.#client.send(
      new PutObjectCommand({
        Body: object.body,
        Bucket: this.#bucket,
        CacheControl: zNonEmpty(object.cacheControl, 'cacheControl'),
        ContentType: zNonEmpty(object.contentType, 'contentType'),
        Key: key,
        Metadata: metadata,
      }),
      sendOptions(options),
    )
    const etag = normalizeEtag(output.ETag)
    return Object.freeze({
      ...(etag === undefined ? {} : { etag }),
      metadata: Object.freeze(metadata),
    })
  }
}

export class S3ReadOnlyObjectStorageAdapter implements ReadOnlyObjectStorage {
  readonly #delegate: S3ObjectStorageAdapter

  constructor(configuration: S3ConnectionConfiguration) {
    this.#delegate = new S3ObjectStorageAdapter(configuration)
  }

  destroy() {
    this.#delegate.destroy()
  }

  getObject(key: string, options?: StorageRequestOptions) {
    return this.#delegate.getObject(key, options)
  }

  headObject(key: string, options?: StorageRequestOptions) {
    return this.#delegate.headObject(key, options)
  }

  listObjectDescriptors(prefix: string, options?: StorageRequestOptions) {
    return this.#delegate.listObjectDescriptors(prefix, options)
  }

  listObjects(prefix: string, options?: StorageRequestOptions) {
    return this.#delegate.listObjects(prefix, options)
  }
}

function zNonEmpty(value: string, field: string) {
  if (value.trim().length === 0) throw new Error(`${field} must not be empty`)
  return value
}
