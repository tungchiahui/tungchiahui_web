import { describe, expect, it } from 'vitest'
import { parseFrontmatter } from '@/content/markdown'
import type { PublicDocumentSummary } from '@/server/public-content'
import { needsReview, relatedDocuments, timelineDate } from '@/web/reading'
import { blogFeed } from '@/web/rss'

function fixture(
  routePath: string,
  title: string,
  rawFrontmatter: PublicDocumentSummary['rawFrontmatter'] = {},
): PublicDocumentSummary {
  return {
    routePath,
    title,
    rawFrontmatter,
    id: routePath,
    sourcePath: 'content/posts/example.md',
    sourceUpdatedAt: null,
    contentType: routePath.startsWith('/wiki') ? 'wiki' : 'blog',
    contentLocaleState: 'source',
    pendingSegmentCount: 0,
    translatedSegmentCount: 0,
    fallbackSegmentCount: 0,
    translationMemoryHits: 0,
    sourceHash: 'a'.repeat(64),
  }
}
describe('reader discovery', () => {
  it('validates optional author fields and uses an explicit review date', () => {
    const yaml =
      '---\ntitle: ROS2\nreading:\n  verified: 2025-02-28\n  environment: [Ubuntu 24.04, ROS2 Jazzy]\n  related: [/wiki/nav]\n---\n'
    expect(parseFrontmatter(yaml).reading?.environment).toContain('ROS2 Jazzy')
    expect(() => parseFrontmatter(yaml.replace('2025-02-28', '2025-02-29'))).toThrow()
    expect(() => parseFrontmatter(yaml.replace('/wiki/nav', '//external.example'))).toThrow()
    expect(needsReview('2025-02-28', new Date('2026-02-28'))).toBe(false)
    expect(needsReview('2025-02-28', new Date('2026-03-01'))).toBe(true)
    expect(needsReview(undefined)).toBe(false)
    expect(
      timelineDate(fixture('/projects/test', 'test', { projectPeriod: '2023-01/present' })),
    ).toBe('2023-01')
  })
  it('finds references both ways and matches shared topics without adding private data', () => {
    const a = fixture('/blog/a', 'ROS2导航', { reading: { related: ['/wiki/b', '/wiki/private'] } })
    const b = fixture('/wiki/b', 'Devices')
    const c = fixture('/wiki/c', 'ros2')
    const hidden = fixture('/wiki/private', 'ROS2', { visibility: 'private' })
    const preview = fixture('/projects/p', 'ROS2', { projectPreview: true })
    const docs = [a, c, hidden, preview, b]
    expect(relatedDocuments(a, docs).map((item) => item.doc.id)).toEqual([b.id, c.id])
    expect(relatedDocuments(b, docs)[0]?.backlink).toBe(true)
  })
  it('publishes only public blogs, in newest-first order with escaped XML and locale links', () => {
    const rss = blogFeed(new URL('https://example.org'), 'zh-hk', 'A & B', 'feed', [
      fixture('/blog/old', 'old'),
      fixture('/wiki/b', 'wiki'),
      fixture('/blog/secret', 'secret', { visibility: 'private' }),
      fixture('/blog/new', '<new>', { date: '2025-02-28' }),
    ])
    expect(rss).not.toContain('secret')
    expect(rss).not.toContain('/wiki/')
    expect(rss).toContain('A &amp; B')
    expect(rss).toContain('/zh-hk/blog/new')
    expect(rss.indexOf('&lt;new&gt;')).toBeLessThan(rss.indexOf('old'))
    expect(
      new DOMParser().parseFromString(rss, 'application/xml').querySelectorAll('item'),
    ).toHaveLength(2)
  })
})
