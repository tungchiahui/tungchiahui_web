import { sql } from 'drizzle-orm'
import { prepareContentSnapshot } from '../../src/content/markdown'
import { createDatabaseClient } from '../../src/database/client'
import { documents } from '../../src/database/schema'

export const lockedArticleFixtures = [
  {
    type: 'blog',
    title: 'Locked Blog fixture',
    sourcePath: 'content/posts/2000-01-01-access-fixture.md',
    route: '/blog/2000-01-01-access-fixture',
    body: 'SYNTHETIC_BLOG_BODY_MARKER',
  },
  {
    type: 'wiki',
    title: 'Locked Wiki fixture',
    sourcePath: 'content/wiki/2000-01-01-access-fixture/index.md',
    route: '/wiki/2000-01-01-access-fixture',
    body: 'SYNTHETIC_WIKI_BODY_MARKER',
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
      files: lockedArticleFixtures.map(({ sourcePath, title, body }) => ({
        path: sourcePath,
        contents: `---\ntitle: ${title}\nvisibility: private\n---\n\n${body}\n`,
      })),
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
