import { describe, expect, it } from 'vitest'
import { dailyEnergy, healthDay, workoutType } from '../../src/health/activity-contracts'
import { cloudBatch } from '../../src/health/mifit'
import { resolveNutrition } from '../../src/health/nutrition-log'

const at = '2026-11-30T07:00:00.000Z'

describe('personal health sources and energy', () => {
  it('recognizes stored Xiaomi codes and keeps distinct unrecognized workouts filterable', () => {
    expect(workoutType({ sport: null, sportCode: 2 })).toBe('walking')
    expect(workoutType({ sport: null, sportCode: 15 })).toBe('hiking')
    expect(workoutType({ sport: 'swimming', sportCode: 10 })).toBe('open_water_swimming')
    expect(workoutType({ sport: 'tennis', sportCode: null })).toBe('tennis')
    expect(workoutType({ sport: null, sportCode: 9_999 })).toBe('unknown:9999')
    expect(workoutType({ sport: null, sportCode: null })).toBe('unknown')
  })

  it('uses the last valid same-day S400 measurement, falls back to Mi Fitness, and counts website meals only', () => {
    const body = [
      {
        measuredAt: '2026-11-28T07:00:00+08:00',
        basalMetabolism: 1750,
        source: 'smartscale',
        excluded: false,
      },
      {
        measuredAt: '2026-11-28T08:00:00+08:00',
        basalMetabolism: 1780,
        source: 'smartscale',
        excluded: false,
      },
      {
        measuredAt: '2026-11-28T09:00:00+08:00',
        basalMetabolism: null,
        source: 'smartscale',
        excluded: false,
      },
      {
        measuredAt: '2026-11-28T10:00:00+08:00',
        basalMetabolism: 1970,
        source: 'smartscale',
        excluded: true,
      },
      {
        measuredAt: '2026-11-28T11:00:00+08:00',
        basalMetabolism: 2000,
        source: 'manual',
        excluded: false,
      },
    ] as const
    const energy = cloudBatch(
      'consumption',
      {
        notes: [],
        records: [
          { date: '2026-11-28', resting_kcal: 1869, active_kcal: 400, intake_kcal: 9000 },
          { date: '2026-11-29', resting_kcal: 1869, active_kcal: 300, intake_kcal: 9000 },
          { date: '2026-11-30', resting_kcal: null, active_kcal: 300, intake_kcal: 9000 },
        ],
      },
      at,
    )
    if (energy.kind !== 'energy') throw new Error('Unexpected test data')
    expect(
      dailyEnergy(
        {
          energy: energy.records,
          meals: [
            {
              date: '2026-11-28',
              entries: [
                { meal: 'breakfast', source: 'automatic', kcal: 500 },
                { meal: 'dinner', source: 'manual', kcal: 600 },
              ],
            },
          ],
        },
        body,
      ),
    ).toMatchObject([
      {
        date: '2026-11-28',
        resting: 1780,
        active: 400,
        source: 's400',
        intake: 1100,
        total: 2180,
        deficit: 1080,
      },
      {
        date: '2026-11-29',
        resting: 1869,
        source: 'mifit',
        intake: null,
        total: 2169,
        deficit: null,
      },
      { date: '2026-11-30', resting: null, source: null, total: null, deficit: null },
    ])
  })

  it('preserves the historical preset, explicit zero, and skips when the schedule changes', () => {
    const result = resolveNutrition(
      '2026-11-27',
      '2026-11-30',
      [
        { date: '2026-11-28', meal: 'breakfast', kcal: null },
        { date: '2026-11-29', meal: 'breakfast', kcal: 0 },
      ],
      [
        { date: '2026-11-26', meal: 'breakfast', kcal: 450 },
        { date: '2026-11-28', meal: 'dinner', kcal: 550 },
        { date: '2026-11-29', meal: 'breakfast', kcal: 500 },
        { date: '2026-11-30', meal: 'dinner', kcal: null },
      ],
    )
    expect(
      result.meals.map((day) => day.entries.map((entry) => [entry.meal, entry.kcal, entry.source])),
    ).toEqual([
      [['breakfast', 450, 'automatic']],
      [
        ['breakfast', null, 'skipped'],
        ['dinner', 550, 'automatic'],
      ],
      [
        ['breakfast', 0, 'manual'],
        ['dinner', 550, 'automatic'],
      ],
      [['breakfast', 500, 'automatic']],
    ])
    expect(result.presets).toEqual([{ meal: 'breakfast', kcal: 500 }])
    expect(healthDay(new Date('2026-11-29T17:00:00Z'))).toBe('2026-11-30')
  })

  it('keeps unknown sport codes and flags anomalous sleep summaries', () => {
    const result = cloudBatch(
      'sleep',
      {
        notes: [],
        records: [
          {
            date: '2026-11-30',
            asleep_min: 300,
            deep_min: null,
            light_min: null,
            rem_min: null,
            awake_min: null,
            avg_hr_bpm: 31,
            min_hr_bpm: 58,
            max_hr_bpm: 80,
            avg_spo2_pct: 48,
            min_spo2_pct: 94,
            max_spo2_pct: 97,
            sessions: [],
          },
        ],
      },
      at,
    )
    expect(result.records[0]).toMatchObject({ invalidBpm: true, invalidSpo2: true, asleepMin: 300 })
    expect(
      cloudBatch(
        'workouts',
        {
          notes: [],
          records: [
            {
              start_epoch_s: 1796020000,
              end_epoch_s: 1796020123,
              utc_offset_s: 28800,
              sport: null,
              source_sport_code: 15,
              duration_s: 123,
              distance_m: null,
              active_kcal: 15,
              total_kcal: 25,
              steps: null,
              avg_hr_bpm: 110,
              max_hr_bpm: 120,
            },
          ],
        },
        at,
      ).records[0],
    ).toMatchObject({ sport: null, sportCode: 15 })
  })
})
