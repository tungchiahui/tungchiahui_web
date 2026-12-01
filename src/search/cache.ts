import 'server-only'

import { unstable_cache } from 'next/cache'
import { z } from 'zod'

import { searchLocaleCacheTag } from '../web/cache-policy'
import { searchRequestSchema, searchResultSchema } from './contracts'
import { SearchIndexRepository } from './repository'

let repository: SearchIndexRepository | undefined

function getSearchRepository() {
  repository ??= new SearchIndexRepository(z.url().parse(process.env.DATABASE_URL))
  return repository
}

export async function readCachedSearch(input: unknown) {
  const request = searchRequestSchema.parse(input)
  // A previously cached snippet can outlive a public-to-private sync. Queries
  // that can return Blog or Wiki rows always use the current database policy.
  if (request.contentType !== 'project') return getSearchRepository().search(request)

  const cached = await unstable_cache(
    () => getSearchRepository().search(request),
    ['public-search', request.locale, request.contentType, request.query, String(request.limit)],
    { revalidate: false, tags: [searchLocaleCacheTag(request.locale)] },
  )()
  return Object.freeze(cached.map((result) => Object.freeze(searchResultSchema.parse(result))))
}
