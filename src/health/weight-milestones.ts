import { type Measurement, measurementDay, metricDefinitions } from './contracts'

export const weightMilestoneStart = '2026-11-05'
const millisecondsPerDay = 86_400_000
const minimumWeight = metricDefinitions[0].min

type Reading = { day: string; weight: number }
type Achievement = {
  firstKilogram: number
  lastKilogram: number
  firstTarget: number
  lastTarget: number
  reading: Reading
  elapsedDays: number
}
type Period = { start: Reading; end: Reading; elapsedDays: number }

const daysBetween = (start: string, end: string) =>
  (Date.parse(end) - Date.parse(start)) / millisecondsPerDay

export function weightMilestones(
  records: readonly Pick<Measurement, 'excluded' | 'id' | 'measuredAt' | 'weight'>[],
) {
  const readings = records
    .flatMap(({ excluded, id, measuredAt, weight }) => {
      if (excluded || weight === null) return []
      const day = measurementDay(measuredAt)
      return day < weightMilestoneStart ? [] : [{ day, id, measuredAt, weight }]
    })
    .sort((a, b) => a.measuredAt.localeCompare(b.measuredAt) || a.id.localeCompare(b.id))
    .map(({ day, weight }) => ({ day, weight }))

  const start = readings[0]
  const end = readings.at(-1)
  const achievements: Achievement[] = []
  if (!start || !end)
    return {
      period: null,
      achievements,
      nextTarget: null,
      completedKilograms: 0,
      netLossKg: null,
      averageDaysPerKg: null,
      averageDaysPerBand: null,
    }

  const elapsedDays = daysBetween(start.day, end.day)
  const period: Period = { start, end, elapsedDays }
  const netLossKg = start.weight - end.weight
  const netBandLoss = Math.floor(start.weight) - Math.floor(end.weight)

  // Keep the starting reading's decimal fraction for every whole-kilogram target.
  // Subtracting whole kilograms with binary floating point can miss an exact match.
  const whole = Math.floor(start.weight)
  const fraction = start.weight.toString().split('.')[1]
  const targetFor = (kilogram: number) =>
    Number(`${whole - kilogram}${fraction ? `.${fraction}` : ''}`)

  let completedKilograms = 0
  let nextWeight = targetFor(1)
  for (const reading of readings) {
    if (reading.weight > nextWeight || nextWeight < minimumWeight) continue
    const firstKilogram = completedKilograms + 1
    const firstTarget = nextWeight
    let lastTarget = nextWeight
    do {
      lastTarget = nextWeight
      completedKilograms++
      nextWeight = targetFor(completedKilograms + 1)
    } while (nextWeight >= minimumWeight && reading.weight <= nextWeight)
    achievements.push({
      firstKilogram,
      lastKilogram: completedKilograms,
      firstTarget,
      lastTarget,
      reading,
      elapsedDays: daysBetween(start.day, reading.day),
    })
  }

  return {
    period,
    achievements,
    nextTarget:
      nextWeight >= minimumWeight ? { kilogram: completedKilograms + 1, weight: nextWeight } : null,
    completedKilograms,
    netLossKg,
    averageDaysPerKg: netLossKg > 0 ? elapsedDays / netLossKg : null,
    averageDaysPerBand: netBandLoss > 0 ? elapsedDays / netBandLoss : null,
  }
}
