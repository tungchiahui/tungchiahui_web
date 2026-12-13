import { fireEvent, render, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { expect, it } from 'vitest'
import messages from '../../messages/zh-cn.json'
import { HealthEfficiency } from '../../src/components/personal/health-efficiency'
import { healthSummarySchema, type MealDay, shiftDay } from '../../src/health/activity-contracts'
import { emptyMetrics, type Measurement } from '../../src/health/contracts'
import { lossEfficiency } from '../../src/health/loss-efficiency'

const date = (offset: number) => shiftDay('2026-12-28', offset)
function scale(index: number, overrides: Partial<Measurement> = {}): Measurement {
  const measuredAt = new Date(`${date(index)}T07:30:00+08:00`).toISOString()
  return {
    ...emptyMetrics,
    id: measuredAt,
    sourceRecordKey: measuredAt,
    measuredAt,
    createdAt: measuredAt,
    updatedAt: measuredAt,
    revision: 0,
    rawPayload: null,
    note: null,
    source: 'smartscale',
    timePrecision: 'datetime',
    excluded: false,
    weight: 90 - index,
    bodyFat: 20,
    ...overrides,
  }
}
const records = Array.from({ length: 11 }, (_, i) => scale(i))
const food = (index: number): MealDay => ({
  date: date(index),
  entries: [
    { meal: 'breakfast', kcal: null, source: 'skipped' },
    { meal: 'lunch', kcal: 800, source: 'manual' },
    { meal: 'dinner', kcal: 700, source: 'manual' },
  ],
})
function summary() {
  return healthSummarySchema.parse({
    efficiencyStart: '2026-11-30',
    today: date(9),
    energy: records.map((_, i) => ({ date: date(i), activeKcal: 300, restingKcal: 1700 })),
    meals: records.map((_, i) => food(i)),
    steps: [],
    heartRate: [],
    sleep: [],
    workouts: [],
    presets: [],
    sync: [],
  })
}

it('matches Sunday to Monday morning across New Year and excludes unfinished days in Shanghai', () => {
  const result = lossEfficiency(summary(), records)
  expect(result.weeks).toHaveLength(2)
  expect(result.weeks[0]).toMatchObject({
    monday: date(0),
    until: date(6),
    count: 7,
    possible: 7,
    weight: 7,
    fat: 1.4,
    deficit: 3500,
    current: false,
    theoretical: 3500 / 7700,
  })
  expect(result.weeks[1]).toMatchObject({
    current: true,
    count: 2,
    possible: 2,
    weight: 2,
    share: null,
    correspondence: expect.closeTo(3.08),
  })
  expect(result.overall.share).toBeCloseTo(0.2)
  expect(result.overall.correspondence).toBeCloseTo(3.08)
  expect(lossEfficiency({ ...summary(), today: date(7) }, records).weeks).toHaveLength(1)
  expect(result.points.at(-1)).toMatchObject({
    date: date(9),
    interval: { date: date(8), correspondence: expect.closeTo(3.08) },
  })
})

it('uses the closest valid morning, never fills absent boundaries or sums across food gaps', () => {
  const input = summary()
  input.meals.splice(1, 1)
  input.meals[1]?.entries.pop()
  input.energy[3] = { date: date(3), activeKcal: null, restingKcal: 1700 }
  const rows = [
    scale(-10),
    scale(0, { weight: 100, measuredAt: `${date(0)}T00:00:00Z` }),
    scale(0, { weight: 101, measuredAt: `${date(0)}T12:00:00Z` }),
    scale(4, { excluded: true }),
    scale(5, { bodyFat: null }),
    scale(5, { source: 'manual' }),
    scale(5, { measuredAt: `${date(5)}T11:00:00+08:00` }),
    ...records.filter((_, i) => i !== 5),
  ]
  const result = lossEfficiency(input, rows)
  expect(result.overall).toMatchObject({
    count: 6,
    possible: 37,
    weight: 16,
    deficit: 3000,
    fat: 3.2,
  })
  expect(result.weeks[0]).toMatchObject({ count: 4, share: null, weight: 14 })
  expect(result.points.filter((p) => !p.interval).map((p) => p.date)).toEqual([date(0), date(4)])
  expect(result.points.find((p) => p.date === date(6))?.interval).toMatchObject({
    date: date(4),
    count: 2,
    deficit: 1000,
  })
  expect(lossEfficiency({ ...input, meals: [] }, rows).points).toEqual([])
})

it('includes fixed meals, explicit zero intake and S400 basal estimates', () => {
  const input = summary()
  input.meals = [
    food(0),
    {
      date: date(1),
      entries: food(1).entries.map((entry) => ({ ...entry, kcal: 0, source: 'manual' })),
    },
  ]
  input.meals[0]?.entries.push({ meal: 'snack', kcal: 200, source: 'automatic' })
  const rows = [scale(0, { basalMetabolism: 1800 }), ...records.slice(1)]
  expect(lossEfficiency(input, rows).overall).toMatchObject({
    count: 2,
    deficit: 2400,
  })
})

it('retains signed changes and treats each denominator independently', () => {
  const input = summary()
  const result = lossEfficiency(input, [
    ...records.slice(0, 9),
    scale(9, { weight: 91, bodyFat: 15 }),
  ])
  expect(result.overall).toMatchObject({ weight: -1, share: null })
  expect(result.overall.correspondence).toBeGreaterThan(1)
  expect(
    lossEfficiency(input, [...records.slice(0, 9), scale(9, { bodyFat: 30 })]).overall,
  ).toMatchObject({ fat: -6.3, share: null, correspondence: -10.78 })
  for (const restingKcal of [1200, 1100]) {
    const energy = input.energy.map((day) => ({ ...day, restingKcal }))
    const stats = lossEfficiency({ ...input, energy }, [
      ...records.slice(0, 9),
      scale(9, { weight: 89, bodyFat: 15 }),
    ]).overall
    expect(stats.correspondence).toBeNull()
    expect(stats.share).toBeGreaterThan(1)
    expect(stats.deficit).toBeLessThanOrEqual(0)
  }
})

it('shows historical readings, changes dates and switches plots', () => {
  const input = summary()
  input.earlier = { energy: input.energy, meals: input.meals }
  input.today = date(100)
  input.energy = []
  input.meals = []
  render(
    <NextIntlClientProvider locale="zh-cn" timeZone="Asia/Shanghai" messages={messages}>
      <HealthEfficiency summary={input} records={records} />
    </NextIntlClientProvider>,
  )
  expect(screen.getByLabelText('起始日期')).toHaveValue('2026-11-30')
  expect(screen.queryByRole('button', { name: '恢复默认' })).toBeNull()
  fireEvent.change(screen.getByLabelText('起始日期'), { target: { value: date(7) } })
  expect(screen.getByRole('img').querySelectorAll('rect[rx]')).toHaveLength(3)
  fireEvent.click(screen.getByRole('button', { name: '恢复默认' }))
  expect(screen.getByLabelText('起始日期')).toHaveValue('2026-11-30')
  const plot = screen.getByRole('img', { name: '能量对应率 %' })
  expect(plot.querySelectorAll('rect[rx]')).toHaveLength(10)
  expect(screen.getAllByText('308%').length).toBeGreaterThan(1)
  fireEvent.click(screen.getByRole('button', { name: '累计减脂 kg' }))
  expect(screen.getByRole('img', { name: '累计减脂 kg' })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '近 4 周' }))
  expect(screen.getByText(/暂无可配对/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '恢复默认' }))
  expect(screen.getByRole('slider')).toBeVisible()
})

it('uses the ratio of totals rather than a mean, including signed and zero daily losses', () => {
  const input = summary()
  input.energy[1] = { date: date(1), activeKcal: 800, restingKcal: 1700 }
  input.today = date(3)
  const result = lossEfficiency(
    input,
    [scale(0), scale(1), scale(2, { weight: 91 }), scale(3, { weight: 91 })],
    date(0),
  )
  expect(result.points.map((p) => p.interval?.correspondence)).toEqual([
    undefined,
    expect.closeTo(3.08),
    expect.closeTo(-3.08),
    0,
  ])
  expect(result.overall.correspondence).toBeCloseTo(-0.77)
  expect(result.weeks[0]?.correspondence).toBeCloseTo(-0.77)
  expect(result.overall.coverage).toBe(1)
  expect(lossEfficiency(input, records, date(2)).overall).toMatchObject({
    possible: 1,
    count: 1,
    correspondence: expect.closeTo(3.08),
    share: null,
  })
  expect(lossEfficiency(input, records, date(3)).points).toEqual([])
})

it('keeps Sunday bridges out of both weeks and refuses incomplete or long gaps', () => {
  const input = summary()
  const rows = records.filter((_, i) => i !== 7)
  const result = lossEfficiency(input, rows, date(5))
  expect(result.bridges).toMatchObject([{ date: date(6), end: date(8), count: 2 }])
  expect(result.weeks.map((w) => [w.count, w.possible])).toEqual([
    [1, 2],
    [1, 2],
  ])
  expect(result.overall).toMatchObject({ count: 4, possible: 4, weight: 4 })
  expect(
    lossEfficiency(
      input,
      rows.filter((_, i) => i !== 6),
      date(5),
    ).overall.count,
  ).toBe(1)
  input.meals.splice(7, 1)
  expect(lossEfficiency(input, rows, date(5)).overall).toMatchObject({ count: 2, weight: 2 })
})

it('shows the weekly total and mean per paired day before expanding, including two-day intervals', () => {
  const input = summary()
  input.today = date(4)
  input.energy[1] = { date: date(1), activeKcal: 801, restingKcal: 1700 }
  input.meals.splice(2, 1)
  render(
    <NextIntlClientProvider locale="zh-cn" timeZone="Asia/Shanghai" messages={messages}>
      <HealthEfficiency summary={input} records={records.filter((_, i) => i !== 1)} />
    </NextIntlClientProvider>,
  )
  const week = screen.getByText('3/4 天').closest('summary')
  expect(week).toHaveTextContent('累计热量缺口 2,001 kcal')
  expect(week).toHaveTextContent('日均缺口 667 kcal')
  expect(week?.parentElement).not.toHaveAttribute('open')
})
