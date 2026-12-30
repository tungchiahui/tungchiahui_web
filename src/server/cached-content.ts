import 'server-only'

import { unstable_cache } from 'next/cache'
import { cache } from 'react'
import { legacyContentAliases } from '../content/legacy-aliases'
import type { ContentType } from '../domain/persistence'
import type { AppLocale } from '../i18n/locales'
import { contentTypeCacheTag, routeCacheTag } from '../web/cache-policy'
import {
  getPublicContentRepository,
  parsePublicDocument,
  parsePublicDocumentSummaries,
} from './public-content'

export const readContentVisibilityRevision = cache(() =>
  getPublicContentRepository().visibilityRevision(),
)

export const readCachedDocument = cache(async (routePath: string, locale: AppLocale) => {
  // An alias can be materialized or retargeted without a change to the article.
  // Keep request memoization but never retain an alias hit or miss across syncs.
  if (legacyContentAliases.some((alias) => alias.aliasPath === routePath)) {
    return getPublicContentRepository().findByRoute(routePath, locale)
  }
  const cached = await unstable_cache(
    () => getPublicContentRepository().findByRoute(routePath, locale),
    ['public-document', locale, routePath, await readContentVisibilityRevision()],
    { revalidate: false, tags: [routeCacheTag(routePath)] },
  )()
  return cached === undefined ? undefined : parsePublicDocument(cached)
})

export const listCachedDocuments = cache(async (contentType: ContentType, locale: AppLocale) => {
  const cached = await unstable_cache(
    () => getPublicContentRepository().list(contentType, locale),
    ['public-document-summaries-v2', locale, contentType, await readContentVisibilityRevision()],
    { revalidate: false, tags: [contentTypeCacheTag(contentType)] },
  )()
  return parsePublicDocumentSummaries(cached)
})

export function readCachedOwnerDataset(datasetKey: 'tech_footprint' | 'weight_loss') {
  // Personal trackers are small, mutable datasets. Request-time reads across both
  // slots avoid a write committing while a stale indefinite cache remains visible.
  return getPublicContentRepository().readOwnerDataset(datasetKey)
}
