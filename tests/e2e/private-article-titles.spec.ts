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
    expect(html).not.toContain('dayChanged')
    expect(html).not.toContain('weightMilestones')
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
  const guessed = await page.request.post('/api/traffic', {
    data: {
      paths: [...lockedArticleFixtures, ...lockedWikiChapters].map((article) => article.route),
    },
  })
  expect(guessed.status()).toBe(200)
  expect(await guessed.json()).toMatchObject({ pageviews: 0, visits: 0 })
  expect(guessed.headers()['cache-control']).toContain('private')

  const counts = { pageviews: 31, visits: 20 }
  await page.route('**/api/traffic', async (route) => {
    const body = route.request().postDataJSON()
    if (body.paths)
      return route.fulfill({
        json: { ...counts, status: 'available', averageVisitSeconds: 20, bounceRate: 0.5 },
      })
    if (!body.includePrivate)
      return route.fulfill({ json: { total: { pageviews: 0, visits: 0 }, entries: {} } })
    const selector = body.blog
      ? 'a[data-content-card="blog"]'
      : `#wiki-${body.wiki} a[data-reading-id]`
    const ids = await page
      .locator(selector)
      .evaluateAll((links) => links.map((link) => link.getAttribute('data-reading-id')))
    return route.fulfill({
      json: {
        total: { pageviews: 93, visits: 60 },
        entries: Object.fromEntries(ids.map((id) => [id, counts])),
      },
    })
  })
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
  await wikiCard.locator('summary').scrollIntoViewIfNeeded()
  await expect(wikiCard.locator('summary')).toContainText('浏览量: 93')
  await wikiCard.locator('summary').click()
  await expect(wikiCard.locator('a [data-traffic-slot]')).toHaveCount(3)
  await expect(wikiCard.getByRole('link', { name: /Locked nested checklist/ })).toBeVisible()

  await wikiCard.getByRole('link', { name: /文档首页/ }).click()
  await expect(page.getByText(wiki.body)).toBeVisible()
  await expect(page.locator('[data-traffic-metrics]')).toContainText('31')

  const blog = lockedArticleFixtures[0]
  await page.goto('/blog', { waitUntil: 'domcontentloaded' })
  await expect(page.locator('[data-locked-article]')).toBeHidden()
  const blogLink = page.getByRole('link', { name: new RegExp(blog.title) })
  await expect(blogLink).toBeVisible()
  await expect(blogLink).toContainText('浏览量: 31')
  const blogDates = await page.locator('.blog-journal-grid time').allTextContents()
  expect(blogDates[0]).not.toBe('2000-01-01')
  expect(blogDates).toEqual(blogDates.toSorted().reverse())
  const routes = await page
    .locator('a[data-content-card="blog"]')
    .evaluateAll((links) => links.map((link) => link.getAttribute('href')))
  const position = routes.indexOf(await blogLink.getAttribute('href'))
  expect(position).toBeGreaterThan(0)
  await blogLink.click()
  await expect(page.getByText(blog.body)).toBeVisible()
  await expect(page.getByRole('link', { name: /^上一篇/ })).toHaveAttribute(
    'href',
    routes[position - 1] ?? '',
  )
  await expect(page.locator('[data-traffic-metrics]')).toContainText('31')
})

test('homepage pins locked Blog entries and Wiki outlines for visitors then shows regular links at sign-in', async ({
  page,
}) => {
  test.setTimeout(60_000)
  await page.goto('/zh-cn')
  const home = page.locator('.home-latest-grid')
  const blog = lockedArticleFixtures[0]
  const wiki = lockedArticleFixtures[1]
  const lockedBlog = home.locator('[data-locked-article="blog"]')
  const lockedWiki = home.locator('[data-locked-article="wiki"]')
  for (const [entry, header, article] of [
    [lockedBlog, lockedBlog.locator('.blog-locked-entry'), blog],
    [lockedWiki, lockedWiki.locator('summary'), wiki],
  ] as const) {
    await expect(entry).toBeVisible()
    await expect(header.locator('time')).toHaveText(article.date)
    await expect(header.getByText(article.title, { exact: true })).toBeVisible()
    await expect(header.locator('.locked-article-badge')).toHaveText('登录后可见')
    expect(
      await entry.evaluate((element) => element === element.parentElement?.firstElementChild),
    ).toBe(true)
  }
  await lockedWiki.locator('summary').click()
  for (const chapter of lockedWikiChapters) {
    await expect(lockedWiki.getByText(chapter.title, { exact: true })).toBeVisible()
  }
  await expect(lockedBlog.locator('a')).toHaveCount(0)
  await expect(lockedWiki.locator('a')).toHaveCount(0)
  const visitorHtml = await (await page.request.get('/zh-cn')).text()
  for (const article of [...lockedArticleFixtures, ...lockedWikiChapters]) {
    expect(visitorHtml).toContain(article.title)
    expect(visitorHtml).not.toContain(article.route)
    expect(visitorHtml).not.toContain(article.sourcePath)
    expect(visitorHtml).not.toContain(article.body)
  }
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await home.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  }

  await page.getByRole('button', { name: '登录', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '登录' })
  await dialog.getByLabel('用户名').fill('owner')
  await dialog.getByLabel('密码', { exact: true }).fill('local-only-owner-password')
  await dialog.getByRole('button', { name: '登录', exact: true }).click()
  await expect(home.locator('[data-locked-article]')).toHaveCount(0)
  const blogLink = home.getByRole('link', { name: blog.title })
  await expect(blogLink).toHaveAttribute('href', `/zh-cn${blog.route}`)
  const blogDates = await home.locator('a[data-content-card="blog"] time').allTextContents()
  expect(blogDates).toEqual(blogDates.toSorted().reverse())
  const wikiDates = await home.locator('[data-wiki-document="home"] summary time').allTextContents()
  expect(wikiDates).toEqual(wikiDates.toSorted().reverse())
  const readableWiki = home.locator('[data-wiki-document="home"]').filter({ hasText: wiki.title })
  await readableWiki.locator('summary').click()
  await expect(readableWiki.getByRole('link', { name: /Locked nested checklist/ })).toBeVisible()
  await blogLink.click()
  await expect(page).toHaveURL(`/zh-cn${blog.route}`)
  await expect(page.getByText(blog.body)).toBeVisible()
})
