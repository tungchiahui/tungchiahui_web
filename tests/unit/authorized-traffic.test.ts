// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import { wikiTrafficKey } from '@/analytics/list-traffic'
import { publicUmamiConfig } from '@/analytics/umami-config'
import { POST } from '@/app/api/traffic/route'
import { legacyContentAliases, resolveContentAliases } from '@/content/legacy-aliases'
import { trafficPaths } from '@/web/content-compatibility'

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ unstable_cache: (load: unknown) => load }))
const session = vi.hoisted(() => ({ signedIn: false }))
const chapter = {
  id: crypto.randomUUID(),
  contentType: 'wiki',
  sourcePath: 'content/wiki/book/public.md',
  routePath: '/wiki/book/public',
  rawFrontmatter: {},
}
const hidden = {
  ...chapter,
  id: crypto.randomUUID(),
  sourcePath: 'content/wiki/book/hidden.md',
  routePath: '/wiki/book/hidden',
  rawFrontmatter: { visibility: 'private' },
}
const blog = {
  ...hidden,
  id: crypto.randomUUID(),
  contentType: 'blog',
  routePath: '/blog/hidden',
  sourcePath: 'content/posts/hidden.md',
}
vi.mock('@/server/cached-content', () => ({
  listCachedDocuments: async (type: string) => (type === 'wiki' ? [chapter] : []),
}))
vi.mock('@/server/private-articles', () => ({
  listPrivateArticles: async (type: string) =>
    session.signedIn ? [hidden, blog].filter((doc) => doc.contentType === type) : undefined,
}))

afterEach(() => {
  session.signedIn = false
  vi.unstubAllGlobals()
})

async function query(body: unknown) {
  const response = await POST(
    new Request('http://localhost/api/traffic', { method: 'POST', body: JSON.stringify(body) }),
  )
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  return response.json()
}

it('filters paths and mixed Wiki groups per session even on repeated requests', async () => {
  const rows = [
    chapter.routePath,
    `/zh-hk${hidden.routePath}`,
    blog.routePath,
    '/blog/unknown',
  ].map((name, i) => ({
    name,
    pageviews: 10 * (i + 1),
    visits: 5,
    totaltime: 30,
    bounces: 2,
  }))
  vi.stubGlobal('fetch', async (url: string | URL) =>
    Response.json(
      String(url).includes('/api/share/')
        ? { token: 'fixture', websiteId: publicUmamiConfig.websiteId }
        : rows,
    ),
  )
  const wiki = { wiki: wikiTrafficKey('book'), includePrivate: true }
  const paths = rows.map((row) => row.name)
  for (const signedIn of [false, true, false]) {
    session.signedIn = signedIn
    const batch = await query({ wikis: [wiki.wiki, wikiTrafficKey('unknown')] })
    expect(Object.keys(batch[wiki.wiki].entries)).toEqual([chapter.id])
    expect(batch[wikiTrafficKey('unknown')].total.pageviews).toBe(0)
    const result = await query(wiki)
    expect(result.total.pageviews).toBe(signedIn ? 30 : 10)
    expect(Object.keys(result.entries)).toEqual(signedIn ? [chapter.id, hidden.id] : [chapter.id])
    const blogs = await query({ blog: true, includePrivate: true })
    expect(Object.keys(blogs.entries)).toEqual(signedIn ? [blog.id] : [])
    expect((await query({ paths })).pageviews).toBe(signedIn ? 60 : 10)
    expect((await query({ paths: trafficPaths(hidden.routePath) })).pageviews).toBe(
      signedIn ? 20 : 0,
    )
  }
})

it('joins every C++ rename in both directions across all five paths', () => {
  const pairs = legacyContentAliases.filter((entry) =>
    entry.aliasPath.startsWith('/wiki/2023-10-05-cplusplus-jiao-xue/'),
  )
  expect(pairs).toHaveLength(46)
  expect(new Set(pairs.map((entry) => entry.canonicalRoute)).size).toBe(46)
  for (const { aliasPath, canonicalRoute } of pairs) {
    const paths = trafficPaths(canonicalRoute)
    expect(paths).toEqual(trafficPaths(aliasPath))
    expect(paths).toHaveLength(10)
    expect(paths).toContain(`/en-us${aliasPath}`)
  }
  expect(trafficPaths('/wiki/2023-10-05-cplusplus-jiao-xue/1150-static-guan-jian-zi')).toContain(
    '/wiki/2023-10-05-cplusplus-jiao-xue/1320-0100-static-guan-jian-zi',
  )
})

it('flattens successive renames and rejects conflicting or cyclic mappings', () => {
  const first = { aliasPath: '/blog/a', canonicalRoute: '/blog/b' }
  const second = { aliasPath: '/blog/b', canonicalRoute: '/blog/c' }
  expect(resolveContentAliases([first, second])).toEqual([
    { ...first, canonicalRoute: '/blog/c' },
    second,
  ])
  expect(() => resolveContentAliases([first, first])).toThrow('Duplicate')
  expect(() => resolveContentAliases([first, { ...second, canonicalRoute: '/blog/a' }])).toThrow(
    'Cyclic',
  )
})
