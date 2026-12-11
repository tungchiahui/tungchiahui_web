import { sql } from 'drizzle-orm'
import { prepareContentSnapshot } from '../../src/content/markdown'
import { createDatabaseClient } from '../../src/database/client'
import { documents } from '../../src/database/schema'

export const lockedArticleFixtures = [
  {
    type: 'blog',
    date: '2000-01-01',
    title: 'Locked Blog fixture',
    sourcePath: 'content/posts/2000-01-01-access-fixture.md',
    route: '/blog/2000-01-01-access-fixture',
    body: 'SYNTHETIC_BLOG_BODY_MARKER',
  },
  {
    type: 'wiki',
    date: '2000-01-01',
    title: 'Locked Wiki fixture',
    sourcePath: 'content/wiki/2000-01-01-access-fixture/index.md',
    route: '/wiki/2000-01-01-access-fixture',
    body: 'SYNTHETIC_WIKI_BODY_MARKER',
  },
] as const

export const lockedWikiChapters = [
  {
    title: 'Locked chapter overview',
    sourcePath: 'content/wiki/2000-01-01-access-fixture/0010-checks.md',
    route: '/wiki/2000-01-01-access-fixture/0010-checks',
    date: '2000-01-02',
    body: 'SYNTHETIC_PRIVATE_CHAPTER_MARKER',
  },
  {
    title: 'Locked nested checklist',
    sourcePath: 'content/wiki/2000-01-01-access-fixture/0010-0020-checklist.md',
    route: '/wiki/2000-01-01-access-fixture/0010-0020-checklist',
    date: '2000-01-03',
    body: 'SYNTHETIC_PRIVATE_SUBCHAPTER_MARKER',
  },
] as const

export async function seedLockedArticleFixtures(connectionString: string) {
  const client = createDatabaseClient({
    connectionString,
    applicationName: 'locked-article-test',
    maxConnections: 1,
  })
  try {
    const snapshot = prepareContentSnapshot({
      sourceCommit: 'f'.repeat(40),
      files: [...lockedArticleFixtures, ...lockedWikiChapters].map(
        ({ sourcePath, title, body, date }) => ({
          path: sourcePath,
          contents: `---\ntitle: ${title}\ndate: "${date}"\nvisibility: private\n---\n\n${body}\n`,
        }),
      ),
    })
    await client.database.transaction(async (transaction) => {
      await transaction.execute(sql`SET LOCAL ROLE site_content_worker`)
      await transaction
        .insert(documents)
        .values([...snapshot.documents])
        .onConflictDoNothing()
    })
  } finally {
    await client.close()
  }
}
