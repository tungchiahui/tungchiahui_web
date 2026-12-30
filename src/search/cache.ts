import 'server-only'

import { unstable_cache } from 'next/cache'
import { z } from 'zod'

import { readContentVisibilityRevision } from '../server/cached-content'
import { searchLocaleCacheTag } from '../web/cache-policy'
import { cacheableSearch, searchRequestSchema, searchResultSchema } from './contracts'
import { SearchIndexRepository } from './repository'

let repository: SearchIndexRepository | undefined

function getSearchRepository() {
  repository ??= new SearchIndexRepository(z.url().parse(process.env.DATABASE_URL))
  return repository
}

export async function readCachedSearch(input: unknown) {
  const request = searchRequestSchema.parse(input)
  // Keep arbitrary quick-search prefixes, deep pages and custom limits out of the shared tmpfs.
  if (!cacheableSearch(request)) return getSearchRepository().search(request)
  const cached = await unstable_cache(
    () => getSearchRepository().search(request),
    [
      'public-search',
      await readContentVisibilityRevision(),
      request.locale,
      request.contentType ?? 'all',
      request.query,
      String(request.limit),
    ],
    { revalidate: false, tags: [searchLocaleCacheTag(request.locale)] },
  )()
  return Object.freeze(cached.map((result) => Object.freeze(searchResultSchema.parse(result))))
}
