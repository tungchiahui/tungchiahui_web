import { z } from 'zod'

const labels = z.array(z.string().trim().min(1).max(60)).max(12)

export const readingSchema = z.strictObject({
  environment: labels.optional(),
  verified: z.iso.date().optional(),
  topics: labels.optional(),
  related: z
    .array(
      z
        .string()
        .max(512)
        .regex(/^\/(?:wiki|blog|projects)\/[^?#\s]+$/u),
    )
    .max(12)
    .optional(),
})
