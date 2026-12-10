import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'

import type {
  ObjectStorage,
  PutStorageObject,
  StorageListOptions,
  StorageObject,
  StorageObjectDescriptor,
} from '../../src/storage/contracts'
import { StorageObjectNotFoundError } from '../../src/storage/contracts'
import {
  AssetBackupDeadlineError,
  AssetBackupYieldError,
  backupAssets,
} from '../../tools/storage/asset-backup'
import { parseAssetBackupConfiguration } from '../../tools/storage/asset-backup-configuration'

type StoredObject = Readonly<{
  body: Uint8Array
  contentType: string
  metadata: Readonly<Record<string, string>>
}>

const fixedLastModified = '2026-09-07T00:00:00.000Z'

class MemoryStorage implements ObjectStorage {
  readonly objects = new Map<string, StoredObject>()
  readonly deleted: string[] = []
  gets = 0
  heads = 0

  constructor(initial: Readonly<Record<string, string>>) {
    for (const [key, value] of Object.entries(initial)) {
      this.objects.set(key, {
        body: new TextEncoder().encode(value),
        contentType: 'text/plain',
        metadata: {},
      })
    }
  }

  async deleteObject(key: string) {
    this.deleted.push(key)
    this.objects.delete(key)
  }

  async getObject(key: string): Promise<StorageObject> {
    this.gets += 1
    const object = this.objects.get(key)
    if (!object) throw new StorageObjectNotFoundError(key)
    return {
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(object.body)
          controller.close()
        },
      }),
      contentLength: object.body.byteLength,
      contentType: object.contentType,
      etag: this.etag(object.body),
      metadata: object.metadata,
    }
  }

  async headObject(key: string) {
    this.heads += 1
    const object = this.objects.get(key)
    if (!object) throw new StorageObjectNotFoundError(key)
    return {
      contentLength: object.body.byteLength,
      contentType: object.contentType,
      etag: this.etag(object.body),
      metadata: object.metadata,
    }
  }

  async listObjects(prefix: string, options?: StorageListOptions) {
    const excluded = options?.excludePrefixes ?? []
    return [...this.objects.keys()]
      .filter(
        (key) =>
          key.startsWith(prefix) && !excluded.some((excludedKey) => key.startsWith(excludedKey)),
      )
      .sort()
  }

  async listObjectDescriptors(
    prefix: string,
    options?: StorageListOptions,
  ): Promise<readonly StorageObjectDescriptor[]> {
    const excluded = options?.excludePrefixes ?? []
    return [...this.objects.entries()]
      .filter(
        ([key]) =>
          key.startsWith(prefix) && !excluded.some((excludedKey) => key.startsWith(excludedKey)),
      )
      .map(([key, object]) => ({
        etag: this.etag(object.body),
        key,
        lastModified: fixedLastModified,
        size: object.body.byteLength,
      }))
      .sort((left, right) => (left.key < right.key ? -1 : left.key > right.key ? 1 : 0))
  }

  async putObject(object: PutStorageObject) {
    const body =
      typeof object.body === 'string' ? new TextEncoder().encode(object.body) : object.body
    const metadata = object.metadata ?? {}
    this.objects.set(object.key, { body, contentType: object.contentType, metadata })
    return { metadata }
  }

  private etag(body: Uint8Array) {
    return createHash('sha256').update(body).digest('hex')
  }
}

class StaleListingStorage extends MemoryStorage {
  override async listObjects(prefix: string, options?: StorageListOptions) {
    return [
      ...(await super.listObjects(prefix, options)),
      'tungwebsite/listed-but-missing.txt',
    ].sort()
  }

  override async listObjectDescriptors(prefix: string, options?: StorageListOptions) {
    return [
      ...(await super.listObjectDescriptors(prefix, options)),
      {
        etag: `stale-${fixedLastModified}`,
        key: 'tungwebsite/listed-but-missing.txt',
        lastModified: fixedLastModified,
        size: 7,
      },
    ].sort((left, right) => (left.key < right.key ? -1 : left.key > right.key ? 1 : 0))
  }
}

function expectOnlyProgressDeletion(target: MemoryStorage) {
  expect(target.deleted.filter((key) => key !== 'asset-backups/progress.json')).toEqual([])
}

describe('asset backup', () => {
  it('parses separate HTTPS source and target identities from the production env file', () => {
    const configuration = parseAssetBackupConfiguration(
      [
        'BACKUP_OFFSITE_S3_ENDPOINT=https://backup.example.test',
        'BACKUP_OFFSITE_S3_REGION=auto',
        'BACKUP_OFFSITE_S3_BUCKET=backup-bucket',
        'BACKUP_OFFSITE_S3_ACCESS_KEY_ID=backup-key',
        'BACKUP_OFFSITE_S3_SECRET_ACCESS_KEY=backup-secret',
        'BACKUP_OFFSITE_S3_FORCE_PATH_STYLE=false',
        'ASSET_S3_ENDPOINT=https://assets.example.test',
        'ASSET_S3_REGION=us-east-1',
        'ASSET_S3_BUCKET=asset-bucket',
        'ASSET_S3_ACCESS_KEY_ID=asset-key',
        'ASSET_S3_SECRET_ACCESS_KEY=asset-secret',
        'ASSET_S3_FORCE_PATH_STYLE=true',
      ].join('\n'),
    )

    expect(configuration.source.bucket).toBe('asset-bucket')
    expect(configuration.target.bucket).toBe('backup-bucket')
    expect(configuration.target.forcePathStyle).toBe(false)
  })

  it('copies assets while excluding the database backup and control-state namespaces', async () => {
    const source = new MemoryStorage({
      'backups/database-backups/current/manifest.json': 'encrypted-recovery-manifest',
      'libs/same.txt': 'same',
      'tungwebsite/changed.txt': 'current',
      'tungwebsite/new.txt': 'new',
    })
    const target = new MemoryStorage({
      'backups/control-state/production/latest.json': 'recovery-state',
      'libs/old-only.txt': 'preserved',
      'libs/same.txt': 'same',
      'tungwebsite/changed.txt': 'old',
    })

    const report = await backupAssets(source, target, {
      execute: true,
      now: new Date('2026-09-07T01:00:00.000Z'),
    })

    expect(report).toMatchObject({
      copied: 1,
      listedSourceObjects: 3,
      preservedTargetOnly: 1,
      sourceObjects: 3,
      sourceUnavailable: 0,
      unchanged: 1,
      updated: 1,
      verifiedWrites: 2,
    })
    expectOnlyProgressDeletion(target)
    expect(new TextDecoder().decode(target.objects.get('libs/old-only.txt')?.body)).toBe(
      'preserved',
    )
    expect(new TextDecoder().decode(target.objects.get('tungwebsite/changed.txt')?.body)).toBe(
      'current',
    )
    expect(report.manifestKey).toMatch(/^asset-backups\/manifests\//u)
    expect(target.objects.has('asset-backups/latest.json')).toBe(true)
    // The recovery repository is mirrored by the recovery engine, never by the asset mirror.
    expect(target.objects.has('backups/database-backups/current/manifest.json')).toBe(false)
    expect(target.objects.has('backups/control-state/production/latest.json')).toBe(true)
  })

  it('reuses a verified manifest and listing metadata without re-reading asset bodies', async () => {
    const source = new MemoryStorage({
      'tungwebsite/a.txt': 'a',
      'tungwebsite/b.txt': 'b',
    })
    const target = new MemoryStorage({})
    await backupAssets(source, target, { execute: true })
    source.gets = 0
    source.heads = 0
    target.gets = 0
    target.heads = 0

    const report = await backupAssets(source, target, { execute: true })

    expect(report).toMatchObject({
      copied: 0,
      resumedObjects: 0,
      reusedManifestObjects: 2,
      unchanged: 2,
      updated: 0,
      verifiedWrites: 0,
    })
    expect(source.gets).toBe(0)
    expect(source.heads).toBe(0)
    // latest.json + manifest load, two verified read-backs, and the absent
    // progress checkpoint probe.
    expect(target.gets).toBe(5)
    expect(target.heads).toBe(2)
  })

  it('retries a transient aborted read instead of failing the mirror', async () => {
    class AbortingSource extends MemoryStorage {
      private aborted = false

      override async getObject(key: string) {
        if (key === 'tungwebsite/a.txt' && !this.aborted) {
          this.aborted = true
          const error = new Error('The operation was aborted')
          error.name = 'AbortError'
          throw error
        }
        return super.getObject(key)
      }
    }

    const source = new AbortingSource({ 'tungwebsite/a.txt': 'a' })
    const target = new MemoryStorage({})

    const report = await backupAssets(source, target, { execute: true })

    expect(report).toMatchObject({ copied: 1, sourceUnavailable: 0 })
    expect(target.objects.has('tungwebsite/a.txt')).toBe(true)
  })

  it('yields at a checkpoint and resumes without recopying verified objects', async () => {
    const source = new MemoryStorage({
      'tungwebsite/a.txt': 'a',
      'tungwebsite/b.txt': 'b',
      'tungwebsite/c.txt': 'c',
      'tungwebsite/d.txt': 'd',
    })
    const target = new MemoryStorage({})
    let checks = 0

    await expect(
      backupAssets(source, target, {
        concurrency: 1,
        execute: true,
        progressIntervalObjects: 1,
        shouldYield: () => {
          checks += 1
          return checks === 3
        },
      }),
    ).rejects.toBeInstanceOf(AssetBackupYieldError)

    const progress = JSON.parse(
      new TextDecoder().decode(target.objects.get('asset-backups/progress.json')?.body),
    ) as { objects: readonly unknown[] }
    expect(progress.objects).toHaveLength(2)

    const resumed = await backupAssets(source, target, {
      concurrency: 1,
      execute: true,
      progressIntervalObjects: 1,
    })
    expect(resumed.resumedObjects).toBe(2)
    expect(resumed.copied + resumed.updated + resumed.unchanged).toBe(4)
    expect(resumed.sourceObjects).toBe(4)
  })

  it('stops at its deadline and leaves a resumable checkpoint', async () => {
    const source = new MemoryStorage({
      'tungwebsite/a.txt': 'a',
      'tungwebsite/b.txt': 'b',
      'tungwebsite/c.txt': 'c',
    })
    const target = new MemoryStorage({})

    await expect(
      backupAssets(source, target, {
        concurrency: 1,
        deadline: new Date(Date.now() - 1),
        execute: true,
        progressIntervalObjects: 1,
      }),
    ).rejects.toBeInstanceOf(AssetBackupDeadlineError)

    expect(target.objects.has('asset-backups/progress.json')).toBe(true)
  })

  it('reports a dry run without mutating the target', async () => {
    const source = new MemoryStorage({ 'libs/new.txt': 'new' })
    const target = new MemoryStorage({ 'libs/old.txt': 'old' })
    const before = [...target.objects.keys()]

    const report = await backupAssets(source, target, { execute: false })

    expect(report).toMatchObject({ copied: 1, preservedTargetOnly: 1, verifiedWrites: 0 })
    expect([...target.objects.keys()]).toEqual(before)
    expect(target.deleted).toEqual([])
  })

  it('fails closed when the source collides with the target-only manifest namespace', async () => {
    const source = new MemoryStorage({ 'asset-backups/unsafe': 'asset' })
    const target = new MemoryStorage({})

    await expect(backupAssets(source, target, { execute: true })).rejects.toThrow(
      'collides with reserved backup namespace',
    )
    expect(target.objects.size).toBe(0)
  })

  it('repairs an object present in a stale target listing but absent on read', async () => {
    const source = new MemoryStorage({ 'tungwebsite/listed-but-missing.txt': 'current' })
    const target = new StaleListingStorage({})

    const report = await backupAssets(source, target, { execute: true })

    expect(report).toMatchObject({ copied: 1, updated: 0, verifiedWrites: 1 })
    expect(target.objects.has('tungwebsite/listed-but-missing.txt')).toBe(true)
  })

  it('preserves the target copy when a listed source object is unavailable', async () => {
    const source = new StaleListingStorage({ 'libs/current.txt': 'current' })
    const target = new MemoryStorage({ 'tungwebsite/listed-but-missing.txt': 'old-backup' })

    const report = await backupAssets(source, target, { execute: true })

    expect(report).toMatchObject({
      listedSourceObjects: 2,
      preservedTargetOnly: 1,
      sourceObjects: 1,
      sourceUnavailable: 1,
    })
    expect(
      new TextDecoder().decode(target.objects.get('tungwebsite/listed-but-missing.txt')?.body),
    ).toBe('old-backup')
    expectOnlyProgressDeletion(target)
  })
})
