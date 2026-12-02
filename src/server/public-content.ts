import 'server-only'

import { z } from 'zod'
import { PublicContentRepository } from '../content/read-repository'

export * from '../content/read-repository'

let repository: PublicContentRepository | undefined

export function getPublicContentRepository() {
  repository ??= new PublicContentRepository(z.url().parse(process.env.DATABASE_URL))
  return repository
}
