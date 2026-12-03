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
  await workouts.getByRole('button', { name: '重置筛选' }).click()
  await expect(workouts.getByLabel('运动类型')).toHaveValue('all')
  await expect(workouts.getByLabel('日期范围')).toHaveValue('30')
  await expect(workouts.getByText('3 场运动')).toBeVisible()

  const meals = page.getByRole('region', { name: '饮食记录' })
  await meals.getByText('设置每日固定餐').click()
  await meals.getByRole('spinbutton', { name: '固定早餐热量（kcal）', exact: true }).fill('400')
  await meals.getByRole('button', { name: '保存固定早餐', exact: true }).click()
  await expect(meals.getByText('400 kcal · 自动添加')).toBeVisible()
  const today = page.getByRole('region', { name: '今日收支' })
  const energy = page.getByRole('region', { name: '热量收支' })
  const date = energy.getByLabel('查看日期')
  const todayDate = await date.inputValue()
  await page.setViewportSize({ width: 390, height: 844 })
  await today.getByRole('button', { name: '记一餐' }).click()
  const mealEditor = page.getByRole('dialog', { name: '记一餐' })
  await expect(mealEditor.getByLabel('记餐日期')).toHaveValue(todayDate)
  await mealEditor.getByRole('button', { name: '午餐', exact: true }).click()
  await mealEditor.getByRole('spinbutton', { name: '午餐热量（kcal）' }).fill('600')
  await mealEditor.getByRole('button', { name: '保存', exact: true }).click()
  await expect(mealEditor).toBeHidden()
  await expect(meals.getByText('已记录摄入 1,000 kcal')).toBeVisible()
  await expect(today).toContainText('1,000 kcal')
  const energyChart = energy.getByRole('img', { name: '热量收支' })
  await expect(energyChart.locator('rect')).toHaveCount(0)
  await expect(energyChart.locator('path')).toHaveCount(5)
  await expect(energyChart.locator('path[stroke-dasharray]')).toHaveCount(1)
  await expect(energy.getByText('估算热量缺口', { exact: true }).first()).toBeVisible()
  const energyTooltip = energy.getByTestId('health-chart-tooltip')
  await energyChart.hover({ position: { x: 65, y: 60 } })
  await expect(energyTooltip).toContainText('静息消耗')
  await expect(energyTooltip).toContainText('活动消耗')
  await expect(date).toHaveValue(todayDate)
  await energy.getByRole('heading').hover()
  await expect(energyTooltip).toBeHidden()

  await meals.getByRole('button', { name: '昨天', exact: true }).click()
  await meals.getByRole('button', { name: '记一餐' }).click()
  const yesterday = await mealEditor.getByLabel('记餐日期').inputValue()
  await mealEditor.getByRole('button', { name: '午餐', exact: true }).click()
  await mealEditor.getByRole('spinbutton', { name: '午餐热量（kcal）' }).fill('0')
  await mealEditor.getByRole('button', { name: '保存', exact: true }).click()
  await expect(meals.getByText('已记录摄入 0 kcal')).toBeVisible()
  await expect(today).toContainText('1,000 kcal')
  await date.selectOption(yesterday)
  await expect(energy).toContainText('0 kcal')
  await expect(date).toHaveValue(yesterday)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  )
  await page.reload()
  await expect(meals.getByText('已记录摄入 1,000 kcal')).toBeVisible()
  await meals.getByRole('button', { name: /早餐.*自动添加/ }).click()
  await mealEditor.getByText('更多操作', { exact: true }).click()
  await mealEditor.getByRole('button', { name: '跳过当天' }).click()
  await expect(meals.getByText('已记录摄入 600 kcal')).toBeVisible()
})

test.describe('touch health charts', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })

  test('loads the latest recorded heart day and inspects curves with touch and keyboard', async ({
    page,
  }) => {
    await page.goto('/health')
    await page.getByRole('button', { name: '登录', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('用户名').fill('owner')
    await dialog.getByLabel('密码', { exact: true }).fill('local-only-owner-password')
    await dialog.getByRole('button', { name: '登录', exact: true }).click()

    const timeline = page.getByRole('region', { name: '单日心率曲线' })
    const curve = timeline.getByRole('img', { name: '单日心率曲线' })
    const heartDate = timeline.getByLabel('查看日期')
    await expect(curve).toBeVisible()
    const availableDates = await heartDate
      .locator('option')
      .evaluateAll((options) => options.map((option) => option.textContent ?? ''))
    expect(availableDates).toHaveLength(2)
    const [earlier, latest] = availableDates
    await expect(heartDate).toHaveValue(latest ?? '')
    await expect(timeline).toContainText('70–76 bpm')

    await curve.tap({ position: { x: 155, y: 60 } })
    const sample = timeline.getByTestId('health-chart-tooltip')
    await expect(sample).toContainText('bpm')
    const bounds = await curve.boundingBox()
    if (!bounds) throw new Error('Missing daily heart chart bounds')
    const touch = await page.context().newCDPSession(page)
    const y = bounds.y + 65
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: bounds.x + 75, y }],
    })
    await expect(sample).toContainText('70 bpm')
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: bounds.x + bounds.width - 40, y }],
    })
    await expect(sample).toContainText('76 bpm')
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await touch.detach()
    const timeSlider = timeline.getByRole('slider', { name: '查看时刻' })
    await timeSlider.press('Home')
    await expect(timeSlider).toHaveAttribute('aria-valuetext', /70 bpm/)
    await timeSlider.press('End')
    await expect(timeSlider).toHaveAttribute('aria-valuetext', /76 bpm/)

    await heartDate.selectOption(earlier ?? '')
    await expect(timeline).toContainText('65–65 bpm')
    await expect(timeSlider).toBeHidden()
    const sleep = page.getByRole('region', { name: '每日睡眠时长', exact: true })
    await sleep.getByRole('img', { name: '每日睡眠时长', exact: true }).locator('circle').tap()
    await expect(sleep.getByTestId('health-chart-tooltip')).toContainText(/7.*小时/)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
})
