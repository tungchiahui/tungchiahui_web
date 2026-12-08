import { type ReadOnlyObjectStorage, StorageObjectNotFoundError } from './contracts'

export async function getObjectWithMissingRetry(storage: ReadOnlyObjectStorage, key: string) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      return await storage.getObject(key)
    } catch (error: unknown) {
      if (!(error instanceof StorageObjectNotFoundError) || attempt === 3) throw error
      await new Promise<void>((resolve) => setTimeout(resolve, attempt * 250))
    }
  }
  throw new Error('Unreachable object retry state')
}
