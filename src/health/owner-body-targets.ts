import { type BodyTargetPoint, bodyTargetPlanSchema } from './contracts'

const dayMs = 86_400_000
const height = 1.78
const revisionDate = '2026-12-16'
const checkpointDate = '2027-01-10'
const goalDate = '2027-03-20'
const goalWeight = 70

// Keep the published targets up to the start of the transition.
const history = [
  {
    date: '2026-11-30',
    weight: 86.5,
    bodyFat: 24.8,
    fatMass: 21.4,
    leanMass: 65.1,
    muscleMass: 61.6,
    skeletalMuscleMass: 34.4,
    proteinMass: 13.7,
    waterMass: 47.1,
    bodyWater: 54.5,
    bmi: 27.3,
    basalMetabolism: 1776,
  },
  {
    date: '2026-12-10',
    weight: 84.4,
    bodyFat: 23.8,
    fatMass: 20,
    leanMass: 64.4,
    muscleMass: 60.9,
    skeletalMuscleMass: 34,
    proteinMass: 13.5,
    waterMass: 46.6,
    bodyWater: 55.2,
    bmi: 26.6,
    basalMetabolism: 1760,
  },
] as const satisfies readonly BodyTargetPoint[]

const anchors = [
  { date: revisionDate, weight: 82.7, bodyFat: 22.9 },
  { date: '2026-12-31', weight: 80, bodyFat: 21.4 },
  { date: '2027-01-16', weight: 77.1, bodyFat: 19.7 },
  { date: '2027-01-24', weight: 75.7, bodyFat: 18.8 },
] as const

function compositionTarget(date: string, weight: number, bodyFat: number): BodyTargetPoint {
  const fatMass = (weight * bodyFat) / 100
  const leanMass = weight - fatMass
  // Retain the ratios and lean-mass-to-metabolism slope of the former December plan.
  const leanRatio = leanMass / 64
  const waterMass = 46.35 * leanRatio
  return {
    date,
    weight,
    bodyFat,
    fatMass,
    leanMass,
    muscleMass: 60.5 * leanRatio,
    skeletalMuscleMass: 33.8 * leanRatio,
    proteinMass: 13.4 * leanRatio,
    waterMass,
    bodyWater: (waterMass / weight) * 100,
    bmi: weight / height ** 2,
    basalMetabolism: 1751.5 + (leanMass - 64) * 21.25,
  }
}

// Match each plan's slope at its end of the six-day transition.
function transitionValue(
  start: number,
  end: number,
  oldRate: number,
  newRate: number,
  day: number,
) {
  const length = 6
  const fraction = day / length
  return (
    start +
    (end - start) * fraction ** 2 * (3 - 2 * fraction) +
    length * fraction * (1 - fraction) * (oldRate * (1 - fraction) - newRate * fraction)
  )
}

const oldAnchor = history[1]
const newAnchor = anchors[0]
const transition = Array.from({ length: 5 }, (_, index) => {
  const day = index + 1
  const date = new Date(Date.parse(oldAnchor.date) + day * dayMs).toISOString().slice(0, 10)
  return compositionTarget(
    date,
    transitionValue(oldAnchor.weight, newAnchor.weight, -0.22, -0.18, day),
    transitionValue(oldAnchor.bodyFat, newAnchor.bodyFat, -0.12, -0.1, day),
  )
})

function betweenAnchors(
  date: string,
  start: (typeof anchors)[number],
  end: (typeof anchors)[number],
) {
  const fraction =
    (Date.parse(date) - Date.parse(start.date)) / (Date.parse(end.date) - Date.parse(start.date))
  return compositionTarget(
    date,
    start.weight + (end.weight - start.weight) * fraction,
    start.bodyFat + (end.bodyFat - start.bodyFat) * fraction,
  )
}

const checkpoint = betweenAnchors(checkpointDate, anchors[1], anchors[2])
const finalAnchor = compositionTarget(anchors[3].date, anchors[3].weight, anchors[3].bodyFat)
const previousAnchor = compositionTarget(anchors[2].date, anchors[2].weight, anchors[2].bodyFat)
const fatPerWeight =
  (finalAnchor.fatMass - previousAnchor.fatMass) / (finalAnchor.weight - previousAnchor.weight)

function extension(date: string) {
  const remainingFraction =
    (Date.parse(goalDate) - Date.parse(date)) /
    (Date.parse(goalDate) - Date.parse(finalAnchor.date))
  const weight = goalWeight + (finalAnchor.weight - goalWeight) * remainingFraction
  const fatMass = finalAnchor.fatMass + (weight - finalAnchor.weight) * fatPerWeight
  return compositionTarget(date, weight, (fatMass / weight) * 100)
}

export const ownerTargetSchedule = {
  checkpoint: { date: checkpoint.date, weight: checkpoint.weight },
  holdEnd: '2026-10-25',
  goalDate,
  goalWeight,
} as const

export const ownerGoalBodyTarget = extension(goalDate)

export const ownerBodyTargets = bodyTargetPlanSchema.parse({
  versionDate: revisionDate,
  baselineDate: '2026-11-26',
  points: [
    ...history,
    ...transition,
    compositionTarget(newAnchor.date, newAnchor.weight, newAnchor.bodyFat),
    betweenAnchors('2026-12-23', anchors[0], anchors[1]),
    compositionTarget(anchors[1].date, anchors[1].weight, anchors[1].bodyFat),
    betweenAnchors('2027-01-07', anchors[1], anchors[2]),
    checkpoint,
    previousAnchor,
    finalAnchor,
    ...['2027-02-07', '2027-02-21', '2027-03-07'].map(extension),
  ],
})
