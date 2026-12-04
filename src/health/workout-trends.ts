import { healthDay, shiftDay, type Workout } from './activity-contracts'

export function isRunningWorkout(type: string) {
  return type === 'running' || type === 'treadmill'
}

export function workoutMetrics(workout: Workout) {
  const distance = workout.distanceM === null ? null : workout.distanceM / 1000
  const seconds = workout.durationSeconds
  const pace =
    distance !== null && distance > 0 && seconds !== null && seconds > 0 ? seconds / distance : null

  return {
    distance,
    pace,
    speed: pace === null ? null : 3600 / pace,
    energyPerKm:
      distance !== null && distance > 0 && workout.activeKcal !== null
        ? workout.activeKcal / distance
        : null,
  }
}

export function workoutPaceLabel(seconds: number) {
  const rounded = Math.round(seconds)
  return `${Math.floor(rounded / 60)}′${String(rounded % 60).padStart(2, '0')}″`
}

function weekStart(day: string) {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay()
  return shiftDay(day, -((weekday + 6) % 7))
}

export function workoutVolume(
  rows: readonly Workout[],
  start: string,
  today: string,
  weekly: boolean,
) {
  const periods = new Map<string, Workout[]>()
  for (let day = start; day <= today; day = shiftDay(day, 1)) {
    const period = weekly ? weekStart(day) : day
    if (!periods.has(period)) periods.set(period, [])
  }
  for (const row of rows) {
    const day = healthDay(new Date(row.start * 1000))
    if (day < start || day > today) continue
    periods.get(weekly ? weekStart(day) : day)?.push(row)
  }
  return Array.from(periods, ([date, workouts]) => {
    const sum = (field: 'durationSeconds' | 'distanceM') => {
      const values = workouts.flatMap((row) => row[field] ?? [])
      return values.length || !workouts.length
        ? values.reduce((total, value) => total + value, 0)
        : null
    }
    const duration = sum('durationSeconds')
    const distance = sum('distanceM')
    return {
      date,
      count: workouts.length,
      duration: duration === null ? null : duration / 3600,
      distance: distance === null ? null : distance / 1000,
    }
  })
}
