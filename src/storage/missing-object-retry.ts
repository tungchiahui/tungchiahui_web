import {
  type ReadOnlyObjectStorage,
  StorageObjectNotFoundError,
  type StorageRequestOptions,
} from './contracts'

export async function getObjectWithMissingRetry(
  storage: ReadOnlyObjectStorage,
  key: string,
  options?: StorageRequestOptions,
) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      return await storage.getObject(key, options)
    } catch (error: unknown) {
      if (!(error instanceof StorageObjectNotFoundError) || attempt === 3) throw error
      await new Promise<void>((resolve) => setTimeout(resolve, attempt * 250))
    }
  }
  throw new Error('Unreachable object retry state')
}
