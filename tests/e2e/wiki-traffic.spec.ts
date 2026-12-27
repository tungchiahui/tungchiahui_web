import { wikiBatchSchema } from '../../src/analytics/public-traffic'
import { expect, test } from './fixtures'

const chapter = '/wiki/2023-10-05-cplusplus-jiao-xue/0200-c-kai-fa-huan-jing-da-jian-yu-ce-shi'

test('Wiki shares one request per group and restores the expanded chapter on return', async ({
  page,
}) => {
  test.setTimeout(60_000)
  const requests = new Map<string, number>()
  await page.route('**/api/traffic', async (route) => {
    const parsed = wikiBatchSchema.safeParse(route.request().postDataJSON())
    if (!parsed.success) return route.fulfill({ status: 503, json: {} })
    for (const key of parsed.data.wikis) requests.set(key, (requests.get(key) ?? 0) + 1)
    const counts = { pageviews: 123, visits: 100 }
    const chapterId = await page
      .locator(`a[href="${chapter}"][data-reading-id]`)
      .first()
      .getAttribute('data-reading-id')
    const id = chapterId ?? ''
    return route.fulfill({
      json: Object.fromEntries(
        parsed.data.wikis.map((key) => [
          key,
          { total: { pageviews: 300, visits: 250 }, entries: { [id]: counts } },
        ]),
      ),
    })
  })
  await page.goto('/wiki')
  const link = page.locator(`.wiki-document-chapters a[href="${chapter}"]`)
  const group = link.locator('xpath=ancestor::details')
  const summary = group.locator('summary')
  await summary.scrollIntoViewIfNeeded()
  await expect(summary).toContainText('浏览量: 300')
  const key = (await group.getAttribute('id'))?.slice(5) ?? ''
  expect(key).toMatch(/^[a-f0-9]{64}$/)
  await summary.click()
  await expect(link).toContainText('访问次数: 100')
  await summary.click()
  await summary.click()
  expect(requests.get(key)).toBe(1)
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: 844 })
    const row = await link.locator('.wiki-chapter-body').evaluate((el) => ({
      overflow: el.scrollWidth > el.clientWidth,
      layout: getComputedStyle(el).flexDirection,
    }))
    expect(row).toEqual({ overflow: false, layout: width === 320 ? 'column' : 'row' })
  }
  await link.click()
  await expect(page.locator('[data-article-type="wiki"]')).toBeVisible()
  await page.goBack()
  await expect(link).toBeVisible()
  await expect(link).toBeInViewport()
  const resume = page.locator('[data-resume-reading] a')
  await expect(resume).toHaveAttribute('href', new RegExp(`^${chapter}(#|$)`))
  await page.getByRole('button', { name: '清除阅读记录' }).click()
  await expect(resume).toHaveCount(0)
})

test('Wiki search keeps original numbering and can reopen the full outline', async ({ page }) => {
  await page.route('**/api/traffic', (route) => route.fulfill({ status: 503, json: {} }))
  await page.goto('/wiki')
  const link = page.locator(`.wiki-document-chapters a[href="${chapter}"]`)
  const number = await link.locator('.wiki-chapter-number').textContent()
  const group = link.locator('xpath=ancestor::details')
  const total = await group.locator('li').count()
  await page.goto('/wiki?q=ROS2_Control')
  await expect(link).toBeVisible()
  await expect(link.locator('.wiki-chapter-number')).toHaveText(number ?? '')
  await expect(page.locator('.wiki-document-chapters li:not(:has(p))')).toHaveCount(0)
  await expect(group.getByText('访问统计暂不可用')).toHaveCount(1)
  await group.getByText('查看完整目录').click()
  await expect(page).toHaveURL(/\/wiki#wiki-/)
  await expect(link).toBeVisible()
  await expect(group.locator('li')).toHaveCount(total)
})

test('the public blog list uses one aggregate request and skips locked posts', async ({ page }) => {
  const queries: unknown[] = []
  await page.route('**/api/traffic', async (route) => {
    queries.push(route.request().postDataJSON())
    const id = await page
      .locator('a[data-content-card="blog"]')
      .first()
      .getAttribute('data-reading-id')
    if (!id) throw new Error('Missing public blog ID')
    const counts = { pageviews: 121, visits: 45 }
    await route.fulfill({ json: { total: counts, entries: { [id]: counts } } })
  })
  await page.goto('/blog')
  await expect(page.locator('.blog-entry-traffic [data-traffic-slot]')).toHaveText(
    '浏览量: 121 · 访问次数: 45',
  )
  await expect(page.locator('[data-locked-article] [data-traffic-slot]')).toHaveCount(0)
  expect(queries).toEqual([{ blog: true }])
})
