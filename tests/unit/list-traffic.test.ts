import { describe, expect, it, vi } from 'vitest'
import { aggregateListTraffic, publicListMembers, wikiTrafficKey } from '@/analytics/list-traffic'
import { readMetricPages } from '@/analytics/metric-pages'
import { listTrafficQuerySchema, publicTrafficQuerySchema } from '@/analytics/public-traffic'
import type { PublicDocumentSummary } from '@/server/public-content'
import { trafficPaths } from '@/web/content-compatibility'

function summary(key: string, chapter: string): PublicDocumentSummary {
  return {
    id: crypto.randomUUID(),
    contentType: 'wiki',
    contentLocaleState: 'source',
    sourcePath: `content/wiki/${key}/${chapter}.md`,
    routePath: `/wiki/${key}/${chapter}`,
    rawFrontmatter: {},
    sourceHash: 'a'.repeat(64),
    sourceUpdatedAt: null,
    fallbackSegmentCount: 0,
    pendingSegmentCount: 0,
    translatedSegmentCount: 0,
    translationMemoryHits: 0,
    title: chapter,
  }
}

describe('public list traffic', () => {
  it.each([123, 136, 1000])('counts the overview and %i chapters without a path array', (count) => {
    const pages = Array.from({ length: count + 1 }, (_, index) =>
      summary('book', index === 0 ? 'index' : String(index)),
    )
    const query = listTrafficQuerySchema.parse({ wiki: wikiTrafficKey('book') })
    const members = publicListMembers(query, [...pages, summary('book-2', 'index')])
    const paths = members.flatMap((page) => trafficPaths(page.routePath))
    expect(paths.length).toBe((count + 1) * 5)
    expect(publicTrafficQuerySchema.safeParse(paths).success).toBe(false)
    const rows = paths.map((name) => ({ name, pageviews: 3, visits: 2 }))
    const response = aggregateListTraffic(members, [
      ...rows,
      { name: '/wiki/book/locked', pageviews: 75, visits: 12 },
    ])
    expect(response.total).toEqual({ pageviews: paths.length * 3, visits: paths.length * 2 })
    expect(Object.keys(response.entries)).toHaveLength(count + 1)
    for (const page of pages)
      expect(response.entries[page.id]).toEqual({ pageviews: 15, visits: 10 })
    expect(JSON.stringify(response)).not.toContain('/wiki/')
  })
  it('keeps legacy paths and locales, excludes other groups and omits empty entries', () => {
    const overview = {
      ...summary('linux', 'index'),
      routePath: '/wiki/2024-03-30-linux-jiao-cheng',
    }
    const other = summary('linux', 'child')
    const metrics = aggregateListTraffic(
      [overview, other],
      [
        { name: '/wiki/linux-tutorial', pageviews: 5, visits: 3 },
        { name: '/zh-hk/wiki/2024-03-30-linux-jiao-cheng', pageviews: 7, visits: 2 },
        { name: '/wiki/linux-tutorial-extra', pageviews: 38, visits: 9 },
      ],
    )
    expect(metrics.entries).toEqual({ [overview.id]: { pageviews: 12, visits: 5 } })
    expect(publicListMembers({ wiki: wikiTrafficKey('unknown') }, [overview])).toEqual([])
    expect(publicListMembers({ blog: true }, [overview])).toEqual([])
    expect(listTrafficQuerySchema.safeParse({ wiki: '../private' }).success).toBe(false)
    expect(listTrafficQuerySchema.safeParse({ blog: true, paths: ['/'] }).success).toBe(false)
  })
  it('checks the next Umami page, does not double count overlap and rejects stalled pagination', async () => {
    const row = { name: '/wiki/end', pageviews: 3, visits: 2, bounces: 0, totaltime: 2 }
    const page = Array.from({ length: 5000 }, (_, i) => ({ ...row, name: `/wiki/${i}` }))
    const fetchPage = vi.fn().mockResolvedValueOnce(page).mockResolvedValueOnce([page[4999], row])
    const rows = await readMetricPages(fetchPage)
    expect(rows).toHaveLength(5001)
    expect(rows.at(-1)?.name).toBe(row.name)
    expect(fetchPage).toHaveBeenLastCalledWith(5000, 5000)
    await expect(readMetricPages(async () => page)).rejects.toThrow('pagination')
  })
})
