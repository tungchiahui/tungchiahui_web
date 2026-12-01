import 'server-only'

import { unstable_cache } from 'next/cache'
import { cookies } from 'next/headers'
import { cache } from 'react'
import {
  accountSessionCookieName,
  accountSessionTokenSchema,
} from '../control-plane/account-contracts'
import type { ContentType } from '../domain/persistence'
import type { AppLocale } from '../i18n/locales'
import { contentTypeCacheTag, routeCacheTag } from '../web/cache-policy'
import {
  getPublicContentRepository,
  parsePublicDocument,
  parsePublicDocumentSummaries,
} from './public-content'

async function readCachedProject(routePath: string, locale: AppLocale) {
  const cached = await unstable_cache(
    () => getPublicContentRepository().findByRoute(routePath, locale),
    ['public-document', locale, routePath],
    { revalidate: false, tags: [routeCacheTag(routePath)] },
  )()
  return cached === undefined ? undefined : parsePublicDocument(cached)
}

export const readArticleAccess = cache(async (routePath: string, locale: AppLocale) => {
  const repository = getPublicContentRepository()
  if (routePath.startsWith('/projects/')) {
    const document = await readCachedProject(routePath, locale)
    return document && ({ state: 'public', document } as const)
  }

  // Visibility is checked before every delivery, even while sync hooks retry.
  const document = await repository.findByRoute(routePath, locale)
  if (document) return { state: 'public', document } as const

  const sessions = (await cookies()).getAll(accountSessionCookieName)
  const session =
    sessions.length === 1 ? accountSessionTokenSchema.safeParse(sessions[0]?.value).data : undefined
  return repository.findRestrictedByRoute(routePath, locale, session)
})

export const listCachedDocuments = cache(async (contentType: ContentType, locale: AppLocale) => {
  const cached = await unstable_cache(
    () => getPublicContentRepository().list(contentType, locale),
    ['public-document-summaries-v2', locale, contentType],
    { revalidate: false, tags: [contentTypeCacheTag(contentType)] },
  )()
  const summaries = parsePublicDocumentSummaries(cached)
  if (contentType === 'project' || summaries.length === 0) return summaries
  const visibleIds = await getPublicContentRepository().visibleDocumentIds(
    summaries.map((summary) => summary.id),
  )
  return summaries.filter((summary) => visibleIds.has(summary.id))
})

export function readCachedOwnerDataset(datasetKey: 'tech_footprint' | 'weight_loss') {
  // Personal trackers are small, mutable datasets. Request-time reads across both
  // slots avoid a write committing while a stale indefinite cache remains visible.
  return getPublicContentRepository().readOwnerDataset(datasetKey)
}
