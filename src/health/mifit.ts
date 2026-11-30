import { z } from 'zod'
import {
  energySchema,
  type HealthBatch,
  heartPointSchema,
  sleepSchema,
  stepsSchema,
  workoutSchema,
} from './activity-contracts'

const amount = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
const rowsSchema = z.array(z.unknown())
const wireObject = z.record(z.string(), z.unknown())

const domainKinds = {
  consumption: 'energy',
  steps: 'steps',
  workouts: 'workouts',
  heart_rate: 'heartRate',
  sleep: 'sleep',
} as const
export type CloudDomain = keyof typeof domainKinds
export const cloudDomains = Object.keys(domainKinds) as CloudDomain[]

const cloudExport = z.object({ records: rowsSchema, notes: z.array(z.string()) })
function matchesAverage(avg: number | null, min: number | null, max: number | null) {
  return avg === null || ((min === null || avg >= min) && (max === null || avg <= max))
}

export function cloudBatch(domain: CloudDomain, input: unknown, at: string): HealthBatch {
  const data = cloudExport.parse(input)
  let partial = data.notes.length > 0
  const collect = <T>(
    schema: z.ZodType<T>,
    convert: (x: Record<string, unknown>) => unknown,
  ): T[] => {
    const records: T[] = []
    for (const input of data.records) {
      const row = wireObject.safeParse(input)
      if (row.success) {
        const result = schema.safeParse(convert(row.data))
        if (result.success) {
          records.push(result.data)
          continue
        }
      }
      partial = true
    }
    if (records.length === 0 && partial) throw new Error('cloud_export_incomplete')
    return records
  }
  switch (domain) {
    case 'consumption': {
      const records = collect(energySchema, (x) => ({
        date: x.date,
        restingKcal: x.resting_kcal,
        activeKcal: x.active_kcal,
      }))
      return { kind: 'energy', at, partial, records }
    }
    case 'steps': {
      const records = collect(stepsSchema, (x) => ({
        date: x.date,
        steps: x.steps,
        distanceM: x.distance_m,
        stepKcal: x.step_calories,
      }))
      return { kind: 'steps', at, partial, records }
    }
    case 'workouts': {
      const records = collect(workoutSchema, (x) => ({
        start: x.start_epoch_s,
        end: x.end_epoch_s,
        offsetSeconds: x.utc_offset_s,
        sport: x.sport,
        sportCode: x.source_sport_code,
        durationSeconds: x.duration_s,
        distanceM: x.distance_m,
        activeKcal: x.active_kcal,
        totalKcal: x.total_kcal,
        steps: x.steps,
        avgBpm: x.avg_hr_bpm,
        maxBpm: x.max_hr_bpm,
      }))
      return { kind: 'workouts', at, partial, records }
    }
    case 'heart_rate': {
      const records = collect(heartPointSchema, (x) => ({
        time: x.epoch_s,
        bpm: x.bpm,
        kind: x.kind,
      }))
      return { kind: 'heartRate', at, partial, records }
    }
    case 'sleep': {
      const records = collect(sleepSchema, (x) => {
        const avgBpm = amount(x.avg_hr_bpm)
        const minBpm = amount(x.min_hr_bpm)
        const maxBpm = amount(x.max_hr_bpm)
        const avgSpo2 = amount(x.avg_spo2_pct)
        const minSpo2 = amount(x.min_spo2_pct)
        const maxSpo2 = amount(x.max_spo2_pct)
        const invalidBpm =
          !matchesAverage(avgBpm, minBpm, maxBpm) ||
          (minBpm !== null && maxBpm !== null && minBpm > maxBpm)
        const invalidSpo2 =
          !matchesAverage(avgSpo2, minSpo2, maxSpo2) ||
          (minSpo2 !== null && maxSpo2 !== null && minSpo2 > maxSpo2)
        return {
          date: x.date,
          asleepMin: x.asleep_min,
          deepMin: x.deep_min,
          lightMin: x.light_min,
          remMin: x.rem_min,
          awakeMin: x.awake_min,
          minBpm,
          maxBpm,
          minSpo2,
          maxSpo2,
          avgBpm,
          avgSpo2,
          invalidBpm,
          invalidSpo2,
          sessions: Array.isArray(x.sessions)
            ? x.sessions.map((item: unknown) => {
                const parsed = wireObject.safeParse(item)
                if (!parsed.success) return null
                const itemData = parsed.data
                return {
                  start: itemData.start_epoch_s,
                  end: itemData.end_epoch_s,
                  offsetSeconds: itemData.utc_offset_s,
                  asleepMin: itemData.asleep_min,
                  stages: Array.isArray(itemData.stages)
                    ? itemData.stages.map((stage: unknown) => {
                        const segment = wireObject.safeParse(stage)
                        return segment.success
                          ? {
                              start: segment.data.start_epoch_s,
                              end: segment.data.end_epoch_s,
                              stage: segment.data.stage,
                            }
                          : null
                      })
                    : itemData.stages,
                }
              })
            : x.sessions,
        }
      })
      return { kind: 'sleep', at, partial, records }
    }
  }
}
