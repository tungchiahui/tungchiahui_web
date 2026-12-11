import { describe, expect, it } from 'vitest'
import { weightMilestones } from '../../src/health/weight-milestones'

const measured = (
  measuredAt: string,
  weight: number | null,
  excluded = false,
  id = measuredAt,
) => ({
  measuredAt: new Date(measuredAt).toISOString(),
  weight,
  excluded,
  id,
})

const onDay = (day: string, weight: number) => measured(`2026-11-${day}T08:00:00+08:00`, weight)

describe('weight milestones', () => {
  it('counts days between first appearances and includes rebounds until the next band', () => {
    const result = weightMilestones([
      onDay('12', 83.9),
      onDay('05', 85.8),
      onDay('06', 86.1),
      onDay('07', 85.5),
      onDay('09', 84.9),
      onDay('10', 85.2),
      onDay('11', 84.2),
    ])
    expect(result.bands).toEqual([
      {
        band: { day: '2026-11-05', kilograms: 85 },
        next: { day: '2026-11-09', kilograms: 84, elapsedDays: 4 },
      },
      {
        band: { day: '2026-11-09', kilograms: 84 },
        next: { day: '2026-11-12', kilograms: 83, elapsedDays: 3 },
      },
      { band: { day: '2026-11-12', kilograms: 83 }, next: null },
    ])
  })

  it('records a combined interval for skipped bands and preserves it through a later rebound', () => {
    const result = weightMilestones([onDay('05', 85.8), onDay('08', 83.8), onDay('09', 84.2)])
    expect(result.bands).toEqual([
      {
        band: { day: '2026-11-05', kilograms: 85 },
        next: { day: '2026-11-08', kilograms: 83, elapsedDays: 3 },
      },
      { band: { day: '2026-11-08', kilograms: 83 }, next: null },
    ])
    expect(result.netBandLoss).toBe(1)
    expect(result.averageDaysPerBand).toBe(4)
  })

  it.each([
    ['2026-12-10', 83.8, 35, 7.4, 4.73, 4.375],
    ['2026-12-11', 83.6, 36, 7.6, 4.74, 4.5],
  ])(
    'uses the first and latest valid readings for summaries ending on %s',
    (day, weight, elapsedDays, net, pace, bandPace) => {
      const result = weightMilestones([
        measured(`${day}T08:00:00+08:00`, weight),
        measured('2026-11-04T15:59:59Z', 93),
        measured('2026-11-04T16:00:00Z', 91.2),
        measured(`${day}T09:00:00+08:00`, 82, true),
        measured(`${day}T10:00:00+08:00`, null),
      ])
      expect(result).toMatchObject({
        period: { start: { day: '2026-11-05', weight: 91.2 }, end: { day, weight }, elapsedDays },
        netBandLoss: 8,
        averageDaysPerBand: bandPace,
      })
      expect(result.netLossKg).toBeCloseTo(net)
      expect(result.averageDaysPerKg).toBeCloseTo(pace, 2)
    },
  )

  it('uses the chosen Beijing start date, including same-day readings and later readings after gaps', () => {
    const records = [
      measured('2026-11-09T15:59:59Z', 86.2),
      measured('2026-11-09T16:00:00Z', 85.8),
      onDay('12', 84.9),
      onDay('14', 83.3),
    ]
    expect(weightMilestones(records, '2026-11-10')).toMatchObject({
      period: { start: { day: '2026-11-10', weight: 85.8 }, elapsedDays: 4 },
      netLossKg: 2.5,
      bands: [
        { band: { kilograms: 85 } },
        { band: { kilograms: 84 } },
        { band: { kilograms: 83 } },
      ],
    })
    expect(weightMilestones(records, '2026-11-11')).toMatchObject({
      period: { start: { day: '2026-11-12', weight: 84.9 }, elapsedDays: 2 },
    })
    expect(weightMilestones(records, '2026-11-15')).toMatchObject({ period: null, bands: [] })
  })

  it('counts zero days for two bands first reached on the same Beijing date', () => {
    const result = weightMilestones([
      measured('2026-11-04T16:00:00Z', 87, false, 'earlier'),
      measured('2026-11-04T16:00:00Z', 86.9, false, 'later'),
    ])
    expect(result.bands[0]).toEqual({
      band: { day: '2026-11-05', kilograms: 87 },
      next: { day: '2026-11-05', kilograms: 86, elapsedDays: 0 },
    })
  })

  it('keeps the current band in progress and distinguishes both averages', () => {
    expect(weightMilestones([])).toMatchObject({ period: null, bands: [], netBandLoss: null })
    const sameBand = weightMilestones([onDay('05', 86.9), onDay('09', 86.1)])
    expect(sameBand.bands).toEqual([{ band: { day: '2026-11-05', kilograms: 86 }, next: null }])
    expect(sameBand.averageDaysPerKg).toBeCloseTo(5)
    expect(sameBand.averageDaysPerBand).toBeNull()
    const integerBoundary = weightMilestones([onDay('05', 87), onDay('11', 86.9)])
    expect(integerBoundary.averageDaysPerKg).toBeCloseTo(60)
    expect(integerBoundary.averageDaysPerBand).toBe(6)
  })
})
