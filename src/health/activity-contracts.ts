import { z } from 'zod'
import { healthTimeZone, type Measurement } from './contracts'

const dayFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: healthTimeZone })
export const healthDay = (date: Date) => dayFormatter.format(date)
export const shiftDay = (day: string, days: number) =>
  new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10)

export function weekStart(day: string) {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay()
  return shiftDay(day, -((weekday + 6) % 7))
}

export const healthKinds = ['energy', 'steps', 'workouts', 'heartRate', 'sleep'] as const
export const healthKind = z.enum(healthKinds)
export type HealthKind = z.infer<typeof healthKind>

const quantity = z.number().nonnegative().nullable()
const epoch = z.number().int().positive().max(4_102_444_800)
const bpm = z.number().int().positive().max(350).nullable()
const percent = z.number().min(0).max(100).nullable()

export const energySchema = z.object({
  date: z.iso.date(),
  restingKcal: quantity,
  activeKcal: quantity,
})
export const stepsSchema = z.object({
  date: z.iso.date(),
  steps: z.number().int().nonnegative(),
  distanceM: quantity,
  stepKcal: quantity,
})
export const workoutSchema = z.object({
  start: epoch,
  end: epoch.nullable(),
  offsetSeconds: z.number().int().nullable(),
  sport: z
    .string()
    .regex(/^[a-z][a-z_]{0,39}$/)
    .nullable(),
  sportCode: z.number().int().nullable(),
  durationSeconds: quantity,
  distanceM: quantity,
  activeKcal: quantity,
  totalKcal: quantity,
  steps: quantity,
  avgBpm: bpm,
  maxBpm: bpm,
})
export const heartPointSchema = z.object({
  time: epoch,
  bpm: bpm.unwrap(),
  kind: z.number().int().nullable(),
})
const sleepSessionSchema = z.object({
  start: epoch,
  end: epoch,
  offsetSeconds: z.number().int().nullable(),
  asleepMin: quantity,
  stages: z
    .array(
      z.object({
        start: epoch,
        end: epoch,
        stage: z.enum(['deep', 'light', 'rem', 'awake', 'unknown']),
      }),
    )
    .max(2_000),
})
export const sleepSchema = z.object({
  date: z.iso.date(),
  asleepMin: quantity,
  deepMin: quantity,
  lightMin: quantity,
  remMin: quantity,
  awakeMin: quantity,
  avgBpm: bpm,
  minBpm: bpm,
  maxBpm: bpm,
  avgSpo2: percent,
  minSpo2: percent,
  maxSpo2: percent,
  invalidBpm: z.boolean(),
  invalidSpo2: z.boolean(),
  sessions: z.array(sleepSessionSchema).max(100),
})

const heartDaySchema = z.object({
  date: z.iso.date(),
  samples: z.number().int().positive(),
  min: bpm.unwrap(),
  max: bpm.unwrap(),
})
const syncSchema = z.object({
  kind: healthKind,
  at: z.iso.datetime(),
  partial: z.boolean(),
})
export const mealTypes = ['breakfast', 'lunch', 'dinner', 'snack'] as const
export const mealType = z.enum(mealTypes)
export type MealType = z.infer<typeof mealType>
export const mealKcal = z.number().int().min(0).max(20_000)
const mealEntry = z.object({
  meal: mealType,
  kcal: mealKcal.nullable(),
  source: z.enum(['manual', 'automatic', 'skipped']),
})
export const mealDay = z.object({ date: z.iso.date(), entries: z.array(mealEntry) })
export type MealDay = z.infer<typeof mealDay>
export const mealUpdate = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('record'),
      date: z.iso.date(),
      meal: mealType,
      kcal: mealKcal.nullable(),
    })
    .strict(),
  z.object({ action: z.literal('restore'), date: z.iso.date(), meal: mealType }).strict(),
  z.object({ action: z.literal('preset'), meal: mealType, kcal: mealKcal.nullable() }).strict(),
])
export type MealUpdate = z.infer<typeof mealUpdate>

export const healthSummarySchema = z.object({
  efficiencyStart: z.iso.date().optional(),
  earlier: z.object({ energy: z.array(energySchema), meals: z.array(mealDay) }).optional(),
  today: z.iso.date(),
  energy: z.array(energySchema),
  steps: z.array(stepsSchema),
  workouts: z.array(workoutSchema),
  heartRate: z.array(heartDaySchema),
  sleep: z.array(sleepSchema),
  sync: z.array(syncSchema),
  meals: z.array(mealDay),
  presets: z.array(z.object({ meal: mealType, kcal: mealKcal })),
})
export const nutritionPatchSchema = healthSummarySchema
  .pick({ today: true, meals: true, presets: true })
  .strict()
export function mealDateAllowed(date: string, today: string) {
  return date >= shiftDay(today, -89) && date <= today
}
export type HealthSummary = z.infer<typeof healthSummarySchema>
export type Workout = z.infer<typeof workoutSchema>
export type HeartPoint = z.infer<typeof heartPointSchema>
export type SleepDay = z.infer<typeof sleepSchema>

export const healthBatch = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('energy'),
    at: z.iso.datetime(),
    partial: z.boolean(),
    records: z.array(energySchema),
  }),
  z.object({
    kind: z.literal('steps'),
    at: z.iso.datetime(),
    partial: z.boolean(),
    records: z.array(stepsSchema),
  }),
  z.object({
    kind: z.literal('workouts'),
    at: z.iso.datetime(),
    partial: z.boolean(),
    records: z.array(workoutSchema),
  }),
  z.object({
    kind: z.literal('heartRate'),
    at: z.iso.datetime(),
    partial: z.boolean(),
    records: z.array(heartPointSchema),
  }),
  z.object({
    kind: z.literal('sleep'),
    at: z.iso.datetime(),
    partial: z.boolean(),
    records: z.array(sleepSchema),
  }),
])
export type HealthBatch = z.infer<typeof healthBatch>

export type ScaleEnergy = Pick<
  Measurement,
  'source' | 'excluded' | 'measuredAt' | 'basalMetabolism'
>

export function dailyEnergy(
  summary: Pick<HealthSummary, 'energy' | 'meals'>,
  measurements: readonly ScaleEnergy[],
) {
  const scaleByDay = new Map<string, ScaleEnergy>()
  for (const sample of measurements) {
    if (sample.source !== 'smartscale' || sample.excluded || sample.basalMetabolism === null)
      continue
    const date = healthDay(new Date(sample.measuredAt))
    const previous = scaleByDay.get(date)
    if (!previous || Date.parse(previous.measuredAt) < Date.parse(sample.measuredAt))
      scaleByDay.set(date, sample)
  }
  const energyByDay = new Map(summary.energy.map((record) => [record.date, record]))
  const mealsByDay = new Map(
    summary.meals.map((day) => [
      day.date,
      day.entries.flatMap((entry) => (entry.kcal === null ? [] : [entry.kcal])),
    ]),
  )
  return [...new Set([...scaleByDay.keys(), ...energyByDay.keys(), ...mealsByDay.keys()])]
    .sort()
    .map((date) => {
      const scale = scaleByDay.get(date)
      const cloud = energyByDay.get(date)
      const resting = scale?.basalMetabolism ?? cloud?.restingKcal ?? null
      const active = cloud?.activeKcal ?? null
      const meals = mealsByDay.get(date)
      const intake = meals?.length ? meals.reduce((total, kcal) => total + kcal, 0) : null
      const total = resting === null || active === null ? null : resting + active
      const deficit = total === null || intake === null ? null : total - intake
      const source = scale ? 's400' : resting !== null ? 'mifit' : null
      return {
        date,
        resting,
        active,
        total,
        intake,
        deficit,
        source,
        measuredAt: scale?.measuredAt,
      }
    })
}

// Xiaomi MIoT Watch 6 sport-type values, plus strength training verified by mifit 0.4.0.
const xiaomiWorkoutTypes = {
  1: 'running',
  2: 'walking',
  3: 'treadmill',
  4: 'mountaineering',
  6: 'biking',
  7: 'stationary_biking',
  8: 'free_training',
  9: 'pool_swimming',
  10: 'open_water_swimming',
  11: 'elliptical',
  12: 'yoga',
  13: 'rowing',
  14: 'jump_rope',
  15: 'hiking',
  300: 'stair_climbing_machine',
  301: 'stair_climbing',
  302: 'stepper',
  308: 'strength_training',
  311: 'physical_training',
  313: 'dumbbell_training',
  314: 'barbell_training',
  324: 'spinning',
} as const

type XiaomiWorkoutType = (typeof xiaomiWorkoutTypes)[keyof typeof xiaomiWorkoutTypes]
const xiaomiWorkoutTypeByCode = new Map<number, XiaomiWorkoutType>(
  Object.entries(xiaomiWorkoutTypes).map(([code, sport]) => [Number(code), sport]),
)
export type KnownWorkoutType = XiaomiWorkoutType | 'unknown' | 'swimming'

export function workoutType({ sport, sportCode }: Pick<Workout, 'sport' | 'sportCode'>) {
  if (sportCode === null) return sport ?? 'unknown'
  return xiaomiWorkoutTypeByCode.get(sportCode) ?? sport ?? `unknown:${sportCode}`
}
