import { z } from 'zod'

const publicUrlSchema = z.url().refine((value) => new URL(value).protocol === 'https:', {
  message: 'Project resources must use HTTPS',
})

export const projectPeriodSchema = z
  .string()
  .regex(/^\d{4}-(?:0[1-9]|1[0-2])\/(?:\d{4}-(?:0[1-9]|1[0-2])|present)$/u)
  .refine((value) => value.endsWith('/present') || value.slice(0, 7) <= value.slice(8), {
    message: 'Project end month must be on or after its start month',
  })
const projectStatusSchema = z.enum(['completed', 'ongoing', 'archived'])

// Prose stays in Markdown so every view uses the same block translation memory.
// These optional fields only control presentation or identify external resources.
export const projectMetadataSchema = z
  .object({
    cover: publicUrlSchema.optional(),
    featured: z.boolean().default(false),
    order: z.number().int().min(0).max(10_000).default(100),
    status: projectStatusSchema.default('completed'),
    tags: z.array(z.string().trim().min(1).max(40)).max(12).default([]),
    code: publicUrlSchema.optional(),
    demo: publicUrlSchema.optional(),
    video: publicUrlSchema.optional(),
  })
  .strict()

export type ProjectMetadata = Readonly<z.infer<typeof projectMetadataSchema>>

const projectSourceFields = projectMetadataSchema.extend({
  period: projectPeriodSchema.optional(),
  status: projectStatusSchema.optional(),
})

export const projectSourceMetadataSchema = z
  .preprocess((input) => {
    if (input === null || typeof input !== 'object' || Array.isArray(input)) return input
    return Object.fromEntries(
      Object.entries(input).filter(
        ([key, value]) => value !== null || !Object.hasOwn(projectSourceFields.shape, key),
      ),
    )
  }, projectSourceFields)
  .transform(({ status, ...metadata }) => ({
    ...metadata,
    status: status ?? (metadata.period?.endsWith('/present') ? 'ongoing' : 'completed'),
  }))

export function isProjectPreview(frontmatter: Readonly<Record<string, unknown>>) {
  return frontmatter.projectPreview === true
}

export function projectPreviewAnchor(routePath: string) {
  return `project-${routePath.slice('/projects/'.length)}`
}
