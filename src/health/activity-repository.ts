import { and, asc, eq, gte, sql } from 'drizzle-orm'
import { createDatabaseClient } from '../database/client'
import {
  healthRecords,
  healthSync,
  nutritionEntries,
  nutritionPresets,
} from '../database/health-activity-schema'
import {
  energySchema,
  type HealthBatch,
  healthDay,
  healthSummarySchema,
  heartPointSchema,
  type MealUpdate,
  shiftDay,
} from './activity-contracts'
import { resolveNutrition } from './nutrition-log'

// Fixed independently of weightMilestoneStart. Keep this owner date out of public bundles.
const efficiencyStart = '2026-11-30'

function recordLocation(record: HealthBatch['records'][number]) {
  if ('date' in record) return { key: record.date, date: record.date }
  const epoch = 'time' in record ? record.time : record.start
  return { key: String(epoch), date: healthDay(new Date(epoch * 1000)) }
}

export class HealthActivityRepository {
  readonly #client: ReturnType<typeof createDatabaseClient>

  constructor(connectionString: string) {
    this.#client = createDatabaseClient({
      connectionString,
      applicationName: 'personal-health',
      maxConnections: 2,
    })
  }

  close() {
    return this.#client.close()
  }

  async save(batch: HealthBatch) {
    const collectedAt = new Date(batch.at)
    // De-duplicate within the batch before PostgreSQL's conflict clause.
    const rows = new Map(
      batch.records.map((record) => {
        const { key, date } = recordLocation(record)
        return [key, { kind: batch.kind, sourceKey: key, date, payload: record, collectedAt }]
      }),
    )
    return this.#client.database.transaction(async (tx) => {
      const items = [...rows.values()].sort((a, b) => a.sourceKey.localeCompare(b.sourceKey))
      for (let offset = 0; offset < items.length; offset += 500) {
        await tx
          .insert(healthRecords)
          .values(items.slice(offset, offset + 500))
          .onConflictDoUpdate({
            target: [healthRecords.kind, healthRecords.sourceKey],
            set: {
              payload: sql`excluded.payload`,
              collectedAt: sql`excluded.collected_at`,
              date: sql`excluded.local_date`,
            },
            setWhere: sql`${healthRecords.collectedAt} <= excluded.collected_at`,
          })
      }
      await tx
        .insert(healthSync)
        .values({ kind: batch.kind, at: collectedAt, partial: batch.partial })
        .onConflictDoUpdate({
          target: healthSync.kind,
          set: { at: collectedAt, partial: batch.partial },
          setWhere: sql`${healthSync.at} <= excluded.at`,
        })
      return items.length
    })
  }

  async summary(now = new Date()) {
    const today = healthDay(now)
    const start = shiftDay(today, -89)
    return this.#client.database.transaction(
      async (tx) => {
        await tx.execute(sql`SET LOCAL ROLE site_control_api`)
        const records = await tx
          .select({ kind: healthRecords.kind, payload: healthRecords.payload })
          .from(healthRecords)
          .where(
            sql`${healthRecords.kind} = 'energy' OR (${healthRecords.kind} <> 'heartRate' AND ${healthRecords.date} >= ${start})`,
          )
          .orderBy(asc(healthRecords.date), asc(healthRecords.sourceKey))
        const heartRate = await tx
          .select({
            date: healthRecords.date,
            samples: sql<number>`count(*)::int`,
            min: sql<number>`min((${healthRecords.payload}->>'bpm')::int)`,
            max: sql<number>`max((${healthRecords.payload}->>'bpm')::int)`,
          })
          .from(healthRecords)
          .where(and(eq(healthRecords.kind, 'heartRate'), gte(healthRecords.date, start)))
          .groupBy(healthRecords.date)
          .orderBy(healthRecords.date)
        const sync = await tx.select().from(healthSync).orderBy(healthSync.kind)
        const entries = await tx
          .select()
          .from(nutritionEntries)
          .where(sql`${nutritionEntries.date} <= ${today}`)
        const presets = await tx
          .select()
          .from(nutritionPresets)
          .where(sql`${nutritionPresets.date} <= ${today}`)
        const byKind = (kind: HealthBatch['kind']) =>
          records.filter((row) => row.kind === kind).map((row) => row.payload)
        // Keep the existing 90-day dashboard window separate from historical analysis.
        const energy = energySchema.array().parse(byKind('energy'))
        const nutrition = resolveNutrition(
          energy[0] && energy[0].date < start ? energy[0].date : start,
          today,
          entries,
          presets,
        )
        return healthSummarySchema.parse({
          efficiencyStart,
          earlier: {
            energy: energy.filter((day) => day.date < start),
            meals: nutrition.meals.filter((day) => day.date < start),
          },
          today,
          energy: energy.filter((day) => day.date >= start),
          steps: byKind('steps'),
          workouts: byKind('workouts'),
          sleep: byKind('sleep'),
          heartRate,
          presets: nutrition.presets,
          meals: nutrition.meals.filter((day) => day.date >= start),
          sync: sync.map((row) => ({ ...row, at: row.at.toISOString() })),
        })
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    )
  }

  async nutrition(today: string) {
    const start = shiftDay(today, -89)
    return this.#client.database.transaction(
      async (tx) => {
        await tx.execute(sql`SET LOCAL ROLE site_control_api`)
        const entries = await tx
          .select()
          .from(nutritionEntries)
          .where(sql`${nutritionEntries.date} BETWEEN ${start} AND ${today}`)
        const presets = await tx
          .select()
          .from(nutritionPresets)
          .where(sql`${nutritionPresets.date} <= ${today}`)
        return { today, ...resolveNutrition(start, today, entries, presets) }
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    )
  }

  async saveMeal(input: MealUpdate, today: string) {
    await this.#client.database.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL ROLE site_control_api`)
      if (input.action === 'preset') {
        await tx
          .insert(nutritionPresets)
          .values({ date: today, meal: input.meal, kcal: input.kcal })
          .onConflictDoUpdate({
            target: [nutritionPresets.date, nutritionPresets.meal],
            set: { kcal: input.kcal },
          })
      } else if (input.action === 'restore') {
        await tx
          .delete(nutritionEntries)
          .where(and(eq(nutritionEntries.date, input.date), eq(nutritionEntries.meal, input.meal)))
      } else {
        await tx
          .insert(nutritionEntries)
          .values({ date: input.date, meal: input.meal, kcal: input.kcal })
          .onConflictDoUpdate({
            target: [nutritionEntries.date, nutritionEntries.meal],
            set: { kcal: input.kcal },
          })
      }
    })
  }

  async heartDay(date: string) {
    return this.#client.database.transaction(
      async (tx) => {
        await tx.execute(sql`SET LOCAL ROLE site_control_api`)
        const rows = await tx
          .select({ payload: healthRecords.payload })
          .from(healthRecords)
          .where(and(eq(healthRecords.kind, 'heartRate'), eq(healthRecords.date, date)))
          .orderBy(asc(healthRecords.sourceKey))
        return rows
          .map((row) => heartPointSchema.parse(row.payload))
          .sort((a, b) => a.time - b.time)
      },
      { accessMode: 'read only' },
    )
  }
}
