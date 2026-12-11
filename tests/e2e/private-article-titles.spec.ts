import { lockedArticleFixtures, lockedWikiChapters } from '../fixtures/locked-articles'
import { expect, test } from './fixtures'

test('pins locked titles on both lists and sorts readable articles after sign-in', async ({
  page,
}) => {
  test.setTimeout(60_000)
  for (const article of lockedArticleFixtures) {
    await page.goto(`/${article.type}`, { waitUntil: 'domcontentloaded' })
    const listSelector = article.type === 'blog' ? '.blog-journal-grid' : '.wiki-document-list'
    const list = page.locator(listSelector)
    const locked = list.locator(`[data-locked-article="${article.type}"]`)
    const header = locked.locator(article.type === 'blog' ? '.blog-locked-entry' : 'summary')
    await expect(header.getByText(article.title, { exact: true })).toBeVisible()
    await expect(header.locator('.locked-article-badge')).toHaveText('登录后可见')
    await expect(header.locator('time')).toHaveText(article.date)
    await expect(locked.locator('a, p')).toHaveCount(0)
    const publicRow = list
      .locator(
        article.type === 'blog' ? 'li:not([data-locked-article])' : '[data-wiki-document="index"]',
      )
      .first()
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 })
      const lockedBox = await locked.boundingBox()
      const publicBox = await publicRow.boundingBox()
      expect(lockedBox?.width).toBe(publicBox?.width)
      expect(lockedBox?.height).toBeGreaterThanOrEqual(article.type === 'blog' ? 116 : 76)
    }
    expect(
      await list.evaluate((element) =>
        element.firstElementChild?.hasAttribute('data-locked-article'),
      ),
    ).toBe(true)
    const html = await (await page.request.get(`/${article.type}`)).text()
    expect(html).toContain(article.title)
    expect(html).not.toContain(article.route)
    expect(html).not.toContain(article.body)
    expect((await page.request.get(article.route)).status()).toBe(404)
    if (article.type === 'wiki') {
      await expect(header.getByText('展开', { exact: true })).toBeVisible()
      await header.click()
      await expect(header.getByText('收起', { exact: true })).toBeVisible()
      const chapterRows = locked.locator('.wiki-locked-chapter')
      await expect(chapterRows).toHaveCount(3)
      await expect(locked.locator('.wiki-document-chapters time')).toHaveCount(0)
      for (const [index, chapter] of lockedWikiChapters.entries()) {
        const row = chapterRows.nth(index + 1)
        await expect(row.getByText(chapter.title, { exact: true })).toBeVisible()
        await expect(row.locator('.wiki-chapter-number')).toHaveText(index === 0 ? '1' : '1.1')
        await expect(row.locator('.locked-article-badge')).toHaveText('登录后可见')
        expect(html).not.toContain(chapter.route)
        expect(html).not.toContain(chapter.sourcePath)
        expect(html).not.toContain(chapter.body)
        expect((await page.request.get(chapter.route)).status()).toBe(404)
      }
    }
  }
  const sitemap = await (await page.request.get('/sitemap.xml')).text()
  for (const article of [...lockedArticleFixtures, ...lockedWikiChapters])
    expect(sitemap).not.toContain(article.route)

  await page.setViewportSize({ width: 1280, height: 900 })
  const session = await page.request.post('/api/ops/auth/session', {
    headers: { origin: new URL(page.url()).origin },
    data: { username: 'owner', password: 'local-only-owner-password' },
  })
  expect(session.ok()).toBe(true)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(page.locator('[data-locked-article]')).toBeHidden()

  const wiki = lockedArticleFixtures[1]
  const wikiCards = page.locator('[data-wiki-document="index"]')
  const wikiCard = wikiCards.filter({ hasText: wiki.title })
  await expect(wikiCard.locator('summary')).toContainText(wiki.title)
  const wikiDates = await wikiCards.locator('summary time').allTextContents()
  expect(wikiDates[0]).not.toBe('2000-01-01')
  expect(wikiDates).toEqual(wikiDates.toSorted().reverse())
  await wikiCard.locator('summary').click()
  await expect(wikiCard.getByRole('link', { name: /Locked nested checklist/ })).toBeVisible()

  await wikiCard.getByRole('link', { name: /文档首页/ }).click()
  await expect(page.getByText(wiki.body)).toBeVisible()

  const blog = lockedArticleFixtures[0]
  await page.goto('/blog', { waitUntil: 'domcontentloaded' })
  await expect(page.locator('[data-locked-article]')).toBeHidden()
  const blogLink = page.getByRole('link', { name: new RegExp(blog.title) })
  await expect(blogLink).toBeVisible()
  const blogDates = await page.locator('.blog-journal-grid time').allTextContents()
  expect(blogDates[0]).not.toBe('2000-01-01')
  expect(blogDates).toEqual(blogDates.toSorted().reverse())
  await blogLink.click()
  await expect(page.getByText(blog.body)).toBeVisible()
})

for (const article of lockedArticleFixtures) {
  test(`opens the locked homepage ${article.type} article after account sign-in`, async ({
    page,
  }) => {
    await page.goto('/zh-cn')
    const preview = page.locator(`[data-home-locked-article="${article.type}"]`)
    const locked = preview.getByText(article.title, { exact: true })
    await expect(locked).toBeVisible()
    const html = await (await page.request.get('/zh-cn')).text()
    expect(html).toContain(article.title)
    expect(html).not.toContain(article.route)
    expect(html).not.toContain(article.body)
    await expect(
      page.locator('.home-latest-panel a[data-content-card="blog"]').first(),
    ).toBeVisible()
    await locked.click()
    const dialog = page.getByRole('dialog', { name: '登录' })
    await expect(dialog).toBeVisible()
    await dialog.getByLabel('用户名').fill('owner')
    await dialog.getByLabel('密码', { exact: true }).fill('local-only-owner-password')
    await dialog.getByRole('button', { name: '登录', exact: true }).click()
    await expect(page).toHaveURL(`/zh-cn${article.route}`, { timeout: 15_000 })
    await expect(page.getByText(article.body)).toBeVisible()
  })
}
