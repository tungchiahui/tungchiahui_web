import { type MealDay, type MealType, mealTypes, shiftDay } from './activity-contracts'

type MealValue = { date: string; meal: MealType; kcal: number | null }

export function resolveNutrition(
  from: string,
  today: string,
  entries: readonly MealValue[],
  presets: readonly MealValue[],
) {
  const defaults = [...presets].sort((a, b) => a.date.localeCompare(b.date))
  const overrides = new Map(entries.map((entry) => [`${entry.date}:${entry.meal}`, entry]))
  const active = new Map<MealType, number>()
  const meals: MealDay[] = []
  let index = 0
  for (let date = from; date <= today; date = shiftDay(date, 1)) {
    for (let preset = defaults[index]; preset && preset.date <= date; preset = defaults[++index]) {
      if (preset.kcal === null) active.delete(preset.meal)
      else active.set(preset.meal, preset.kcal)
    }
    const day: MealDay = { date, entries: [] }
    for (const meal of mealTypes) {
      const recorded = overrides.get(`${date}:${meal}`)
      if (recorded)
        day.entries.push({
          meal,
          kcal: recorded.kcal,
          source: recorded.kcal === null ? 'skipped' : 'manual',
        })
      else {
        const kcal = active.get(meal)
        if (kcal !== undefined) day.entries.push({ meal, kcal, source: 'automatic' })
      }
    }
    if (day.entries.length) meals.push(day)
  }
  return { meals, presets: [...active].map(([meal, kcal]) => ({ meal, kcal })) }
}
