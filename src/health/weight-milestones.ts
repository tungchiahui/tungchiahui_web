import { type Measurement, measurementDay } from './contracts'

export const weightMilestoneStart = '2026-11-05'
const millisecondsPerDay = 86_400_000

type Reading = { day: string; weight: number }
type Band = { day: string; kilograms: number }

const daysBetween = (start: string, end: string) =>
  (Date.parse(end) - Date.parse(start)) / millisecondsPerDay

export function weightMilestones(
  records: readonly Pick<Measurement, 'excluded' | 'id' | 'measuredAt' | 'weight'>[],
  startDate: string = weightMilestoneStart,
) {
  const readings = records
    .flatMap(({ excluded, id, measuredAt, weight }) => {
      if (excluded || weight === null) return []
      const day = measurementDay(measuredAt)
      return day < startDate ? [] : [{ day, id, measuredAt, weight }]
    })
    .sort((a, b) => a.measuredAt.localeCompare(b.measuredAt) || a.id.localeCompare(b.id))
    .map(({ day, weight }): Reading => ({ day, weight }))

  const first = readings[0]
  const last = readings.at(-1)
  const elapsedDays = first && last ? daysBetween(first.day, last.day) : 0
  const netLossKg = first && last ? first.weight - last.weight : null
  const netBandLoss = first && last ? Math.floor(first.weight) - Math.floor(last.weight) : null

  const bands: Band[] = []
  let lowestBand = Infinity
  for (const { day, weight } of readings) {
    const kilograms = Math.floor(weight)
    if (kilograms >= lowestBand) continue
    bands.push({ day, kilograms })
    lowestBand = kilograms
  }

  return {
    period: first && last ? { start: first, end: last, elapsedDays } : null,
    bands: bands.map((band, index) => {
      const next = bands[index + 1]
      return {
        band,
        next: next ? { ...next, elapsedDays: daysBetween(band.day, next.day) } : null,
      }
    }),
    netLossKg,
    netBandLoss,
    averageDaysPerKg: netLossKg !== null && netLossKg > 0 ? elapsedDays / netLossKg : null,
    averageDaysPerBand: netBandLoss !== null && netBandLoss > 0 ? elapsedDays / netBandLoss : null,
  }
}
