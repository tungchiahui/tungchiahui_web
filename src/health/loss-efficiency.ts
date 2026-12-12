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

type Match = {
  date: string
  intake: number
  total: number
  deficit: number
  weight: number
  fat: number
  automatic: boolean
}
function aggregate(matches: Match[], possible: number, includeAutomatic: boolean) {
  const days = matches.filter((day) => includeAutomatic || !day.automatic)
  const count = days.length
  const sum = (key: 'weight' | 'fat' | 'intake' | 'total' | 'deficit') =>
    days.reduce((total, day) => total + day[key], 0)
  // Discard floating point cancellation noise before testing signs.
  const weight = Number(sum('weight').toFixed(10))
  const fat = Number(sum('fat').toFixed(10))
  const deficit = sum('deficit')
  const enough = count >= 3
  return {
    count,
    possible,
    automatic: matches.filter((day) => day.automatic).length,
    first: days[0]?.date,
    last: days.at(-1)?.date,
    coverage: possible ? count / possible : null,
    intake: count ? sum('intake') / count : null,
    total: count ? sum('total') / count : null,
    average: count ? deficit / count : null,
    deficit: count ? deficit : null,
    theoretical: count ? deficit / kcalPerKg : null,
    weight: count ? weight : null,
    fat: count ? fat : null,
    share: enough && weight > 0 && fat > 0 ? fat / weight : null,
    correspondence: enough && deficit > 0 && fat > 0 ? (fat * kcalPerKg) / deficit : null,
  }
}

export function lossEfficiency(
  summary: Pick<HealthSummary, 'earlier' | 'energy' | 'meals' | 'today'>,
  records: readonly Measurement[],
  includeAutomatic = false,
) {
  const { today, earlier } = summary
  const history = {
    energy: [...(earlier?.energy ?? []), ...summary.energy],
    meals: [...(earlier?.meals ?? []), ...summary.meals],
  }
  const meals = new Map(history.meals.map((day) => [day.date, day.entries]))
  const readings = morningReadings(records)
  const matches: Match[] = []
  const byWeek = new Map<string, Match[]>()
  for (const day of dailyEnergy(history, records)) {
    const { date, intake, total, deficit } = day
    if (date >= today || intake === null || total === null || total <= 0 || deficit === null)
      continue
    const entries = meals.get(date)
    if (
      !entries ||
      !mainMeals.every((meal) =>
        entries.some(
          (entry) => entry.meal === meal && (entry.source === 'skipped' || entry.kcal !== null),
        ),
      )
    )
      continue
    const start = readings.get(date)
    const end = readings.get(shiftDay(date, 1))
    if (!start || !end) continue
    const match = {
      date,
      intake,
      total,
      deficit,
      weight: start.weight - end.weight,
      fat: start.fat - end.fat,
      automatic: entries.some((entry) => entry.source === 'automatic'),
    }
    matches.push(match)
    const monday = weekStart(date)
    const week = byWeek.get(monday) ?? []
    week.push(match)
    byWeek.set(monday, week)
  }
  const elapsed = (date: string) => (Date.parse(today) - Date.parse(date)) / 86400000
  const from = [...readings.keys()].filter((date) => date <= today).sort()[0] ?? today
  const weeks = []
  const current = weekStart(today)
  for (let monday = weekStart(from); monday <= current; monday = shiftDay(monday, 7)) {
    weeks.push({
      monday,
      sunday: shiftDay(monday, 6),
      current: monday === current,
      ...aggregate(byWeek.get(monday) ?? [], Math.min(elapsed(monday), 7), includeAutomatic),
    })
  }
  return {
    from,
    until: shiftDay(today, -1),
    overall: aggregate(matches, elapsed(from), includeAutomatic),
    weeks,
  }
}

export type EfficiencyWeek = ReturnType<typeof lossEfficiency>['weeks'][number]
