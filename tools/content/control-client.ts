import { createHash } from 'node:crypto'
import { z } from 'zod'
import { legacyContentAliases } from '../../src/content/legacy-aliases'

import { controlRequest } from '../control/client'

const sourceCommitSchema = z.string().regex(/^[a-f0-9]{40}$/)
const contentSyncResponseSchema = z.object({
  created: z.boolean(),
  job: z.object({ id: z.uuid(), jobType: z.literal('content_sync') }).passthrough(),
})

export async function createContentSync(sourceCommitInput: string, refreshAliases = false) {
  const sourceCommit = sourceCommitSchema.parse(sourceCommitInput)
  // The normal sync for this content SHA may already have run with the previous worker.
  const revision = refreshAliases
    ? `:aliases:${createHash('sha256').update(JSON.stringify(legacyContentAliases)).digest('hex')}`
    : ''
  return contentSyncResponseSchema.parse(
    await controlRequest('/api/ops/application-jobs', {
      body: { jobType: 'content_sync', payload: { sourceCommit } },
      idempotencyKey: `content-sync:${sourceCommit}${revision}`,
      method: 'POST',
      purpose: 'content-sync-create',
    }),
  )
}
