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

describe('weight milestones', () => {
  it('distinguishes one crossed integer band from a 0.1 kg drop', () => {
    const result = weightMilestones([
      measured('2026-11-05T08:00:00+08:00', 87),
      measured('2026-11-11T08:00:00+08:00', 86.9),
    ])
    expect(result).toMatchObject({
      period: { elapsedDays: 6 },
      averageDaysPerBand: 6,
      completedKilograms: 0,
      achievements: [],
      nextTarget: { kilogram: 1, weight: 86 },
    })
    expect(result.netLossKg).toBeCloseTo(0.1)
    expect(result.averageDaysPerKg).toBeCloseTo(60)
  })

  it('does not award a kilogram goal for a 0.6 kg drop across a band', () => {
    const result = weightMilestones([
      measured('2026-11-05T08:00:00+08:00', 85.5),
      measured('2026-11-07T08:00:00+08:00', 84.9),
    ])
    expect(result).toMatchObject({ completedKilograms: 0, averageDaysPerBand: 2 })
    expect(result.netLossKg).toBeCloseTo(0.6)
    expect(result.averageDaysPerKg).toBeCloseTo(2 / 0.6)
  })

  it('shows an actual average for a drop within the same integer band', () => {
    const result = weightMilestones([
      measured('2026-11-05T08:00:00+08:00', 86.9),
      measured('2026-11-09T08:00:00+08:00', 86.1),
    ])
    expect(result).toMatchObject({ completedKilograms: 0, averageDaysPerBand: null })
    expect(result.averageDaysPerKg).toBeCloseTo(5)
  })

  it.each([
    ['2026-12-10', 83.8, 35, 7.4, 4.73, 4.375],
    ['2026-12-11', 83.6, 36, 7.6, 4.74, 4.5],
  ])('uses a common period ending on %s', (day, weight, elapsedDays, net, pace, bandPace) => {
    const result = weightMilestones([
      measured(`${day}T08:00:00+08:00`, weight),
      measured('2026-11-04T15:59:59Z', 93),
      measured('2026-11-04T16:00:00Z', 91.2),
      measured(`${day}T09:00:00+08:00`, 82, true),
      measured(`${day}T10:00:00+08:00`, null),
    ])
    expect(result).toMatchObject({
      period: { start: { day: '2026-11-05', weight: 91.2 }, end: { day, weight }, elapsedDays },
      completedKilograms: 7,
      achievements: [
        {
          firstKilogram: 1,
          lastKilogram: 7,
          firstTarget: 90.2,
          lastTarget: 84.2,
          reading: { day, weight },
          elapsedDays,
        },
      ],
      nextTarget: { kilogram: 8, weight: 83.2 },
      averageDaysPerBand: bandPace,
    })
    expect(result.netLossKg).toBeCloseTo(net)
    expect(result.averageDaysPerKg).toBeCloseTo(pace, 2)
  })

  it('keeps first achievements through rebounds and uses the latest weight for the totals', () => {
    const result = weightMilestones([
      measured('2026-11-05T08:00:00+08:00', 91.2),
      measured('2026-11-07T08:00:00+08:00', 89),
      measured('2026-11-13T08:00:00+08:00', 90.8),
      measured('2026-11-20T08:00:00+08:00', 90.1),
    ])
    expect(result).toMatchObject({
      period: { end: { day: '2026-11-20', weight: 90.1 }, elapsedDays: 15 },
      completedKilograms: 2,
      achievements: [{ firstKilogram: 1, lastKilogram: 2, elapsedDays: 2 }],
      nextTarget: { kilogram: 3, weight: 88.2 },
      averageDaysPerBand: 15,
    })
    expect(result.netLossKg).toBeCloseTo(1.1)
    expect(result.averageDaysPerKg).toBeCloseTo(15 / 1.1)
  })

  it('uses exact decimal targets and orders repeated readings on the same Shanghai date', () => {
    const result = weightMilestones([
      measured('2026-11-04T16:00:00Z', 32.3, false, 'earlier'),
      measured('2026-11-05T10:00:00+08:00', 31.3),
      measured('2026-11-05T14:00:00+08:00', 30.3),
      measured('2026-11-04T16:00:00Z', 32.2, true, 'excluded'),
      measured('2026-11-04T16:00:00Z', 32.1, false, 'later'),
    ])
    expect(result).toMatchObject({
      period: { start: { day: '2026-11-05', weight: 32.3 }, elapsedDays: 0 },
      achievements: [
        { firstKilogram: 1, lastTarget: 31.3, elapsedDays: 0 },
        { firstKilogram: 2, lastTarget: 30.3, elapsedDays: 0 },
      ],
      averageDaysPerKg: 0,
      averageDaysPerBand: 0,
    })
  })

  it('handles an empty period, an unfinished goal, and weight regain past the start', () => {
    expect(weightMilestones([])).toMatchObject({
      period: null,
      netLossKg: null,
      achievements: [],
      nextTarget: null,
      averageDaysPerKg: null,
      averageDaysPerBand: null,
    })
    const only = measured('2026-11-05T08:00:00+08:00', 80.9)
    expect(weightMilestones([only])).toMatchObject({
      netLossKg: 0,
      completedKilograms: 0,
      nextTarget: { kilogram: 1, weight: 79.9 },
      averageDaysPerKg: null,
      averageDaysPerBand: null,
    })
    const regained = weightMilestones([
      only,
      measured('2026-11-09T08:00:00+08:00', 79.9),
      measured('2026-11-12T08:00:00+08:00', 81.9),
    ])
    expect(regained).toMatchObject({
      netLossKg: -1,
      completedKilograms: 1,
      averageDaysPerKg: null,
      averageDaysPerBand: null,
    })
  })
})
