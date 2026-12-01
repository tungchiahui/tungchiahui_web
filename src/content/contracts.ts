import { z } from 'zod'

import { contentTypeSchema, sourceCommitSchema } from '../domain/persistence'

export const contentVisibilitySchema = z.enum(['public', 'private'])

export const contentSourcePathSchema = z
  .string()
  .min(1)
  .refine(
    (path) =>
      /^content\/posts\/[^/]+\.md$/.test(path) ||
      /^content\/wiki\/[^/]+\/(?:[^/]+\/)*[^/]+\.md$/.test(path) ||
      /^content\/projects\/[a-z0-9]+(?:-[a-z0-9]+)*\.md$/.test(path),
    'Expected a canonical Blog, Wiki or Project Markdown path',
  )

export const contentSourceFileSchema = z.object({
  path: contentSourcePathSchema,
  contents: z.string().min(1),
})

export const contentSnapshotSchema = z.object({
  sourceCommit: sourceCommitSchema,
  files: z.array(contentSourceFileSchema),
  memoryFiles: z
    .array(z.object({ path: z.string().min(1), contents: z.string().max(16_000_000) }))
    .default([]),
  filesFetched: z.number().int().nonnegative().optional(),
  ancestorCommit: sourceCommitSchema.optional(),
})

export const preparedContentDocumentSchema = z.object({
  contentType: contentTypeSchema,
  sourcePath: contentSourcePathSchema,
  sourceCommit: sourceCommitSchema,
  title: z.string().trim().min(1),
  rawFrontmatter: z.record(z.string(), z.json()),
  rawMarkdown: z.string().min(1),
  sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
  routePath: z.string().startsWith('/').min(2),
  sourceUpdatedAt: z.date().nullable(),
})

export type ContentSnapshot = z.input<typeof contentSnapshotSchema>
export type PreparedContentDocument = z.infer<typeof preparedContentDocumentSchema>

export interface ReadonlyContentSource {
  fetchSnapshot(sourceCommit: string): Promise<ContentSnapshot>
}
