import { z } from 'zod'
import { healthSummarySchema, heartPointSchema, mealKcal, mealType } from './activity-contracts'
import { healthTimeZone, ownerHealthSnapshotSchema } from './contracts'

const mealSetting = z.object({ date: z.iso.date(), meal: mealType, kcal: mealKcal.nullable() })

export const healthExportSchema = ownerHealthSnapshotSchema
  .omit({ planMessages: true })
  .extend({
    format: z.literal('tungchiahui-health'),
    schemaVersion: z.literal(2),
    exportedAt: z.iso.datetime(),
    timeZone: z.literal(healthTimeZone),
    activity: healthSummarySchema
      .omit({ heartRate: true, earlier: true, efficiencyStart: true })
      .extend({
        heartRate: z.array(heartPointSchema),
        mealEntries: z.array(mealSetting),
        mealPresetHistory: z.array(mealSetting),
      }),
    dailyEnergy: z.array(
      z.object({
        date: z.iso.date(),
        resting: z.number().nullable(),
        active: z.number().nullable(),
        total: z.number().nullable(),
        intake: z.number().nullable(),
        deficit: z.number().nullable(),
        source: z.enum(['s400', 'mifit']).nullable(),
        measuredAt: z.iso.datetime().optional(),
      }),
    ),
  })
  .strict()
