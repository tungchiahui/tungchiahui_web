import { z } from 'zod'

import type { ContentChange } from '../content/hooks'
import type { ContentType, Locale } from '../domain/persistence'
import { locales } from '../i18n/locales'
import { localeSwitchPath } from './routes'

export const publicContentCachePolicy = Object.freeze({
  invalidation: 'exact-path-and-shared-index-tags',
  key: 'content type, canonical route path, source hash',
  owner: 'Next.js web application',
  ttl: null,
})

export const publicSearchCachePolicy = Object.freeze({
  edgeAndOpenResty: 'no-store',
  invalidation: 'exact-locale-tag-after-transactional-search-projection-refresh',
  key: 'visibility revision, normalized popular query, locale, content type, first-page limit',
  owner: 'Next.js web application',
  ttl: null,
})

const routeSchema = z.string().startsWith('/').min(2)

export function routeCacheTag(routePath: string) {
  return `content:route:${routeSchema.parse(routePath)}`
}

export function contentTypeCacheTag(contentType: ContentType) {
  return `content:list:${contentType}`
}

export function searchLocaleCacheTag(locale: Locale) {
  return `search:locale:${locale}`
}

export function affectedPublicPaths(changes: readonly ContentChange[]) {
  const paths = new Set<string>(['/', ...locales.map((locale) => localeSwitchPath('/', locale))])
  for (const change of changes) {
    const routePaths = [change.routePath, change.previousRoutePath].filter(
      (value): value is string => value !== undefined,
    )
    for (const routePath of routePaths) {
      const validated = routeSchema.parse(routePath)
      paths.add(validated)
      for (const locale of locales) paths.add(localeSwitchPath(validated, locale))
      const section = validated.startsWith('/projects/')
        ? '/projects'
        : validated.startsWith('/blog/')
          ? '/blog'
          : '/wiki'
      paths.add(section)
      if (section === '/projects') {
        paths.add('/cv')
        for (const locale of locales) paths.add(localeSwitchPath('/cv', locale))
      }
      for (const locale of locales) paths.add(localeSwitchPath(section, locale))
    }
  }
  return [...paths].toSorted()
}
