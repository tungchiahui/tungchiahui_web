'use client'

import { useFormatter, useTranslations } from 'next-intl'
import { type FormEvent, useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  type HealthSummary,
  healthSummarySchema,
  type MealUpdate,
  mealKcal,
  mealTypes,
  shiftDay,
} from '@/health/activity-contracts'
import { cn } from '@/lib/utils'
import { fieldClass, panelClass } from './tracker-toolbar'

const secondaryButton = 'border bg-background text-foreground'

function CalorieForm({
  name,
  initial,
  disabled,
  onSave,
  clear,
  clearText,
  placeholder,
}: {
  name: string
  initial: number | null
  disabled: boolean
  onSave: (kcal: number) => void
  clear?: () => void
  clearText?: string
  placeholder: string
}) {
  const t = useTranslations('HealthActivity.Nutrition')
  const [value, setValue] = useState(initial?.toString() ?? '')
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (value.trim() === '') return
    const parsed = mealKcal.safeParse(Number(value))
    if (parsed.success) onSave(parsed.data)
  }
  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
      <input
        aria-label={t('caloriesFor', { meal: name })}
        className={cn(fieldClass, 'w-24 tabular-nums')}
        disabled={disabled}
        inputMode="numeric"
        min={0}
        max={20_000}
        onChange={(event) => setValue(event.target.value)}
        placeholder={placeholder}
        required
        step={1}
        type="number"
        value={value}
      />
      <Button type="submit" disabled={disabled} aria-label={t('saveFor', { meal: name })}>
        {t('save')}
      </Button>
      {clear && (
        <Button type="button" className={secondaryButton} disabled={disabled} onClick={clear}>
          {clearText}
        </Button>
      )}
    </form>
  )
}

export function NutritionLog({
  summary,
  onSaved,
}: {
  summary: HealthSummary
  onSaved: (summary: HealthSummary) => void
}) {
  const t = useTranslations('HealthActivity.Nutrition')
  const format = useFormatter()
  const [selection, setSelection] = useState('')
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const id = useId()
  const date = selection || summary.today
  const entries = summary.meals.find((day) => day.date === date)?.entries ?? []
  const recorded = entries.flatMap((entry) => (entry.kcal === null ? [] : [entry.kcal]))
  const formatKcal = (kcal: number) => `${format.number(kcal)} kcal`
  const save = async (update: MealUpdate) => {
    setStatus('saving')
    try {
      const result = await fetch('/api/ops/health/activity/meals', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(update),
        cache: 'no-store',
        signal: AbortSignal.timeout(15_000),
      })
      if (!result.ok) throw new Error('nutrition_save_failed')
      onSaved(healthSummarySchema.parse(await result.json()))
      setStatus('saved')
    } catch {
      setStatus('error')
    }
  }
  return (
    <section id="health-food-log" className={`${panelClass} scroll-mt-24`} aria-label={t('title')}>
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h3 className="font-semibold text-xl">{t('title')}</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            {recorded.length
              ? t('total', { value: formatKcal(recorded.reduce((sum, kcal) => sum + kcal, 0)) })
              : t('nothingLogged')}
          </p>
        </div>
        <label htmlFor={id} className="flex items-center gap-2 text-sm">
          <span className="shrink-0">{t('date')}</span>
          <input
            id={id}
            type="date"
            className={fieldClass}
            value={date}
            min={shiftDay(summary.today, -89)}
            max={summary.today}
            onChange={(event) => setSelection(event.target.value)}
          />
        </label>
      </div>
      <div className="mt-4 divide-y border-y">
        {mealTypes.map((meal) => {
          const entry = entries.find((record) => record.meal === meal)
          const name = t(`meals.${meal}`)
          const fromPreset = entry?.source === 'automatic'
          return (
            <div
              className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
              key={meal}
            >
              <div>
                <p className="font-medium">{name}</p>
                <p className="mt-1 text-muted-foreground">
                  {entry?.kcal != null
                    ? `${formatKcal(entry.kcal)} · ${t(`origin.${entry.source}`)}`
                    : entry?.source === 'skipped'
                      ? t('origin.skipped')
                      : t('unrecorded')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <CalorieForm
                  key={`${date}/${meal}/${entry?.kcal}`}
                  name={name}
                  initial={entry?.kcal ?? null}
                  disabled={status === 'saving'}
                  onSave={(kcal) => void save({ action: 'record', date, meal, kcal })}
                  placeholder="kcal"
                  {...(fromPreset
                    ? {
                        clear: () => void save({ action: 'record', date, meal, kcal: null }),
                        clearText: t('skip'),
                      }
                    : entry
                      ? {
                          clear: () => void save({ action: 'restore', date, meal }),
                          clearText: t('removeOverride'),
                        }
                      : {})}
                />
              </div>
            </div>
          )
        })}
      </div>
      <details className="mt-4">
        <summary className="cursor-pointer font-medium">{t('presets')}</summary>
        <p className="mt-2 text-sm text-muted-foreground">{t('presetDescription')}</p>
        <div className="mt-2 divide-y">
          {mealTypes.map((meal) => {
            const value = summary.presets.find((preset) => preset.meal === meal)?.kcal ?? null
            const name = t(`meals.${meal}`)
            return (
              <div
                key={meal}
                className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
              >
                <span>
                  {name} · {value === null ? t('disabled') : formatKcal(value)}
                </span>
                <CalorieForm
                  key={`${meal}/${value}`}
                  name={t('presetMeal', { meal: name })}
                  initial={value}
                  disabled={status === 'saving'}
                  onSave={(kcal) => void save({ action: 'preset', meal, kcal })}
                  placeholder="kcal"
                  {...(value !== null
                    ? {
                        clear: () => void save({ action: 'preset', meal, kcal: null }),
                        clearText: t('disable'),
                      }
                    : {})}
                />
              </div>
            )
          })}
        </div>
      </details>
      {status !== 'idle' && (
        <p role="status" className="mt-3 text-sm text-muted-foreground">
          {t(status)}
        </p>
      )}
    </section>
  )
}
