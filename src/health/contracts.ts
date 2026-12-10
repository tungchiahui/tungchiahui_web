import { z } from 'zod'
import { nutritionPlanSchema } from './nutrition-plan'

export const healthTimeZone = 'Asia/Shanghai'
export const metricDefinitions = [
  { key: 'weight', unit: 'kg', min: 1, max: 500 },
  { key: 'bmi', unit: 'index', min: 1, max: 150 },
  { key: 'bodyFat', unit: 'percent', min: 0, max: 100 },
  { key: 'bodyWater', unit: 'percent', min: 0, max: 100 },
  { key: 'muscleMass', unit: 'kg', min: 0, max: 400 },
  { key: 'skeletalMuscleMass', unit: 'kg', min: 0, max: 400 },
  { key: 'boneMass', unit: 'kg', min: 0, max: 50 },
  { key: 'proteinMass', unit: 'kg', min: 0, max: 200 },
  { key: 'visceralFat', unit: 'level', min: 0, max: 100 },
  { key: 'heartRate', unit: 'bpm', min: 1, max: 300 },
  { key: 'basalMetabolism', unit: 'kcal', min: 1, max: 10000 },
  { key: 'metabolicAge', unit: 'years', min: 1, max: 150 },
  { key: 'physiqueRating', unit: 'rating', min: 0, max: 100 },
  { key: 'bodyScore', unit: 'points', min: 0, max: 100 },
  { key: 'height', unit: 'cm', min: 20, max: 300 },
  { key: 'waist', unit: 'cm', min: 10, max: 400 },
] as const
export type MetricKey = (typeof metricDefinitions)[number]['key']
const nullableMetric = (min: number, max: number) =>
  z.number().finite().min(min).max(max).nullable()
export const metricsSchema = z.object({
  weight: nullableMetric(1, 500),
  bmi: nullableMetric(1, 150),
  bodyFat: nullableMetric(0, 100),
  bodyWater: nullableMetric(0, 100),
  muscleMass: nullableMetric(0, 400),
  skeletalMuscleMass: nullableMetric(0, 400),
  boneMass: nullableMetric(0, 50),
  proteinMass: nullableMetric(0, 200),
  visceralFat: nullableMetric(0, 100),
  heartRate: nullableMetric(1, 300),
  basalMetabolism: nullableMetric(1, 10000),
  metabolicAge: nullableMetric(1, 150),
  physiqueRating: nullableMetric(0, 100),
  bodyScore: nullableMetric(0, 100),
  height: nullableMetric(20, 300),
  waist: nullableMetric(10, 400),
})
export const emptyMetrics = metricsSchema.parse(
  Object.fromEntries(metricDefinitions.map(({ key }) => [key, null])),
)
export const measurementInputSchema = metricsSchema
  .extend({
    measuredAt: z.iso
      .datetime({ offset: true })
      .transform((value) => new Date(value).toISOString()),
    timePrecision: z.enum(['date', 'datetime']),
    note: z.string().max(10000).nullable(),
    excluded: z.boolean(),
  })
  .strict()
  .superRefine((record, ctx) => {
    if (record.timePrecision === 'date' && !/T16:00:00\.000Z$/.test(record.measuredAt))
      ctx.addIssue({
        code: 'custom',
        message: 'date precision requires Asia/Shanghai midnight',
        path: ['measuredAt'],
      })
    if (!record.note?.trim() && !metricDefinitions.some(({ key }) => record[key] !== null))
      ctx.addIssue({ code: 'custom', message: 'measurement or note required' })
  })
export const measurementSchema = measurementInputSchema
  .safeExtend({
    id: z.uuid(),
    source: z.enum(['manual_legacy', 'manual', 'smartscale']),
    sourceRecordKey: z.string().min(1).max(500).nullable(),
    rawPayload: z.record(z.string(), z.json()).nullable(),
    revision: z.number().int().nonnegative(),
    createdAt: z.iso.datetime({ offset: true }),
    updatedAt: z.iso.datetime({ offset: true }),
  })
  .superRefine((record, ctx) => {
    if ((record.source === 'manual') !== (record.sourceRecordKey === null))
      ctx.addIssue({
        code: 'custom',
        message: 'source identity inconsistent',
        path: ['sourceRecordKey'],
      })
  })
export const planOverrideSchema = z
  .object({
    date: z.iso.date(),
    targetMin: z.number().min(35).max(250),
    targetMax: z.number().min(35).max(250),
  })
  .strict()
  .refine((row) => row.targetMin <= row.targetMax)
export const healthSnapshotSchema = z.object({
  measurements: z.array(measurementSchema),
  planOverrides: z.array(planOverrideSchema),
  revision: z.number().int().nonnegative(),
  sync: z.object({
    lastSuccessAt: z.iso.datetime().nullable(),
    sourceUpdatedAt: z.iso.datetime().nullable(),
    lastError: z.string().nullable(),
  }),
})
export const healthExchangeSchema = z
  .object({
    format: z.literal('tungchiahui-health'),
    schemaVersion: z.literal(1),
    exportedAt: z.iso.datetime({ offset: true }),
    timeZone: z.literal('Asia/Shanghai'),
    measurements: z.array(measurementSchema).max(50000),
    planOverrides: z.array(planOverrideSchema).max(10000),
  })
  .strict()
  .superRefine((data, ctx) => {
    const sourced = data.measurements.filter((row) => row.sourceRecordKey !== null)
    if (
      new Set(sourced.map((row) => `${row.source}:${row.sourceRecordKey}`)).size !==
        sourced.length ||
      new Set(data.measurements.map((row) => row.id)).size !== data.measurements.length ||
      new Set(data.planOverrides.map((row) => row.date)).size !== data.planOverrides.length
    )
      ctx.addIssue({ code: 'custom', message: 'duplicate identities in exchange file' })
  })
export type Measurement = z.infer<typeof measurementSchema>
export type MeasurementInput = z.infer<typeof measurementInputSchema>
export type HealthSnapshot = z.infer<typeof healthSnapshotSchema>
export type HealthExchange = z.infer<typeof healthExchangeSchema>
export const bodyTargetPointSchema = z
  .strictObject({
    date: z.iso.date(),
    weight: z.number().min(35).max(250),
    bodyFat: z.number().min(0).max(100),
    fatMass: z.number().nonnegative(),
    leanMass: z.number().positive(),
    muscleMass: z.number().positive(),
    skeletalMuscleMass: z.number().positive(),
    proteinMass: z.number().positive(),
    waterMass: z.number().positive(),
    bodyWater: z.number().min(0).max(100),
    bmi: z.number().positive(),
    basalMetabolism: z.number().positive(),
  })
  .refine(
    (point) =>
      Math.abs(point.weight - point.fatMass - point.leanMass) <= 0.15 &&
      point.skeletalMuscleMass <= point.muscleMass &&
      point.muscleMass <= point.leanMass &&
      point.proteinMass <= point.leanMass &&
      point.waterMass <= point.weight,
  )
export const bodyTargetPlanSchema = z
  .strictObject({
    versionDate: z.iso.date(),
    baselineDate: z.iso.date().optional(),
    points: z.array(bodyTargetPointSchema).min(2).max(100),
  })
  .refine(
    ({ baselineDate, points }) =>
      (!baselineDate || baselineDate < (points[0]?.date ?? '')) &&
      points.every((point, index) => index === 0 || point.date > (points[index - 1]?.date ?? '')),
  )
export type BodyTargetPoint = z.infer<typeof bodyTargetPointSchema>
export type BodyTargetPlan = z.infer<typeof bodyTargetPlanSchema>

export const healthPlanSchema = z
  .object({
    startWeight: z.number().positive(),
    goalWeight: z.number().positive(),
    longTermWeight: z.number().positive(),
    startDate: z.iso.date(),
    endDate: z.iso.date(),
    holdStart: z.iso.date(),
    holdEnd: z.iso.date(),
    targets: z.array(planOverrideSchema).min(2),
    checkpoint: z.object({ date: z.iso.date(), weight: z.number().positive() }).optional(),
    maintainAfterGoal: z.boolean().optional(),
    bodyTargets: bodyTargetPlanSchema.optional(),
    goalBodyTarget: bodyTargetPointSchema.optional(),
  })
  .superRefine((plan, context) => {
    if (
      !(
        plan.startDate < plan.holdStart &&
        plan.holdStart <= plan.holdEnd &&
        plan.holdEnd < plan.endDate
      ) ||
      plan.targets[0]?.date !== plan.startDate ||
      plan.targets.at(-1)?.date !== plan.endDate ||
      (plan.checkpoint !== undefined &&
        (plan.checkpoint.date <= plan.holdEnd ||
          plan.checkpoint.date >= plan.endDate ||
          !plan.targets.some(
            (point) =>
              point.date === plan.checkpoint?.date &&
              point.targetMin === plan.checkpoint.weight &&
              point.targetMax === plan.checkpoint.weight,
          ))) ||
      plan.targets.some(
        (point, index) => index > 0 && point.date <= (plan.targets[index - 1]?.date ?? ''),
      ) ||
      (plan.goalBodyTarget !== undefined &&
        (!plan.bodyTargets ||
          plan.goalBodyTarget.date !== plan.endDate ||
          plan.goalBodyTarget.weight !== plan.goalWeight ||
          plan.targets.at(-1)?.targetMin !== plan.goalWeight ||
          plan.targets.at(-1)?.targetMax !== plan.goalWeight)) ||
      plan.bodyTargets?.points.some(
        (point) =>
          point.date <= plan.holdEnd ||
          point.date >= plan.endDate ||
          !plan.targets.some(
            (weight) =>
              weight.date === point.date &&
              weight.targetMin === point.weight &&
              weight.targetMax === point.weight,
          ),
      )
    )
      context.addIssue({ code: 'custom', message: 'invalid plan chronology' })
  })
export type HealthPlan = z.infer<typeof healthPlanSchema>
const referenceParametersSchema = z.object({
  height: z.number().min(90).max(220),
  sex: z.enum(['male', 'female']),
})
const referenceRangeSchema = z
  .tuple([z.number().finite().positive(), z.number().finite().positive()])
  .refine(([lower, upper]) => lower < upper)
export const healthReportReferenceSchema = referenceParametersSchema
  .extend({
    measuredOn: z.iso.date(),
    age: z.number().int().min(18).max(79),
    weight: z.number().min(1).max(500),
    muscleMass: referenceRangeSchema,
    proteinPercentage: referenceRangeSchema,
    basalMetabolism: referenceRangeSchema,
    visceralFat: z
      .tuple([z.number().nonnegative(), z.number().positive(), z.number().positive()])
      .refine(([first, second, third]) => first < second && second < third && third <= 100),
  })
  .refine(
    (reference) =>
      reference.muscleMass[1] <= reference.weight && reference.proteinPercentage[1] <= 100,
  )
export const healthReferenceProfileSchema = referenceParametersSchema.extend({
  birthDate: z.iso.date(),
  reportReference: healthReportReferenceSchema.optional(),
})
export type HealthReferenceProfile = z.infer<typeof healthReferenceProfileSchema>
export const healthReferenceProfileJsonSchema = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z
    .string()
    .transform((value, context) => {
      try {
        return healthReferenceProfileSchema.parse(JSON.parse(value) as unknown)
      } catch {
        context.addIssue({ code: 'custom', message: 'Invalid private health reference profile' })
        return z.NEVER
      }
    })
    .optional(),
)
export const ownerHealthSnapshotSchema = healthSnapshotSchema.extend({
  plan: healthPlanSchema,
  planMessages: z.record(z.string(), z.string()),
  nutritionPlan: nutritionPlanSchema.optional(),
  referenceProfile: healthReferenceProfileSchema.optional(),
})
export type OwnerHealthSnapshot = z.infer<typeof ownerHealthSnapshotSchema>
export const healthImportPreviewSchema = z.object({
  revision: z.number().int().nonnegative(),
  added: z.number().int(),
  updated: z.number().int(),
  unchanged: z.number().int(),
  conflicts: z.number().int(),
  planChanges: z.number().int(),
})
const measurementDayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: healthTimeZone,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})
export function measurementDay(timestamp: string) {
  return measurementDayFormatter.format(new Date(timestamp))
}
