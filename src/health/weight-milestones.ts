import { type Measurement, measurementDay, metricDefinitions } from './contracts'

export const weightMilestoneStart = '2026-11-05'
const millisecondsPerDay = 86_400_000

type Reading = { day: string; weight: number; band: number }
type Step = { from: Reading; to: Reading; days: number }

export function weightMilestones(
  records: readonly Pick<Measurement, 'excluded' | 'measuredAt' | 'weight'>[],
) {
  const ordered = records
    .flatMap(({ excluded, measuredAt, weight }) =>
      excluded || weight === null ? [] : [{ measuredAt, weight }],
    )
    .sort((a, b) => a.measuredAt.localeCompare(b.measuredAt) || a.weight - b.weight)

  const steps: Step[] = []
  let lowest: Reading | undefined
  let totalKg = 0
  let totalDays = 0

  for (const { measuredAt, weight } of ordered) {
    const band = Math.floor(weight)
    if (lowest && band >= lowest.band) continue
    const day = measurementDay(measuredAt)
    if (day < weightMilestoneStart) continue

    const reading = { day, weight, band }
    if (lowest) {
      const days = (Date.parse(day) - Date.parse(lowest.day)) / millisecondsPerDay
      steps.push({ from: lowest, to: reading, days })
      totalKg += lowest.band - band
      totalDays += days
    }
    lowest = reading
  }

  return {
    steps,
    hasReadings: lowest !== undefined,
    pending: lowest && lowest.band > metricDefinitions[0].min ? lowest : undefined,
    totalKg,
    averageDays: totalKg === 0 ? null : totalDays / totalKg,
  }
}
