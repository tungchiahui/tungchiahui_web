import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { Client } from 'pg'
import { z } from 'zod'
import { AccountSessionRepository } from '../../src/control-plane/account-sessions'
import { ownerDigest } from '../../src/control-plane/owner-password'
import { locales } from '../../src/i18n/locales'
import { SearchIndexRepository } from '../../src/search/repository'

const blogRoute = '/blog/visibility-contract'
const blogAlias = '/blog/visibility-contract-alias'
const wikiRoute = '/wiki/visibility-contract'
const wikiChapter = `${wikiRoute}/chapter`
const blogMarker = 'VisibilityBlogBodyMarker'
const wikiMarker = 'VisibilityWikiBodyMarker'
const wikiTitle = 'Restricted wiki chapter fixture'

export async function verifyContentVisibility(connectionString: string, siteBaseUrl: URL) {
  const db = new Client({ connectionString })
  await db.connect()
  const index = new SearchIndexRepository(connectionString)
  const sessions = new AccountSessionRepository(connectionString)
  const accountIds: string[] = []
  const documentIds: string[] = []

  async function addDocument(
    type: 'blog' | 'wiki',
    path: string,
    route: string,
    title: string,
    body: string,
  ) {
    const frontmatter = { title }
    const markdown = `---\ntitle: ${title}\n---\n\n${body}\n`
    const { rows } = await db.query(
      `INSERT INTO app.documents (content_type, source_path, title, route_path, raw_frontmatter,
         raw_markdown, source_hash, source_commit, source_updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now()) RETURNING id`,
      [
        type,
        path,
        title,
        route,
        frontmatter,
        markdown,
        createHash('sha256').update(markdown).digest('hex'),
        'c'.repeat(40),
      ],
    )
    const id = z.object({ id: z.uuid() }).parse(rows[0]).id
    documentIds.push(id)
    return id
  }

  async function addAccount(role: 'owner' | 'user') {
    const credential = 'fixture-password-hash'
    const { rows } = await db.query(
      'INSERT INTO app.accounts (username, role, password_hash) VALUES ($1, $2, $3) RETURNING id',
      [`visibility-test-${role}`, role, credential],
    )
    const id = z.object({ id: z.uuid() }).parse(rows[0]).id
    accountIds.push(id)
    return sessions.createSession(id, credential)
  }

  async function read(path: string, headers: HeadersInit = {}) {
    const response = await fetch(new URL(path, siteBaseUrl), {
      headers,
      signal: AbortSignal.timeout(30_000),
    })
    assert.equal(response.status, 200, path)
    return { body: await response.text(), headers: response.headers }
  }

  try {
    const blog = await addDocument(
      'blog',
      'content/posts/VisibilityContract.md',
      blogRoute,
      'Restricted blog fixture',
      blogMarker,
    )
    const chapter = await addDocument(
      'wiki',
      'content/wiki/VisibilityContract/Chapter.md',
      wikiChapter,
      wikiTitle,
      wikiMarker,
    )
    await addDocument(
      'wiki',
      'content/wiki/VisibilityContract/index.md',
      wikiRoute,
      'Public wiki index fixture',
      'VisibilityPublicIndexMarker',
    )
    await db.query(
      "INSERT INTO app.content_aliases (alias_path, document_id, approval_reference) VALUES ($1, $2, 'test')",
      [blogAlias, blog],
    )
    await index.refreshDocuments(documentIds)
    for (const [path, marker] of [
      [blogAlias, blogMarker],
      [wikiChapter, wikiMarker],
    ] as const) {
      assert.ok((await read(path)).body.includes(marker), path)
    }
    assert.ok((await read('/sitemap.xml')).body.includes(wikiChapter))
    await read('/wiki')
    const search = `/api/search?locale=zh-cn&q=${wikiMarker}`
    assert.ok((await read(search)).body.includes(wikiChapter))

    // Emulate a committed ingestion while the search and cache hooks are delayed.
    await db.query(
      `UPDATE app.documents SET raw_frontmatter = raw_frontmatter || '{"visibility":"private"}'::jsonb
        WHERE id = ANY($1::uuid[])`,
      [[blog, chapter]],
    )
    for (const prefix of ['', ...locales.map((locale) => `/${locale}`)]) {
      for (const [path, marker] of [
        [blogAlias, blogMarker],
        [wikiChapter, wikiMarker],
      ] as const) {
        const reply = await read(`${prefix}${path}`)
        assert.ok(reply.body.includes('data-article-locked'), path)
        assert.ok(!reply.body.includes(marker), path)
        assert.match(reply.headers.get('cache-control') ?? '', /no-store/)
      }
    }
    const rsc = await read(`${wikiChapter}?_rsc=visibility`, { RSC: '1' })
    assert.ok(!rsc.body.includes(wikiMarker))
    assert.ok(!rsc.body.includes(wikiTitle))
    assert.ok(!(await read(search)).body.includes(wikiChapter))
    assert.ok(!(await read('/sitemap.xml')).body.includes(wikiChapter))
    assert.ok(!(await read('/wiki')).body.includes(wikiTitle))
    assert.ok((await read(wikiRoute)).body.includes('VisibilityPublicIndexMarker'))

    const reader = await addAccount('user')
    assert.ok(
      (await read(blogAlias, { cookie: `site_session=${reader}` })).body.includes(
        'data-article-locked',
      ),
    )
    const owner = await addAccount('owner')
    const ownerHeaders = { cookie: `site_session=${owner}` }
    assert.ok((await read(blogAlias, ownerHeaders)).body.includes(blogMarker))
    assert.ok((await read(`/en-us${wikiChapter}`, ownerHeaders)).body.includes(wikiMarker))
    assert.ok(!(await read(blogAlias)).body.includes(blogMarker))
    await db.query('UPDATE account_auth.sessions SET expires_at = now() WHERE token_hash = $1', [
      ownerDigest(owner),
    ])
    assert.ok(!(await read(blogAlias, ownerHeaders)).body.includes(blogMarker))

    await index.refreshDocuments([blog, chapter])
    const projections = await db.query(
      'SELECT 1 FROM app.search_documents WHERE document_id = ANY($1::uuid[])',
      [[blog, chapter]],
    )
    assert.equal(projections.rowCount, 0)
    await db.query(
      `UPDATE app.documents SET raw_frontmatter = raw_frontmatter - 'visibility'
        WHERE id = ANY($1::uuid[])`,
      [[blog, chapter]],
    )
    await index.refreshDocuments([blog, chapter])
    assert.ok((await read(blogAlias)).body.includes(blogMarker))
    assert.ok((await read(search)).body.includes(wikiChapter))
    console.log('Blog and Wiki visibility, owner sessions, cache and search boundaries: PASS')
  } finally {
    await db.query('DELETE FROM app.documents WHERE id = ANY($1::uuid[])', [documentIds])
    await db.query('DELETE FROM app.accounts WHERE id = ANY($1::uuid[])', [accountIds])
    await Promise.all([db.end(), index.close(), sessions.close()])
  }
}
