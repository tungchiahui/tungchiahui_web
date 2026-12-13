import {
  dailyEnergy,
  type HealthSummary,
  healthDay,
  mealTypes,
  shiftDay,
  weekStart,
} from './activity-contracts'
import { healthTimeZone, type Measurement } from './contracts'
import { displayMetricValue } from './display-metrics'

const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: healthTimeZone,
  hourCycle: 'h23',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})
const kcalPerKg = 7700
const mainMeals = mealTypes.slice(0, 3)

function morningReadings(records: readonly Measurement[]) {
  const readings = new Map<
    string,
    { weight: number; fat: number; distance: number; time: number }
  >()
  for (const row of records) {
    if (
      row.source !== 'smartscale' ||
      row.timePrecision !== 'datetime' ||
      row.weight === null ||
      !row.bodyFat ||
      row.bodyFat >= 100
    )
      continue
    const fat = displayMetricValue(row, 'fatMass')
    if (fat === null) continue
    const date = new Date(row.measuredAt)
    const day = healthDay(date)
    const local = clock.format(date)
    if (local < '05:00:00' || local >= '11:00:00') continue
    const time = date.getTime()
    const distance = Math.abs(time - Date.parse(`${day}T08:00:00+08:00`))
    const previous = readings.get(day)
    if (
      !previous ||
      distance < previous.distance ||
      (distance === previous.distance && time < previous.time)
    )
      readings.set(day, { weight: row.weight, fat, distance, time })
  }
  return readings
}

// Older control-api versions have no owner-specific start date.
export function defaultEfficiencyStart(summary: Pick<HealthSummary, 'today' | 'efficiencyStart'>) {
  return summary.efficiencyStart ?? shiftDay(summary.today, -28)
}

type Totals = { count: number; deficit: number; weight: number; fat: number }
const zero: Totals = { count: 0, deficit: 0, weight: 0, fat: 0 }
const add = (a: Totals, b: Totals): Totals => ({
  count: a.count + b.count,
  deficit: a.deficit + b.deficit,
  weight: a.weight + b.weight,
  fat: a.fat + b.fat,
})

function metrics(sum: Totals) {
  // Remove cancellation noise, without rounding intermediate amounts for display.
  const weight = Number(sum.weight.toFixed(10))
  const fat = Number(sum.fat.toFixed(10))
  const theoretical = sum.deficit / kcalPerKg
  return {
    ...sum,
    weight,
    fat,
    theoretical,
    share: sum.count >= 7 && weight > 0 && fat > 0 ? fat / weight : null,
    correspondence: theoretical > 0 ? fat / theoretical : null,
  }
}

export type EfficiencyStats = ReturnType<typeof metrics>
export type EfficiencyInterval = EfficiencyStats & { date: string; end: string }
export type EfficiencyPoint = EfficiencyStats & {
  date: string
  interval: EfficiencyInterval | null
}
const elapsed = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86400000

export function lossEfficiency(
  summary: Pick<HealthSummary, 'efficiencyStart' | 'earlier' | 'energy' | 'meals' | 'today'>,
  records: readonly Measurement[],
  from: string = defaultEfficiencyStart(summary),
) {
  const { today, earlier } = summary
  const history = {
    energy: [...(earlier?.energy ?? []), ...summary.energy],
    meals: [...(earlier?.meals ?? []), ...summary.meals],
  }
  const meals = new Map(history.meals.map((day) => [day.date, day.entries]))
  const readings = morningReadings(records)
  const deficits = new Map<string, number>()
  for (const { date, intake, total, deficit } of dailyEnergy(history, records)) {
    if (date < from || date >= today || intake === null || !total || total <= 0 || deficit === null)
      continue
    const entries = meals.get(date)
    if (
      entries &&
      mainMeals.every((meal) =>
        entries.some(
          (entry) => entry.meal === meal && (entry.source === 'skipped' || entry.kcal !== null),
        ),
      )
    )
      deficits.set(date, deficit)
  }
  const points: EfficiencyPoint[] = []
  const byWeek = new Map<string, EfficiencyInterval[]>()
  const bridges: EfficiencyInterval[] = []
  const intervals: EfficiencyInterval[] = []
  let sum = zero
  for (const [date, first] of deficits) {
    const start = readings.get(date)
    if (!start) continue
    const tomorrow = shiftDay(date, 1)
    const end = readings.has(tomorrow) ? tomorrow : shiftDay(date, 2)
    const finish = readings.get(end)
    const extra = end === tomorrow ? 0 : deficits.get(tomorrow)
    if (!finish || extra === undefined || end > today) continue
    // Only adjacent observed mornings can bound an interval. Never interpolate its interior.
    const delta = {
      count: end === tomorrow ? 1 : 2,
      deficit: first + extra,
      weight: start.weight - finish.weight,
      fat: start.fat - finish.fat,
    }
    const interval = { date, end, ...metrics(delta) }
    intervals.push(interval)
    if (points.at(-1)?.date !== date) points.push({ date, interval: null, ...metrics(sum) })
    sum = add(sum, delta)
    points.push({ date: end, interval, ...metrics(sum) })
    const monday = weekStart(date)
    if (end > shiftDay(monday, 7)) bridges.push(interval)
    else {
      const week = byWeek.get(monday) ?? []
      week.push(interval)
      byWeek.set(monday, week)
    }
  }
  const weeks = Array.from(byWeek, ([monday, rows]) => {
    const start = from > monday ? from : monday
    const limit = shiftDay(monday, 7)
    const end = limit > today ? today : limit
    return {
      monday,
      start,
      until: shiftDay(end, -1),
      current: limit > today,
      possible: elapsed(start, end),
      rows,
      ...metrics(rows.reduce(add, zero)),
    }
  })
  function recent(days: number) {
    const start = shiftDay(today, -days)
    const window = intervals.filter((row) => row.date >= start).reduce(add, zero)
    return window.count === days
      ? { weight: (window.weight * 7) / days, fat: (window.fat * 7) / days }
      : null
  }
  const possible = Math.max(0, elapsed(from, today))
  return {
    from,
    until: shiftDay(today, -1),
    points,
    weeks,
    bridges,
    overall: { ...metrics(sum), possible, coverage: possible ? sum.count / possible : null },
    fortnight: recent(14),
    month: recent(28),
  }
}
export type EfficiencyWeek = ReturnType<typeof lossEfficiency>['weeks'][number]
