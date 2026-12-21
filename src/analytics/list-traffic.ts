import { createHash } from 'node:crypto'
import type { PublicDocumentSummary } from '@/server/public-content'
import { trafficPaths, wikiDocumentKey } from '@/web/content-compatibility'
import type { PublicMetricRow } from './public-overview'
import { type ListTrafficQuery, listTrafficResponseSchema } from './public-traffic'

export function wikiTrafficKey(key: string) {
  return createHash('sha256').update(key).digest('hex')
}

export function publicListMembers(
  query: ListTrafficQuery,
  documents: readonly PublicDocumentSummary[],
) {
  if ('blog' in query) return documents.filter((document) => document.contentType === 'blog')
  const groups = Map.groupBy(
    documents.filter((document) => document.contentType === 'wiki'),
    wikiDocumentKey,
  )
  for (const [key, group] of groups) {
    if (wikiTrafficKey(key) === query.wiki) return group
  }
  return []
}

export function aggregateListTraffic(
  documents: readonly Pick<PublicDocumentSummary, 'id' | 'routePath'>[],
  rows: readonly Pick<PublicMetricRow, 'name' | 'pageviews' | 'visits'>[],
) {
  const entries = new Map<string, { pageviews: number; visits: number }>()
  const byPath = new Map<string, string>()
  for (const { id, routePath } of documents) {
    for (const path of trafficPaths(routePath)) byPath.set(path, id)
  }
  const total = { pageviews: 0, visits: 0 }
  for (const row of rows) {
    const id = byPath.get(row.name)
    if (!id || (!row.pageviews && !row.visits)) continue
    const counts = entries.get(id) ?? { pageviews: 0, visits: 0 }
    counts.pageviews += row.pageviews
    counts.visits += row.visits
    entries.set(id, counts)
    total.pageviews += row.pageviews
    total.visits += row.visits
  }
  return listTrafficResponseSchema.parse({ total, entries: Object.fromEntries(entries) })
}
