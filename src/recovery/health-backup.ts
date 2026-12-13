import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { buffer } from 'node:stream/consumers'
import { z } from 'zod'
import { createDatabaseClient } from '../database/client'
import { readHealthExport } from '../health/export'
import { type ObjectStorage, StorageObjectNotFoundError } from '../storage/contracts'
import { S3ObjectStorageAdapter } from '../storage/s3-adapter'
import type { RecoveryConfiguration } from './configuration'
import { recoveryObjectKey } from './object-policy'

const ageHeader = Buffer.from('age-encryption.org/v1\n')
const sha256 = (body: Uint8Array) => createHash('sha256').update(body).digest('hex')
type Replica = Pick<ObjectStorage, 'getObject' | 'putObject'>

export async function encryptHealthExport(json: string, recipient: string) {
  const child = spawn('age', ['--encrypt', '--recipient', recipient], {
    stdio: ['pipe', 'pipe', 'ignore'],
    timeout: 120_000,
  })
  const completed = new Promise<void>((resolve, reject) => {
    child.once('error', () => reject(new Error('Could not start health backup encryption')))
    child.once('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error('Health backup encryption failed'))
    })
  })
  child.stdin.on('error', () => child.kill())
  child.stdin.end(json)
  const [encrypted] = await Promise.all([buffer(child.stdout), completed])
  return encrypted
}

async function readVerifiedReplica(storage: Replica, key: string) {
  const object = await storage.getObject(key)
  const body = await buffer(object.body)
  const sha = sha256(body)
  if (!body.subarray(0, ageHeader.length).equals(ageHeader) || object.metadata.sha256 !== sha)
    throw new Error('Health backup ciphertext verification failed')
  return { body, sha }
}

export async function replicateHealthBackup(
  date: string,
  primary: Replica,
  offsite: Replica | undefined,
  createCiphertext: () => Promise<Buffer>,
  verifyLease: () => void = () => {},
) {
  const key = recoveryObjectKey(`health/health-${z.iso.date().parse(date)}.json.age`)
  const writeAndVerify = async (storage: Replica, body: Buffer, sha: string) => {
    verifyLease()
    await storage.putObject({
      key,
      body,
      cacheControl: 'private, no-store',
      contentType: 'application/octet-stream',
      metadata: { sha256: sha },
    })
    if ((await readVerifiedReplica(storage, key)).sha !== sha)
      throw new Error('Health backup replica read-back hash mismatch')
  }

  let artifact: { body: Buffer; sha: string }
  try {
    artifact = await readVerifiedReplica(primary, key)
  } catch (error: unknown) {
    if (!(error instanceof StorageObjectNotFoundError)) throw error
    const body = await createCiphertext()
    if (!body.subarray(0, ageHeader.length).equals(ageHeader))
      throw new Error('Health backup is missing the age ciphertext header')
    artifact = { body, sha: sha256(body) }
    await writeAndVerify(primary, body, artifact.sha)
  }

  if (offsite) await writeAndVerify(offsite, artifact.body, artifact.sha)
  return { status: 'completed' as const, objectKey: key, sha256: artifact.sha }
}

export async function executeHealthBackup(
  configuration: RecoveryConfiguration,
  date: string,
  verifyLease: () => void,
) {
  const primary = new S3ObjectStorageAdapter(configuration.primary)
  const offsite =
    configuration.replicaPolicy === 'dual'
      ? new S3ObjectStorageAdapter(configuration.offsite)
      : undefined
  try {
    return await replicateHealthBackup(
      date,
      primary,
      offsite,
      async () => {
        // Use the mounted pgBackRest socket. The export uses an existing
        // application role inside a read-only transaction to respect health RLS.
        const client = createDatabaseClient({
          applicationName: 'daily-health-backup',
          connectionString:
            'postgresql://tungchiahui@localhost/tungchiahui?host=%2Frun%2Fpostgresql',
          maxConnections: 1,
          queryTimeoutMilliseconds: 120_000,
        })
        try {
          const data = await readHealthExport(client)
          return await encryptHealthExport(`${JSON.stringify(data)}\n`, configuration.ageRecipient)
        } catch {
          throw new Error('Could not prepare the encrypted health export')
        } finally {
          await client.close()
        }
      },
      verifyLease,
    )
  } finally {
    primary.destroy()
    offsite?.destroy()
  }
}
