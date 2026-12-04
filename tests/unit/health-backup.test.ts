// @vitest-environment node

import { describe, expect, it, vi } from 'vitest'
import { replicateHealthBackup } from '../../src/recovery/health-backup'
import { type PutStorageObject, StorageObjectNotFoundError } from '../../src/storage/contracts'

function replica() {
  const objects = new Map<string, PutStorageObject>()
  return {
    putObject: vi.fn(async (object: PutStorageObject) => {
      objects.set(object.key, object)
      return { metadata: object.metadata ?? {} }
    }),
    getObject: vi.fn(async (key: string) => {
      const object = objects.get(key)
      if (!object) throw new StorageObjectNotFoundError(key)
      return {
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            if (typeof object.body === 'string') throw new Error('Expected encrypted bytes')
            controller.enqueue(object.body)
            controller.close()
          },
        }),
        metadata: object.metadata ?? {},
      }
    }),
  }
}

describe('daily health backup', () => {
  const date = '2026-12-04'
  const ciphertext = Buffer.from('age-encryption.org/v1\nsynthetic ciphertext')
  it('reuses verified primary ciphertext when the off-site upload is retried', async () => {
    const primary = replica()
    const offsite = replica()
    const encrypt = vi.fn(async () => ciphertext)
    offsite.putObject.mockRejectedValueOnce(new Error('offline'))
    await expect(replicateHealthBackup(date, primary, offsite, encrypt)).rejects.toThrow('offline')

    const backup = await replicateHealthBackup(date, primary, offsite, encrypt)
    expect(backup.objectKey).toBe('backups/health/health-2026-12-04.json.age')
    expect(encrypt).toHaveBeenCalledTimes(1)
    expect(primary.putObject).toHaveBeenCalledTimes(1)
    expect(offsite.putObject.mock.lastCall).toEqual(primary.putObject.mock.lastCall)
    expect(primary.getObject).toHaveBeenCalledTimes(3)
    expect(offsite.getObject).toHaveBeenCalledTimes(1)
  })

  it('never uploads plaintext or advances a fenced operation', async () => {
    const primary = replica()
    const offsite = replica()
    await expect(
      replicateHealthBackup(date, primary, offsite, async () => Buffer.from('{"private":true}')),
    ).rejects.toThrow('ciphertext header')
    await expect(
      replicateHealthBackup(
        date,
        primary,
        offsite,
        async () => ciphertext,
        () => {
          throw new Error('stale lease')
        },
      ),
    ).rejects.toThrow('stale lease')
    expect(primary.putObject).not.toHaveBeenCalled()
    expect(offsite.putObject).not.toHaveBeenCalled()
  })
})
