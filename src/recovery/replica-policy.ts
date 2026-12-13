import { z } from 'zod'

export const backupReplicaPolicySchema = z.enum(['dual', 'primary-only']).default('dual')

export type BackupReplicaPolicy = z.infer<typeof backupReplicaPolicySchema>

export function hasVerifiedBackupReplicas(
  backup: Readonly<{
    valid: boolean
    primaryReplicaStatus: string
    offsiteReplicaStatus: string
  }>,
  policy: BackupReplicaPolicy,
) {
  return (
    backup.valid &&
    backup.primaryReplicaStatus === 'fresh' &&
    (policy === 'primary-only' || backup.offsiteReplicaStatus === 'fresh')
  )
}
