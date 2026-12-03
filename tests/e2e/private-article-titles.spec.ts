import { lockedArticleFixtures } from '../fixtures/locked-articles'
import { expect, test } from './fixtures'

test('pins locked titles on both lists and sorts readable articles after sign-in', async ({
  page,
}) => {
  for (const article of lockedArticleFixtures) {
    await page.goto(`/${article.type}`)
    const locked = page.getByRole('region', { name: '私有文章' })
    await expect(locked.getByText(article.title)).toBeVisible()
    await expect(locked.getByText('登录后可见')).toBeVisible()
    await expect(locked.getByRole('link')).toHaveCount(0)
    const listSelector = article.type === 'blog' ? '.blog-journal-grid' : '.wiki-document-list'
    expect(
      await locked.evaluate((element, selector) => {
        const list = document.querySelector(selector)
        return (
          list !== null &&
          Boolean(element.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING)
        )
      }, listSelector),
    ).toBe(true)
    const html = await (await page.request.get(`/${article.type}`)).text()
    expect(html).toContain(article.title)
    expect(html).not.toContain(article.route)
    expect(html).not.toContain(article.body)
    expect((await page.request.get(article.route)).status()).toBe(404)
  }
  const sitemap = await (await page.request.get('/sitemap.xml')).text()
  for (const article of lockedArticleFixtures) expect(sitemap).not.toContain(article.route)

  const login = page.getByRole('button', { name: '登录', exact: true })
  await login.click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('用户名').fill('owner')
  await dialog.getByLabel('密码', { exact: true }).fill('local-only-owner-password')
  await dialog.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page.getByRole('region', { name: '私有文章' })).toBeHidden()

  const wiki = lockedArticleFixtures[1]
  const wikiCards = page.locator('[data-wiki-document="index"]')
  const wikiCard = wikiCards.filter({ hasText: wiki.title })
  await expect(wikiCard.locator('summary')).toContainText(wiki.title)
  const wikiDates = await wikiCards.locator('summary time').allTextContents()
  expect(wikiDates[0]).not.toBe('2000-01-01')
  expect(wikiDates).toEqual(wikiDates.toSorted().reverse())
  await wikiCard.locator('summary').click()
  await wikiCard.getByRole('link', { name: /文档首页/ }).click()
  await expect(page.getByText(wiki.body)).toBeVisible()

  const blog = lockedArticleFixtures[0]
  await page.goto('/blog')
  await expect(page.getByRole('region', { name: '私有文章' })).toBeHidden()
  const blogLink = page.getByRole('link', { name: new RegExp(blog.title) })
  await expect(blogLink).toBeVisible()
  const blogDates = await page.locator('.blog-journal-grid time').allTextContents()
  expect(blogDates[0]).not.toBe('2000-01-01')
  expect(blogDates).toEqual(blogDates.toSorted().reverse())
  await blogLink.click()
  await expect(page.getByText(blog.body)).toBeVisible()
})
