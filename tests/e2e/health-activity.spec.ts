import { expect, test } from './fixtures'

test('owner health center filters workouts, records food and holds a 30-day login', async ({
  page,
}) => {
  await page.goto('/weight-loss')
  await expect(page).toHaveURL(/\/health$/)
  await expect(page.getByRole('heading', { name: '个人健康中心', exact: true })).toBeVisible()
  const visitor = await page.request.get('/api/ops/health/activity')
  expect(visitor.status()).toBe(401)
  expect(visitor.headers()['cache-control']).toContain('no-store')

  await page.getByRole('button', { name: '登录', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('用户名').fill('owner')
  await dialog.getByLabel('密码', { exact: true }).fill('local-only-owner-password')
  await dialog.getByRole('button', { name: '登录', exact: true }).click()

  const workouts = page.getByRole('region', { name: '运动记录' })
  await expect(workouts.getByText('3 场运动')).toBeVisible()
  const cookie = (await page.context().cookies()).find((item) => item.name === 'site_session')
  expect(cookie?.httpOnly).toBe(true)
  expect(cookie?.sameSite).toBe('Strict')
  expect(cookie?.expires).toBeGreaterThan(Date.now() / 1000 + 29 * 86_400)
  expect(cookie?.expires).toBeLessThan(Date.now() / 1000 + 31 * 86_400)
  await workouts.getByLabel('运动类型').selectOption('biking')
  await expect(workouts.getByText('2 场运动')).toBeVisible()
  await workouts.getByLabel('日期范围').selectOption('7')
  await expect(workouts.getByText('1 场运动')).toBeVisible()
  await workouts.locator('summary').click()
  await expect(workouts.getByText('最高心率')).toBeVisible()

  const meals = page.getByRole('region', { name: '饮食记录' })
  await meals.getByText('设置每日固定餐').click()
  await meals.getByRole('spinbutton', { name: '固定早餐热量（kcal）', exact: true }).fill('400')
  await meals.getByRole('button', { name: '保存固定早餐', exact: true }).click()
  await expect(meals.getByText('400 kcal · 自动添加')).toBeVisible()
  await meals.getByRole('spinbutton', { name: '午餐热量（kcal）', exact: true }).fill('600')
  await meals.getByRole('button', { name: '保存午餐', exact: true }).click()
  await expect(meals.getByText('已记录摄入 1,000 kcal')).toBeVisible()
  await expect(page.getByRole('img', { name: '估算热量缺口' })).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  )
  await page.reload()
  await expect(meals.getByText('已记录摄入 1,000 kcal')).toBeVisible()
  await meals.getByRole('button', { name: '跳过当天' }).click()
  await expect(meals.getByText('已记录摄入 600 kcal')).toBeVisible()
})
