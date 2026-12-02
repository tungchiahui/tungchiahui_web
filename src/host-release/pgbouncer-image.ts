import { parse } from 'yaml'
import { z } from 'zod'
import { immutableImageSchema, releaseDigestSchema, releaseShaSchema } from './contracts'

export const pgbouncerReleaseImageSchema = z
  .object({
    image: immutableImageSchema,
    sha: releaseShaSchema,
  })
  .strict()

export const pgbouncerImagePlaceholder =
  '$' + '{TUNGCHIAHUI_PGBOUNCER_IMAGE:?patched immutable PgBouncer image is required}'

export function bindPgBouncerImage(source: string, reference: string): string {
  const image = immutableImageSchema.parse(reference)
  if (source.split(pgbouncerImagePlaceholder).length !== 2)
    throw new Error('Release topology must contain exactly one PgBouncer image placeholder')
  return source.replace(pgbouncerImagePlaceholder, image)
}

export function pgbouncerReferenceFromTopology(topology: string) {
  return z
    .object({
      services: z.object({ pgbouncer: z.object({ image: immutableImageSchema }) }),
    })
    .parse(parse(topology, { maxAliasCount: 50 }) as unknown).services.pgbouncer.image
}

export function mirroredPgBouncerReference(
  canonicalImage: string,
  canonicalRepository: string,
  mirrorRepository: string,
) {
  const [repository, digest] = canonicalImage.split('@')
  if (repository !== `${canonicalRepository}-pgbouncer`)
    throw new Error('PgBouncer must use the approved source repository')
  return `${mirrorRepository}-pgbouncer@${releaseDigestSchema.parse(digest)}`
}

export function replaceBoundPgBouncerImage(topology: string, reference: string) {
  const existing = pgbouncerReferenceFromTopology(topology)
  const replacement = immutableImageSchema.parse(reference)
  if (!existing.includes('@') || existing.split('@')[1] !== replacement.split('@')[1])
    throw new Error('PgBouncer mirror must use the same immutable digest')
  if (topology.split(existing).length !== 2)
    throw new Error('Release topology must contain one bound PgBouncer reference')
  return topology.replace(existing, replacement)
}
