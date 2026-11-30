import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  primaryKey,
  text,
  timestamp,
} from 'drizzle-orm/pg-core'
import type { JsonValue } from '../domain/persistence'
import type { HealthKind, MealType } from '../health/activity-contracts'

import { healthSchema } from './health-schema'

export const healthRecords = healthSchema.table(
  'activity_records',
  {
    kind: text().$type<HealthKind>().notNull(),
    sourceKey: text('source_key').notNull(),
    date: date('local_date').notNull(),
    payload: jsonb().$type<Readonly<Record<string, JsonValue>>>().notNull(),
    collectedAt: timestamp('collected_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.kind, table.sourceKey] }),
    index('health_activity_records_kind_date_idx').on(table.kind, table.date),
    check(
      'health_activity_records_kind_check',
      sql`${table.kind} IN ('energy', 'steps', 'workouts', 'heartRate', 'sleep')`,
    ),
    check('health_activity_records_payload_check', sql`jsonb_typeof(${table.payload}) = 'object'`),
  ],
)

export const healthSync = healthSchema.table(
  'activity_sync',
  {
    kind: text().$type<HealthKind>().primaryKey(),
    at: timestamp({ withTimezone: true }).notNull(),
    partial: boolean().notNull(),
  },
  (table) => [
    check(
      'health_activity_sync_kind_check',
      sql`${table.kind} IN ('energy', 'steps', 'workouts', 'heartRate', 'sleep')`,
    ),
  ],
)

export const nutritionEntries = healthSchema.table(
  'meal_entries',
  {
    date: date('local_date').notNull(),
    meal: text().$type<MealType>().notNull(),
    kcal: integer(),
  },
  (table) => [
    primaryKey({ columns: [table.date, table.meal] }),
    check(
      'meal_entries_meal_check',
      sql`${table.meal} IN ('breakfast', 'lunch', 'dinner', 'snack')`,
    ),
    check('meal_entries_kcal_check', sql`${table.kcal} BETWEEN 0 AND 20000`),
  ],
)

export const nutritionPresets = healthSchema.table(
  'meal_presets',
  {
    date: date('effective_date').notNull(),
    meal: text().$type<MealType>().notNull(),
    kcal: integer(),
  },
  (table) => [
    primaryKey({ columns: [table.date, table.meal] }),
    check(
      'meal_presets_meal_check',
      sql`${table.meal} IN ('breakfast', 'lunch', 'dinner', 'snack')`,
    ),
    check('meal_presets_kcal_check', sql`${table.kcal} BETWEEN 0 AND 20000`),
  ],
)
