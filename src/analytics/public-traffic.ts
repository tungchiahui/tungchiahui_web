import { z } from 'zod'

export const publicTrafficQuerySchema = z
  .array(
    z
      .string()
      .startsWith('/')
      .min(2)
      .max(500)
      .refine((value) => !value.includes('..') && !/[?#]/u.test(value)),
  )
  .min(1)
  .max(512)
  .transform((paths) => [...new Set(paths)].toSorted())

export const publicTrafficResponseSchema = z
  .object({
    averageVisitSeconds: z.number().finite().nonnegative(),
    bounceRate: z.number().finite().min(0).max(1),
    pageviews: z.number().int().nonnegative(),
    status: z.literal('available'),
    visits: z.number().int().nonnegative(),
  })
  .strict()

export type PublicTrafficResponse = Readonly<z.infer<typeof publicTrafficResponseSchema>>

export const listTrafficQuerySchema = z.union([
  z.strictObject({
    includePrivate: z.literal(true).optional(),
    wiki: z.string().regex(/^[a-f0-9]{64}$/u),
  }),
  z.strictObject({ includePrivate: z.literal(true).optional(), blog: z.literal(true) }),
])
export type ListTrafficQuery = z.infer<typeof listTrafficQuerySchema>

const countsSchema = publicTrafficResponseSchema.pick({ pageviews: true, visits: true })
export const listTrafficResponseSchema = z.strictObject({
  total: countsSchema,
  entries: z.record(z.uuid(), countsSchema),
})
export type ListTrafficResponse = z.infer<typeof listTrafficResponseSchema>

// Batches are strictly public. A session-scoped request retains the single-group contract.
export const wikiBatchSchema = z.strictObject({
  wikis: z
    .array(z.string().regex(/^[a-f0-9]{64}$/u))
    .min(1)
    .max(12)
    .refine((keys) => new Set(keys).size === keys.length),
})
