import { asc, sql } from 'drizzle-orm'
import type { createDatabaseClient } from '../database/client'
import {
  healthRecords,
  healthSync,
  nutritionEntries,
  nutritionPresets,
} from '../database/health-activity-schema'
import { dailyEnergy, healthDay } from './activity-contracts'
import { type HealthReferenceProfile, healthTimeZone } from './contracts'
import { healthExportSchema } from './export-contracts'
import { resolveNutrition } from './nutrition-log'
import { ownerHealthPlan } from './owner-plan'
import { readHealthSnapshot } from './repository'

type ExportOptions = Readonly<{
  referenceProfile?: HealthReferenceProfile | undefined
  now?: Date
}>

export async function readHealthExport(
  client: ReturnType<typeof createDatabaseClient>,
  options: ExportOptions = {},
) {
  const now = options.now ?? new Date()
  const today = healthDay(now)
  return client.database.transaction(
    async (tx) => {
      await tx.execute(sql`SET LOCAL ROLE site_control_api`)
      const snapshot = await readHealthSnapshot(tx)
      const records = await tx
        .select({ kind: healthRecords.kind, payload: healthRecords.payload })
        .from(healthRecords)
        .orderBy(asc(healthRecords.date), asc(healthRecords.sourceKey))
      const sync = await tx.select().from(healthSync).orderBy(healthSync.kind)
      const mealEntries = await tx
        .select()
        .from(nutritionEntries)
        .orderBy(nutritionEntries.date, nutritionEntries.meal)
      const mealPresetHistory = await tx
        .select()
        .from(nutritionPresets)
        .orderBy(nutritionPresets.date, nutritionPresets.meal)
      const firstMealDate =
        [mealEntries[0]?.date, mealPresetHistory[0]?.date, today]
          .filter((date) => date !== undefined)
          .sort()[0] ?? today
      const byKind = (kind: (typeof records)[number]['kind']) =>
        records.filter((row) => row.kind === kind).map((row) => row.payload)
      const activity = healthExportSchema.shape.activity.parse({
        today,
        energy: byKind('energy'),
        steps: byKind('steps'),
        workouts: byKind('workouts'),
        sleep: byKind('sleep'),
        heartRate: byKind('heartRate'),
        sync: sync.map((row) => ({ ...row, at: row.at.toISOString() })),
        ...resolveNutrition(firstMealDate, today, mealEntries, mealPresetHistory),
        mealEntries,
        mealPresetHistory,
      })
      activity.heartRate.sort((a, b) => a.time - b.time)
      const { plan, nutritionPlan, referenceProfile } = ownerHealthPlan(
        'zh-cn',
        snapshot.planOverrides,
        options.referenceProfile,
      )
      return healthExportSchema.parse({
        format: 'tungchiahui-health',
        schemaVersion: 2,
        exportedAt: now.toISOString(),
        timeZone: healthTimeZone,
        ...snapshot,
        plan,
        nutritionPlan,
        referenceProfile,
        activity,
        dailyEnergy: dailyEnergy(activity, snapshot.measurements),
      })
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  )
}
