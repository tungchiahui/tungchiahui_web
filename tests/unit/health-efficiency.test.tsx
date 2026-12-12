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
    sunday: date(6),
    count: 7,
    possible: 7,
    weight: 7,
    fat: 1.4,
    intake: 1500,
    total: 2000,
    average: 500,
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
    correspondence: null,
  })
  expect(result.overall.share).toBeCloseTo(0.2)
  expect(result.overall.correspondence).toBeCloseTo(3.08)
  expect(lossEfficiency({ ...summary(), today: date(7) }, records).weeks.at(-1)).toMatchObject({
    count: 0,
    possible: 0,
    coverage: null,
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
    first: date(0),
    last: date(8),
    count: 4,
    possible: 19,
    weight: 14,
    deficit: 2000,
    fat: 2.8,
  })
  expect(result.weeks.at(-2)).toMatchObject({ count: 2, share: null, weight: 12 })
  expect(lossEfficiency({ ...input, meals: [] }, rows).overall).toMatchObject({
    count: 0,
    deficit: null,
    weight: null,
    share: null,
  })
})

it('separates automatic meals and respects explicit zero intake and S400 basal estimates', () => {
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
    automatic: 1,
    count: 1,
    deficit: 2000,
  })
  expect(lossEfficiency(input, rows, true).overall).toMatchObject({
    automatic: 1,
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
  ).toMatchObject({ fat: -6.3, share: null, correspondence: null })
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

it('pages into earlier history, switches ratios and displays unclipped chart readings', () => {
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
  expect(screen.getByText('本周进行中')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '更早' }))
  const plot = screen.getByRole('img', { name: '每周热量与脂肪变化对照' })
  expect(plot.querySelectorAll('rect[rx]')).toHaveLength(4)
  fireEvent.change(screen.getByLabelText('趋势指标'), { target: { value: 'correspondence' } })
  expect(screen.getAllByText('308%').length).toBeGreaterThan(1)
  expect(screen.getByRole('img', { name: '每周效率趋势' }).querySelectorAll('circle')).toHaveLength(
    2,
  )
})
