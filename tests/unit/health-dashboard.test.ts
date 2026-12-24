import { IncomingMessage } from 'node:http'
import { Socket } from 'node:net'
import { describe, expect, it, vi } from 'vitest'
import {
  chartYAxis,
  curveSegments,
  curveValue,
  inspectCurve,
  timeSeriesCurve,
} from '../../src/health/chart'
import {
  bodyTargetPlanSchema,
  emptyMetrics,
  healthPlanSchema,
  measurementSchema,
  ownerHealthSnapshotSchema,
} from '../../src/health/contracts'
import { displayMetricValue } from '../../src/health/display-metrics'
import { createHealthHttpHandler } from '../../src/health/http'
import { summarizeNutritionPlan } from '../../src/health/nutrition-plan'
import { ownerBodyTargets } from '../../src/health/owner-body-targets'
import { ownerNutritionPlan } from '../../src/health/owner-nutrition-plan'
import { ownerHealthPlan } from '../../src/health/owner-plan'
import {
  bodyTargetMilestones,
  bodyTargetsForPlan,
  healthPlanPhases,
  metricTargetAt,
  nextPlanTarget,
  targetAt,
} from '../../src/health/plan'
import { HealthRepository } from '../../src/health/repository'
import {
  measurementCalendar,
  metricSeries,
  periodSummaries,
  smoothDailyPoints,
} from '../../src/health/trends'

function row(day: string, weight: number | null, extra = {}) {
  return measurementSchema.parse({
    ...emptyMetrics,
    id: crypto.randomUUID(),
    source: 'manual',
    sourceRecordKey: null,
    measuredAt: `${day}T08:00:00+08:00`,
    timePrecision: 'datetime',
    note: null,
    excluded: false,
    rawPayload: null,
    revision: 0,
    weight,
    createdAt: '2026-11-14T00:00:00Z',
    updatedAt: '2026-11-14T00:00:00Z',
    ...extra,
  })
}

describe('private health dashboard plan', () => {
  it('reaches 78.1875 on January 10, 70 on March 20 and maintains 70 thereafter', () => {
    const { plan } = ownerHealthPlan('zh-cn', [])
    for (let day = Date.parse('2026-08-14'); day <= Date.parse('2026-10-26'); day += 86400000) {
      expect(targetAt(plan, new Date(day).toISOString().slice(0, 10))).toEqual({ min: 90, max: 90 })
    }
    expect(targetAt(plan, '2027-01-10')).toEqual({ min: 78.1875, max: 78.1875 })
    expect(targetAt(plan, '2026-11-10')?.min).toBeCloseTo(88.5)
    expect(targetAt(plan, '2026-08-13')?.min).toBeGreaterThan(90)
    expect(targetAt(plan, '2026-06-10')).toBeNull()
    expect(targetAt(plan, '2027-01-11')?.min).toBeLessThan(78.1875)
    expect(targetAt(plan, '2027-03-20')).toEqual({ min: 70, max: 70 })
    expect(targetAt(plan, '2027-03-21')).toEqual({ min: 70, max: 70 })
    expect(targetAt(plan, '2037-03-20')).toEqual({ min: 70, max: 70 })
    expect(plan.longTermWeight).toBe(70)
    expect(nextPlanTarget(plan, '2027-01-10')).toEqual({ date: '2027-01-10', weight: 78.1875 })
    expect(nextPlanTarget(plan, '2027-01-11')).toEqual({ date: '2027-03-20', weight: 70 })
    expect(nextPlanTarget(plan, '2028-01-01')).toEqual({ date: '2027-03-20', weight: 70 })
  })
  it.each([
    ['2026-08-14', '2026-08-14'],
    ['2026-10-25', '2026-08-14'],
    ['2026-10-26', '2026-10-26'],
    ['2027-01-10', '2026-10-26'],
    ['2027-01-11', '2027-01-11'],
    ['2027-03-20', '2027-01-11'],
    ['2027-03-21', '2027-03-21'],
  ])('resolves the current phase start on %s to %s', (day, start) => {
    const { plan } = ownerHealthPlan('zh-cn', [])
    const phase = healthPlanPhases(plan).find(
      (item) => item.from <= day && (!item.to || day <= item.to),
    )
    expect(phase?.from).toBe(start)
  })
  it('joins the plans gradually and derives both milestone dates from their thresholds', () => {
    const { plan } = ownerHealthPlan('zh-cn', [])
    expect(targetAt(plan, '2026-12-05')?.min).toBeCloseTo(85.45)
    expect(targetAt(plan, '2026-12-10')?.min).toBe(84.4)
    expect(targetAt(plan, '2026-12-16')?.min).toBe(82.7)
    const weights = Array.from(
      { length: 7 },
      (_, index) => targetAt(plan, `2026-12-${10 + index}`)?.min ?? 0,
    )
    for (const [index, weight] of weights.entries()) {
      const next = weights[index + 1]
      if (next === undefined) break
      expect(weight - next).toBeGreaterThan(0.2)
      expect(weight - next).toBeLessThan(0.35)
    }
    const bodyTargets = bodyTargetsForPlan(plan)
    expect(bodyTargets?.points.at(-1)?.date).toBe('2027-03-20')
    const milestones = bodyTargetMilestones(bodyTargets?.points ?? [])
    expect(milestones.map(({ date, metric }) => ({ date, metric }))).toEqual([
      { date: '2027-01-14', metric: 'bodyFat' },
      { date: '2027-01-23', metric: 'bmi' },
    ])
    expect(milestones[0]?.weight).toBeCloseTo(77.61)
    expect(milestones[1]?.weight).toBeCloseTo(76.04)
    expect(metricTargetAt(plan, 'bmi', '2027-01-22')?.min).toBeGreaterThan(24)
    expect(metricTargetAt(plan, 'bmi', '2027-01-23')?.min).toBeLessThan(24)
  })
  it('preserves earlier custom targets and supersedes old goals in the revised interval', () => {
    const overrides = [
      { date: '2026-07-01', targetMin: 95, targetMax: 96 },
      { date: '2026-08-20', targetMin: 89.5, targetMax: 90.5 },
      { date: '2026-10-29', targetMin: 82, targetMax: 83.5 },
    ]
    const { plan } = ownerHealthPlan('zh-cn', overrides)
    expect(targetAt(plan, '2026-07-01')).toEqual({ min: 95, max: 96 })
    expect(targetAt(plan, '2026-08-20')).toEqual({ min: 90, max: 90 })
    expect(targetAt(plan, '2026-10-29')?.min).toBeGreaterThan(89)
    expect(overrides).toHaveLength(3)
    expect(() => healthPlanSchema.parse({ ...plan, targets: plan.targets.toReversed() })).toThrow()
  })
  it('extends the source-defined targets without requiring an environment variable or S400 data', () => {
    const { plan } = ownerHealthPlan('zh-cn', [])
    expect(plan.bodyTargets?.baselineDate).toBe('2026-11-26')
    expect(plan.bodyTargets?.points).toHaveLength(17)
    expect(targetAt(plan, '2026-11-30')).toEqual({ min: 86.5, max: 86.5 })
    expect(metricTargetAt(plan, 'bodyFat', '2026-11-30')).toEqual({
      min: 24.8,
      max: 24.8,
      interpolated: false,
    })
    const between = metricTargetAt(plan, 'bodyFat', '2026-12-15')
    expect(between?.min).toBeCloseTo(23.0, 1)
    expect(between?.interpolated).toBe(false)
    expect(metricTargetAt(plan, 'bodyFat', '2026-11-26')).toBeNull()
    expect(metricTargetAt(plan, 'bodyFat', '2027-01-11')?.min).toBeCloseTo(20.23)
    expect(metricTargetAt(plan, 'bodyFat', '2027-03-20')?.min).toBeCloseTo(14.75, 1)
    expect(metricTargetAt(plan, 'bodyFat', '2027-03-21')).toBeNull()
    expect(metricTargetAt(plan, 'musclePercentage', '2027-03-20')?.min).toBeCloseTo(80.6, 1)
    expect(metricTargetAt(plan, 'proteinPercentage', '2027-03-20')?.min).toBeCloseTo(17.85)
    expect(metricTargetAt(plan, 'weight', '2027-03-20')).toEqual({
      min: 70,
      max: 70,
      interpolated: false,
    })
    expect(
      bodyTargetPlanSchema.safeParse({
        ...ownerBodyTargets,
        points: ownerBodyTargets.points.toReversed(),
      }).success,
    ).toBe(false)
    expect(
      bodyTargetPlanSchema.safeParse({
        ...ownerBodyTargets,
        baselineDate: '2026-11-30',
      }).success,
    ).toBe(false)
  })
  it('computes each derived mass from the same measurement', () => {
    const measurement = row('2026-12-02', 90, { bodyFat: 22, bodyWater: 55 })
    expect(displayMetricValue(measurement, 'leanMass')).toBeCloseTo(70.2)
    expect(displayMetricValue(measurement, 'waterMass')).toBeCloseTo(49.5)
    expect(displayMetricValue({ ...measurement, bodyFat: null }, 'leanMass')).toBeNull()
    expect(displayMetricValue({ ...measurement, weight: null }, 'waterMass')).toBeNull()
  })
  it('derives the Owner budget from meals and activity assumptions', () => {
    expect(summarizeNutritionPlan(ownerNutritionPlan)).toEqual({
      intake: 1425,
      expenditure: { min: 2755, center: 2855, max: 2955 },
      deficit: { min: 1330, center: 1430, max: 1530 },
    })
  })
  it('returns private localized plan content only after Owner authorization', async () => {
    const repository = new HealthRepository('postgresql://test:test@127.0.0.1:1/test')
    const snapshot = {
      measurements: [],
      planOverrides: [],
      revision: 0,
      sync: { lastSuccessAt: null, sourceUpdatedAt: null, lastError: null },
    }
    const read = vi.spyOn(repository, 'snapshot').mockResolvedValue(snapshot)
    const socket = new Socket()
    try {
      for (const role of [undefined, 'user', 'owner'] as const) {
        const handler = createHealthHttpHandler(
          {
            mode: 'test',
            healthReferenceProfile: { height: 178, sex: 'male', birthDate: '2000-02-04' },
          },
          { current: async () => (role ? { id: 'test-owner', role } : undefined) },
          repository,
        )
        const request = new IncomingMessage(socket)
        request.url = '/api/ops/health/snapshot?locale=en-us'
        request.method = 'GET'
        const result = await handler(
          request,
          new Headers({ cookie: `site_session=${'a'.repeat(64)}` }),
        )
        expect(result.status).toBe(role === 'owner' ? 200 : role === 'user' ? 403 : 401)
        expect(result.headers['cache-control']).toBe('private, no-store')
        if (role === 'owner') {
          const parsed = ownerHealthSnapshotSchema.parse(result.body)
          expect(parsed.plan.goalWeight).toBe(70)
          expect(parsed.plan.bodyTargets).toEqual(ownerBodyTargets)
          expect(parsed.referenceProfile).toEqual({
            height: 178,
            sex: 'male',
            birthDate: '2000-02-04',
          })
          expect(parsed.planMessages.planTitle).toBe('Current Templates')
          expect(parsed.nutritionPlan).toEqual(ownerNutritionPlan)
          expect(parsed.planMessages.nutrition_title).toBe('Meal plan and calorie budget')
        } else {
          expect(JSON.stringify(result.body)).not.toContain('2027-01-10')
          expect(JSON.stringify(result.body)).not.toContain('2000-02-04')
          expect(JSON.stringify(result.body)).not.toContain(ownerBodyTargets.versionDate)
          expect(result.body).not.toHaveProperty('nutritionPlan')
          expect(result.body).not.toHaveProperty('planMessages')
        }
      }
      expect(read).toHaveBeenCalledTimes(1)
    } finally {
      read.mockRestore()
      socket.destroy()
      await repository.close()
    }
  })
})

describe('health chart statistics', () => {
  it('uses a seven-day default smoothing window', () => {
    const records = [row('2026-11-01', 90), row('2026-11-04', 80), row('2026-11-07', 90)]
    expect(metricSeries(records, 'weight', 'smooth')).toEqual(
      metricSeries(records, 'weight', 'smooth', '', '', 7),
    )
    expect(metricSeries(records, 'weight', 'smooth')).not.toEqual(
      metricSeries(records, 'weight', 'smooth', '', '', 14),
    )
  })
  it('weights days equally, independently omits nulls, and skips excluded rows', () => {
    const records = [
      row('2026-11-02', 90, { bodyFat: 20 }),
      row('2026-11-02', 94),
      row('2026-11-03', 88, { bodyFat: 24 }),
      row('2026-11-04', 200, { excluded: true }),
      row('2026-11-05', null, { waist: 90 }),
    ]
    const summary = periodSummaries(records, 'week')[0]
    expect(summary).toMatchObject({
      start: '2026-11-02',
      end: '2026-11-08',
      days: 3,
      weight: 90,
      bodyFat: 22,
      change: null,
    })
    expect(metricSeries(records, 'weight', 'daily').map((point) => point.value)).toEqual([92, 88])
    expect(metricSeries(records, 'weight', 'raw')).toHaveLength(3)
  })
  it('uses calendar days for rolling means and includes samples before the visible window', () => {
    const records = [
      row('2026-11-01', 100),
      row('2026-11-07', 90),
      row('2026-11-08', 88),
      row('2026-11-09', null, { waist: 90 }),
    ]
    expect(
      metricSeries(records, 'weight', 'rolling', '2026-11-07').map(({ value, count }) => ({
        value,
        count,
      })),
    ).toEqual([
      { value: 95, count: 2 },
      { value: 89, count: 2 },
    ])
    expect(metricSeries(records, 'weight', 'rolling', '', '2026-11-07')).toHaveLength(2)
  })
  it('compares adjacent periods, leaves gaps empty and respects Beijing day boundaries', () => {
    const records = [
      row('2026-10-31', 92, { measuredAt: '2026-10-31T16:30:00Z' }),
      row('2026-11-02', 90),
      row('2026-11-16', 88),
    ]
    const weeks = periodSummaries(records, 'week')
    expect(weeks.map((week) => week.change)).toEqual([null, -2, null])
    expect(periodSummaries(records, 'month')[0]).toMatchObject({ start: '2026-11-01', weight: 90 })
    const calendar = measurementCalendar(records, '2026-11-14')
    expect(calendar).toHaveLength(91)
    expect(calendar.find((day) => day.day === '2026-11-01')?.count).toBe(1)
    expect(calendar.find((day) => day.day === '2026-11-15')?.future).toBe(true)
    expect(periodSummaries([], 'week')).toEqual([])
  })
  it.each([[70, 87, 98], [87], [0], [0.01, 0.02], [1300, 1774, 2100]])(
    'builds an expanded readable axis for %j',
    (...values) => {
      const axis = chartYAxis(values, 11)
      expect(axis.ticks.length).toBeGreaterThanOrEqual(8)
      expect(axis.ticks.length).toBeLessThanOrEqual(18)
      expect(axis.min).toBeLessThanOrEqual(Math.min(...values))
      expect(axis.max).toBeGreaterThanOrEqual(Math.max(...values))
      expect(axis.max).toBeGreaterThan(axis.min)
      expect(axis.ticks.every(Number.isFinite)).toBe(true)
      expect(new Set(axis.ticks).size).toBe(axis.ticks.length)
    },
  )
  it('keeps an empty chart axis finite', () => {
    expect(chartYAxis([])).toEqual({ min: 0, max: 1, ticks: [0, 0.25, 0.5, 0.75, 1] })
  })
  it('generates finite shape-preserving curves', () => {
    const points = [
      { x: 0, y: 90 },
      { x: 10, y: 80 },
      { x: 30, y: 85 },
    ]
    const segments = curveSegments(points)
    expect(segments).toHaveLength(2)
    for (const segment of segments) {
      const lower = Math.min(segment.start.y, segment.end.y)
      const upper = Math.max(segment.start.y, segment.end.y)
      for (const control of [segment.control1, segment.control2]) {
        expect(Number.isFinite(control.x)).toBe(true)
        expect(control.y).toBeGreaterThanOrEqual(lower)
        expect(control.y).toBeLessThanOrEqual(upper)
      }
    }
    expect(curveSegments([])).toEqual([])
    expect(curveSegments([{ x: 0, y: 1 }])).toEqual([])
    expect(
      JSON.stringify(
        curveSegments([
          { x: 0, y: 1 },
          { x: 0, y: 2 },
        ]),
      ),
    ).not.toMatch(/NaN|Infinity/)
  })
})

describe('smoothed trends and missing-day estimates', () => {
  it.each([7, 14, 30] as const)(
    'keeps the full-history result at the %i-day window boundary',
    (days) => {
      const records = Array.from({ length: 130 }, (_, i) =>
        row(new Date(Date.UTC(2026, 5, i + 1)).toISOString().slice(0, 10), 80 + (i % 7), {
          excluded: i % 9 === 0,
        }),
      ).reverse()
      records.push(row('2026-09-01', 90, { measuredAt: '2026-08-31T16:00:00Z' }))
      records.push(row('2026-09-06', 99, { measuredAt: '2026-09-06T15:59:59.999Z' }))
      const from = '2026-09-01'
      const to = '2026-09-06'
      for (const mode of ['smooth', 'rolling'] as const) {
        const full = metricSeries(records, 'weight', mode, '', to, days)
        expect(metricSeries(records, 'weight', mode, from, to, days)).toEqual(
          full.filter((point) => point.id >= from),
        )
      }
      const daily = metricSeries(records, 'weight', 'daily', from, to)
      expect(daily[0]?.id).toBe(from)
      expect(daily.at(-1)?.id).toBe(to)
    },
  )

  it('suppresses daily oscillation while preserving observed values and exact linear trends', () => {
    const samples = Array.from({ length: 40 }, (_, index) => ({
      id: String(index),
      time: new Date(Date.parse('2026-10-01T00:00:00+08:00') + index * 86400000).toISOString(),
      value: 95 - index * 0.1 + Math.sin(index) * 0.6,
      count: 1,
    }))
    const fitted = smoothDailyPoints(samples, 14)
    const roughness = (values: typeof fitted) =>
      values
        .slice(2)
        .reduce(
          (sum, point, offset) =>
            sum +
            Math.abs(
              point.value - 2 * (values[offset + 1]?.value ?? 0) + (values[offset]?.value ?? 0),
            ),
          0,
        )
    expect(roughness(fitted)).toBeLessThan(roughness(samples) * 0.25)
    expect(fitted.map((point) => point.observedValue)).toEqual(samples.map((point) => point.value))
    const linear = samples.map((point, index) => ({ ...point, value: 90 - index * 0.2 }))
    for (const window of [7, 14, 30] as const) {
      smoothDailyPoints(linear, window).forEach((point, index) => {
        expect(point.value).toBeCloseTo(linear[index]?.value ?? 0, 8)
      })
    }
    expect(smoothDailyPoints([], 14)).toEqual([])
    expect(smoothDailyPoints(samples.slice(0, 1), 30)[0]?.value).toBe(samples[0]?.value)
    expect(samples[0]).not.toHaveProperty('observedValue')
  })
  it('smooths with calendar weights and keeps the visible-window calculation consistent', () => {
    const records = [
      row('2026-11-01', 90),
      row('2026-11-02', 94),
      row('2026-11-02', 92),
      row('2026-11-03', 89),
      row('2026-11-05', 200, { excluded: true }),
      row('2026-11-08', null, { waist: 90 }),
    ]
    const all = metricSeries(records, 'weight', 'smooth', '', '', 14)
    expect(all).toHaveLength(3)
    expect(all[1]?.observedValue).toBe(93)
    expect(all[1]?.count).toBe(2)
    expect(metricSeries(records, 'weight', 'smooth', '2026-11-02', '', 14)).toEqual(all.slice(1))
    expect(all.every((point) => point.value >= 89 && point.value <= 93)).toBe(true)
    const isolated = metricSeries(
      [row('2026-08-01', 100), row('2026-11-01', 90)],
      'weight',
      'smooth',
    )
    expect(isolated.map((point) => point.value)).toEqual([100, 90])
  })
  it('connects short and long gaps with bounded cubic estimates and retains endpoint continuity', () => {
    const points = [
      row('2026-08-01', 95),
      row('2026-08-02', 94),
      row('2026-08-04', 93),
      row('2026-10-25', 90),
    ]
    const daily = metricSeries(points, 'weight', 'smooth')
    const segments = timeSeriesCurve(daily)
    for (const [index, segment] of segments.entries()) {
      for (const ratio of [0, 0.25, 0.5, 0.75, 1]) {
        expect(curveValue(segment, ratio)).toBeGreaterThanOrEqual(
          Math.min(segment.start.y, segment.end.y),
        )
        expect(curveValue(segment, ratio)).toBeLessThanOrEqual(
          Math.max(segment.start.y, segment.end.y),
        )
      }
      const next = segments[index + 1]
      if (next) {
        expect(segment.end).toEqual(next.start)
        const leftSlope =
          (segment.end.y - segment.control2.y) / (segment.end.x - segment.control2.x)
        const rightSlope = (next.control1.y - next.start.y) / (next.control1.x - next.start.x)
        expect(leftSlope).toBeCloseTo(rightSlope, 12)
      }
    }
    expect(inspectCurve(daily, segments, Date.parse('2026-08-03T08:00:00+08:00'))).toMatchObject({
      estimated: true,
      observedValue: null,
      count: 0,
      from: '2026-08-02',
      to: '2026-08-04',
    })
    const middle = inspectCurve(daily, segments, Date.parse('2026-09-01T08:00:00+08:00'))
    expect(middle?.estimated).toBe(true)
    expect(middle?.value).toBeGreaterThanOrEqual(90)
    expect(middle?.value).toBeLessThanOrEqual(93)
    expect(inspectCurve(daily, segments, Date.parse('2026-08-04T08:00:00+08:00'))?.estimated).toBe(
      false,
    )
    expect(inspectCurve(daily, segments, Date.parse('2026-11-01T00:00:00+08:00'))).toMatchObject({
      estimated: false,
      value: 90,
    })
    const coincident = metricSeries([row('2026-11-01', 90), row('2026-11-01', 88)], 'weight', 'raw')
    expect(
      inspectCurve(
        coincident,
        timeSeriesCurve(coincident),
        Date.parse(coincident[0]?.time ?? ''),
        true,
        1,
      )?.value,
    ).toBe(88)
    expect(inspectCurve([], [], Date.now())).toBeNull()
    expect(
      inspectCurve(daily, segments, Date.parse('2026-09-01T08:00:00+08:00'), true)?.estimated,
    ).toBe(false)
  })
})
