import { describe, expect, it } from 'vitest'
import { weightMilestones } from '../../src/health/weight-milestones'

const measured = (measuredAt: string, weight: number | null, excluded = false) => ({
  measuredAt: new Date(measuredAt).toISOString(),
  weight,
  excluded,
})

describe('weight milestones', () => {
  it('counts from November 5 in Shanghai and keeps each first lower-band reading', () => {
    const milestones = weightMilestones([
      measured('2026-11-20T08:00:00+08:00', 77.9),
      measured('2026-11-04T15:59:59Z', 82.1),
      measured('2026-11-04T16:00:00Z', 80.8),
      measured('2026-11-09T08:00:00+08:00', 79.9),
      measured('2026-11-13T08:00:00+08:00', 80.1),
      measured('2026-11-15T08:00:00+08:00', 78.8),
      measured('2026-11-16T08:00:00+08:00', 77.8, true),
      measured('2026-11-17T08:00:00+08:00', null),
    ])

    expect(milestones.steps.map(({ from, to, days }) => [from.band, to.band, days])).toEqual([
      [80, 79, 4],
      [79, 78, 6],
      [78, 77, 5],
    ])
    expect(milestones.steps[0]?.from).toEqual({ band: 80, weight: 80.8, day: '2026-11-05' })
    expect(milestones).toMatchObject({
      totalKg: 3,
      averageDays: 5,
      pending: { band: 77, weight: 77.9, day: '2026-11-20' },
    })
  })

  it('weights a skipped stretch by the integer bands crossed and counts same-day drops as zero days', () => {
    const milestones = weightMilestones([
      measured('2026-11-05T08:00:00+08:00', 80),
      measured('2026-11-11T08:00:00+08:00', 78.9),
      measured('2026-11-11T08:00:00+08:00', 79.1),
      measured('2026-11-11T10:00:00+08:00', 77.9),
      measured('2026-11-13T10:00:00+08:00', 79.2),
    ])

    expect(milestones.steps.map(({ from, to, days }) => [from.band, to.band, days])).toEqual([
      [80, 78, 6],
      [78, 77, 0],
    ])
    expect(milestones).toMatchObject({ totalKg: 3, averageDays: 2 })
  })

  it('keeps the average empty until a lower band is reached', () => {
    expect(weightMilestones([])).toMatchObject({ steps: [], totalKg: 0, averageDays: null })
    expect(weightMilestones([measured('2026-11-05T12:00:00+08:00', 80.9)])).toMatchObject({
      steps: [],
      totalKg: 0,
      averageDays: null,
      pending: { band: 80, weight: 80.9, day: '2026-11-05' },
    })
  })
})
