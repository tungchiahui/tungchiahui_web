import type { BodyTargetPoint, HealthPlan } from './contracts'
import type { DisplayMetricKey } from './display-metrics'

export function healthPlanPhases(plan: HealthPlan) {
  const dayBefore = (day: string) => new Date(Date.parse(day) - 86400000).toISOString().slice(0, 10)
  const dayAfter = (day: string) => new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10)
  const holdWeight =
    plan.targets.find((point) => point.date === plan.holdStart)?.targetMin ?? plan.startWeight
  return [
    {
      key: 'phaseInitial',
      from: plan.startDate,
      to: dayBefore(plan.holdStart),
      target: holdWeight,
    },
    { key: 'phaseHold', from: plan.holdStart, to: plan.holdEnd, target: holdWeight },
    {
      key: 'phaseLoss',
      from: dayAfter(plan.holdEnd),
      to: plan.checkpoint?.date ?? plan.endDate,
      target: plan.checkpoint?.weight ?? plan.goalWeight,
    },
    ...(plan.checkpoint
      ? [
          {
            key: 'phaseChallenge' as const,
            from: dayAfter(plan.checkpoint.date),
            to: plan.endDate,
            target: plan.goalWeight,
          },
        ]
      : []),
    {
      key: plan.maintainAfterGoal ? 'phaseMaintenance' : 'phaseLongTerm',
      from: dayAfter(plan.endDate),
      to: '',
      target: plan.longTermWeight,
    },
  ] as const
}

export function nextPlanTarget(plan: HealthPlan, day: string) {
  if (plan.checkpoint && day <= plan.checkpoint.date) return plan.checkpoint
  return { date: plan.endDate, weight: plan.goalWeight }
}

export function targetAt(plan: HealthPlan, day: string) {
  if (day > plan.endDate && plan.maintainAfterGoal) {
    return { min: plan.goalWeight, max: plan.goalWeight }
  }
  if (day < plan.startDate || day > plan.endDate) return null
  const nextIndex = plan.targets.findIndex((point) => point.date >= day)
  const next = plan.targets[nextIndex]
  if (!next) return null
  const previous = plan.targets[nextIndex - 1] ?? next
  const duration = Date.parse(next.date) - Date.parse(previous.date)
  const progress = duration ? (Date.parse(day) - Date.parse(previous.date)) / duration : 0
  return {
    min: previous.targetMin + (next.targetMin - previous.targetMin) * progress,
    max: previous.targetMax + (next.targetMax - previous.targetMax) * progress,
  }
}

export function bodyTargetsForPlan(plan: HealthPlan) {
  const { bodyTargets, goalBodyTarget } = plan
  return bodyTargets && goalBodyTarget
    ? { ...bodyTargets, points: [...bodyTargets.points, goalBodyTarget] }
    : bodyTargets
}

export function metricTargetAt(plan: HealthPlan, metric: DisplayMetricKey, day: string) {
  const points = bodyTargetsForPlan(plan)?.points
  const first = points?.[0]
  const last = points?.at(-1)
  const inBodyPlan = first && last && day >= first.date && day <= last.date
  const index = inBodyPlan ? points.findIndex((point) => point.date >= day) : -1
  const next = points?.[index]
  const interpolated = next !== undefined && next.date !== day
  if (metric === 'weight') {
    const target = targetAt(plan, day)
    return target && { ...target, interpolated }
  }
  if (!next || !isBodyTargetMetric(metric)) return null
  const previous = points?.[index - 1]
  const nextValue = bodyTargetValue(next, metric)
  const previousValue = previous ? bodyTargetValue(previous, metric) : nextValue
  const value =
    interpolated && previous
      ? previousValue +
        (nextValue - previousValue) *
          ((Date.parse(day) - Date.parse(previous.date)) /
            (Date.parse(next.date) - Date.parse(previous.date)))
      : nextValue
  return { min: value, max: value, interpolated }
}

export function isBodyTargetMetric(
  metric: DisplayMetricKey,
): metric is (typeof bodyTargetMetrics)[number] {
  return bodyTargetMetrics.some((target) => target === metric)
}

export const bodyTargetMetrics = [
  'weight',
  'bodyFat',
  'fatMass',
  'leanMass',
  'muscleMass',
  'musclePercentage',
  'skeletalMuscleMass',
  'proteinMass',
  'proteinPercentage',
  'waterMass',
  'bodyWater',
  'bmi',
  'basalMetabolism',
] as const satisfies readonly DisplayMetricKey[]

export function bodyTargetValue(
  point: BodyTargetPoint,
  metric: (typeof bodyTargetMetrics)[number],
) {
  if (metric === 'musclePercentage' || metric === 'proteinPercentage') {
    const mass = metric === 'musclePercentage' ? 'muscleMass' : 'proteinMass'
    return (point[mass] / point.weight) * 100
  }
  return point[metric]
}

const milestoneThresholds = { bodyFat: 20, bmi: 24 } as const

export function bodyTargetMilestones(points: BodyTargetPoint[]) {
  const dayMs = 86_400_000
  return (['bodyFat', 'bmi'] as const).flatMap((metric) => {
    const threshold = milestoneThresholds[metric]
    const index = points.findIndex((point, index) => {
      const previous = points[index - 1]
      return previous && previous[metric] >= threshold && point[metric] < threshold
    })
    const before = points[index - 1]
    const after = points[index]
    if (!before || !after) return []
    const fraction = (before[metric] - threshold) / (before[metric] - after[metric])
    const start = Date.parse(`${before.date}T00:00:00+08:00`)
    const end = Date.parse(`${after.date}T00:00:00+08:00`)
    const offset = (end - start) * fraction
    // The chart marks the crossing. The table shows the first daily target below it.
    const date = new Date(Date.parse(before.date) + (Math.floor(offset / dayMs) + 1) * dayMs)
      .toISOString()
      .slice(0, 10)
    return [
      {
        date,
        time: start + offset,
        metric,
        threshold,
        weight: before.weight + (after.weight - before.weight) * fraction,
      },
    ]
  })
}
