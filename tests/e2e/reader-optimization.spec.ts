import { expect, test } from './fixtures'

test('keeps the player dormant until opened and uses a compact mobile control', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  let loads = 0
  await page.route('**/api/music/playlist', async (route) => {
    loads++
    await route.fulfill({ json: [] })
  })
  await page.goto('/wiki')
  const disc = page.getByTestId('music-disc')
  await expect(disc).toBeVisible()
  await expect(disc).toHaveCSS('width', '48px')
  expect(loads).toBe(0)
  await disc.click()
  await expect.poll(() => loads).toBe(1)
  await page.getByRole('button', { name: '收起音乐播放器' }).click()
  await expect(disc).toBeVisible()
  await page.goto('/projects')
  await expect(disc).toHaveCount(0)
  expect(loads).toBe(1)
})

test('offers localized keyboard search and mobile full-width input', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/en-us/search')
  await expect(page.getByTestId('music-disc')).toBeVisible()
  expect((await page.locator('main input[name=q]').boundingBox())?.width).toBeGreaterThan(310)
  await page.keyboard.press('Control+k')
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  const request = page.waitForRequest((req) => req.url().includes('/api/search?'))
  await dialog.getByRole('searchbox').fill('ROS2')
  expect(new URL((await request).url()).searchParams.get('locale')).toBe('en-us')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
})

test('exposes RSS, topic browsing and the project timeline', async ({ page, request }) => {
  const response = await request.get('/rss.xml?locale=zh-cn')
  expect(response.ok()).toBeTruthy()
  expect(response.headers()['content-type']).toContain('application/rss+xml')
  expect(await response.text()).toContain('<channel>')
  expect((await request.get('/rss.xml?locale=invalid')).status()).toBe(400)
  await page.goto('/search')
  await page.getByRole('link', { name: '知识图谱' }).click()
  await expect(page.getByRole('heading', { name: '知识图谱' })).toBeVisible()
  await page.getByRole('link', { name: '项目与文章时间线', exact: true }).click()
  await expect(page.locator('main ol a').first()).toBeVisible()
})
