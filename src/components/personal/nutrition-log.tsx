'use client'

import { Dialog } from '@base-ui/react/dialog'
import { ChevronRight, Plus, X } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'
import { type FormEvent, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  type HealthSummary,
  healthDay,
  healthSummarySchema,
  type MealType,
  type MealUpdate,
  mealDateAllowed,
  mealKcal,
  mealTypes,
  nutritionPatchSchema,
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

export type MealEditorTarget = { date: string; meal: MealType }

type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'

function MealDate({
  today,
  date,
  onChange,
  disabled = false,
}: {
  today: string
  date: string
  onChange: (date: string) => void
  disabled?: boolean
}) {
  const t = useTranslations('HealthActivity.Nutrition')
  const yesterday = shiftDay(today, -1)
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {[
        { day: today, label: t('today') },
        { day: yesterday, label: t('yesterday') },
      ].map(({ day, label }) => (
        <Button
          key={day}
          type="button"
          aria-pressed={day === date}
          className="h-10 rounded-lg border bg-background px-3 text-foreground aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary"
          onClick={() => onChange(day)}
          disabled={disabled}
        >
          {label}
        </Button>
      ))}
      <input
        aria-label={t('date')}
        type="date"
        className={cn(fieldClass, 'min-w-0 max-w-full')}
        value={date}
        min={shiftDay(today, -89)}
        max={today}
        onChange={(event) => {
          const selected = event.target.value
          if (selected >= shiftDay(today, -89) && selected <= today) onChange(selected)
        }}
        disabled={disabled}
      />
    </div>
  )
}

function MealEditor({
  target,
  summary,
  status,
  onSave,
  onClose,
}: {
  target: MealEditorTarget
  summary: HealthSummary
  status: SaveStatus
  onSave: (update: MealUpdate) => void
  onClose: () => void
}) {
  const t = useTranslations('HealthActivity.Nutrition')
  const format = useFormatter()
  const input = useRef<HTMLInputElement>(null)
  const [date, setDate] = useState(target.date)
  const [confirmedDay, setConfirmedDay] = useState(summary.today)
  const [checkedDay, setCheckedDay] = useState(summary.today)
  const today = checkedDay > summary.today ? checkedDay : summary.today
  const expired = !mealDateAllowed(date, today)
  const needsConfirmation = date === confirmedDay && confirmedDay !== today
  const [meal, setMeal] = useState(target.meal)
  const entryFor = (day: string, kind: MealType) =>
    summary.meals.find((item) => item.date === day)?.entries.find((entry) => entry.meal === kind)
  const entry = entryFor(date, meal)
  const [value, setValue] = useState(entry?.kcal?.toString() ?? '')
  const saving = status === 'saving'
  const recentLunch =
    meal === 'lunch'
      ? summary.meals
          .findLast(
            (day) =>
              day.date < date &&
              day.entries.some((item) => item.meal === meal && item.source === 'manual'),
          )
          ?.entries.find((item) => item.meal === meal)?.kcal
      : null
  const choose = (day: string, kind: MealType) => {
    if (day === date && kind === meal) return
    setDate(day)
    setMeal(kind)
    setValue(entryFor(day, kind)?.kcal?.toString() ?? '')
  }
  const submitMeal = (update: Exclude<MealUpdate, { action: 'preset' }>) => {
    const now = healthDay(new Date())
    if (!mealDateAllowed(date, now) || (date === confirmedDay && now > confirmedDay)) {
      setCheckedDay(now)
      return
    }
    onSave(update)
  }
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose()
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/50 backdrop-blur-sm" />
        <Dialog.Popup
          initialFocus={input}
          className="fixed inset-x-0 bottom-0 z-50 max-h-[90dvh] overflow-y-auto overscroll-contain rounded-t-3xl border bg-background p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-xl sm:inset-x-auto sm:top-1/2 sm:bottom-auto sm:left-1/2 sm:w-[min(28rem,calc(100%-2rem))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl sm:p-6"
        >
          <div className="mb-4 flex items-center justify-between gap-2">
            <Dialog.Title className="font-semibold text-xl">{t('jumpToLog')}</Dialog.Title>
            <Dialog.Close
              render={
                <Button
                  className={cn(secondaryButton, 'size-9 p-0')}
                  disabled={saving}
                  aria-label={t('close')}
                />
              }
            >
              <X className="size-4" aria-hidden="true" />
            </Dialog.Close>
          </div>
          <MealDate
            today={today}
            date={date}
            onChange={(day) => {
              setConfirmedDay(today)
              if (needsConfirmation || expired) setDate(day)
              else choose(day, meal)
            }}
            disabled={saving}
          />
          {(expired || needsConfirmation) && (
            <p role="alert" className="mt-3 text-sm">
              {t(expired ? 'dateExpired' : 'dayChanged')}
            </p>
          )}
          <fieldset
            aria-label={t('mealType')}
            className="mt-3 grid grid-cols-2 gap-2 min-[350px]:grid-cols-4"
          >
            {mealTypes.map((kind) => (
              <Button
                key={kind}
                type="button"
                aria-pressed={kind === meal}
                className="h-10 rounded-lg border bg-background px-2 text-foreground aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary"
                onClick={() => choose(date, kind)}
                disabled={saving}
              >
                {t(`meals.${kind}`)}
              </Button>
            ))}
          </fieldset>
          <form
            className="mt-4 space-y-3"
            onSubmit={(event) => {
              event.preventDefault()
              if (value.trim() === '' || saving) return
              const parsed = mealKcal.safeParse(Number(value))
              if (parsed.success) submitMeal({ action: 'record', date, meal, kcal: parsed.data })
            }}
          >
            <label className="block space-y-1 text-sm">
              <span>{t('caloriesFor', { meal: t(`meals.${meal}`) })}</span>
              <input
                ref={input}
                className={cn(fieldClass, 'h-12 w-full font-medium text-lg tabular-nums')}
                disabled={saving}
                inputMode="numeric"
                min={0}
                max={20_000}
                onChange={(event) => setValue(event.target.value)}
                placeholder="kcal"
                required
                step={1}
                type="number"
                value={value}
              />
            </label>
            {recentLunch != null && (
              <Button
                type="button"
                className={secondaryButton}
                disabled={saving}
                onClick={() => setValue(String(recentLunch))}
              >
                {t('useRecentLunch', { value: format.number(recentLunch) })}
              </Button>
            )}
            <Button
              type="submit"
              className="h-11 w-full rounded-xl"
              disabled={saving || value.trim() === ''}
            >
              {t(saving ? 'saving' : 'save')}
            </Button>
          </form>
          {status === 'error' && (
            <p role="alert" className="mt-2 text-destructive text-sm">
              {t('error')}
            </p>
          )}
          <details className="mt-3 border-t pt-3 text-sm">
            <summary className="cursor-pointer text-muted-foreground">{t('moreActions')}</summary>
            <div className="mt-2 flex flex-wrap gap-2">
              {entry?.source !== 'skipped' && (
                <Button
                  className={secondaryButton}
                  disabled={saving}
                  onClick={() => submitMeal({ action: 'record', date, meal, kcal: null })}
                >
                  {t('skip')}
                </Button>
              )}
              {entry && entry.source !== 'automatic' && (
                <Button
                  className={secondaryButton}
                  disabled={saving}
                  onClick={() => submitMeal({ action: 'restore', date, meal })}
                >
                  {t('removeOverride')}
                </Button>
              )}
            </div>
          </details>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export function NutritionLog({
  summary,
  editor,
  onEdit,
  onRecord,
  onSaved,
}: {
  summary: HealthSummary
  editor: MealEditorTarget | null
  onEdit: (target: MealEditorTarget | null) => void
  onRecord: (date: string) => void
  onSaved: (summary: HealthSummary) => void
}) {
  const t = useTranslations('HealthActivity.Nutrition')
  const format = useFormatter()
  const [selection, setSelection] = useState('')
  const [status, setStatus] = useState<SaveStatus>('idle')
  const [editorStatus, setEditorStatus] = useState<SaveStatus>('idle')
  const saving = useRef(false)
  const date = mealDateAllowed(selection, summary.today) ? selection : summary.today
  const entries = summary.meals.find((day) => day.date === date)?.entries ?? []
  const recorded = entries.flatMap((entry) => (entry.kcal === null ? [] : [entry.kcal]))
  const formatKcal = (kcal: number) => `${format.number(kcal)} kcal`
  const close = () => {
    setEditorStatus('idle')
    onEdit(null)
  }
  const save = async (update: MealUpdate) => {
    if (saving.current) return
    saving.current = true
    const updateStatus = update.action === 'preset' ? setStatus : setEditorStatus
    setStatus('idle')
    updateStatus('saving')
    try {
      const result = await fetch('/api/ops/health/activity/meals', {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'x-nutrition-day': summary.today },
        body: JSON.stringify(update),
        cache: 'no-store',
        signal: AbortSignal.timeout(15_000),
      })
      if (!result.ok) throw new Error('nutrition_save_failed')
      const payload: unknown = await result.json()
      const patch = nutritionPatchSchema.safeParse(payload)
      if (patch.success && patch.data.today !== summary.today)
        throw new Error('nutrition_day_mismatch')
      onSaved(patch.success ? { ...summary, ...patch.data } : healthSummarySchema.parse(payload))
      if (update.action !== 'preset') {
        setSelection(update.date)
        close()
      }
      setStatus('saved')
    } catch {
      updateStatus('error')
    } finally {
      saving.current = false
    }
  }
  return (
    <section id="health-food-log" className={`${panelClass} scroll-mt-24`} aria-label={t('title')}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold text-xl">{t('title')}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {recorded.length
              ? t('total', { value: formatKcal(recorded.reduce((sum, kcal) => sum + kcal, 0)) })
              : t('nothingLogged')}
          </p>
        </div>
        <Button
          className="h-11 gap-1.5 rounded-xl"
          onClick={() => onRecord(date)}
          disabled={status === 'saving'}
        >
          <Plus className="size-4" aria-hidden="true" />
          {t('jumpToLog')}
        </Button>
      </div>
      <div className="mt-3">
        <MealDate
          today={summary.today}
          date={date}
          onChange={setSelection}
          disabled={status === 'saving'}
        />
      </div>
      <ul className="mt-4 divide-y rounded-xl border">
        {mealTypes.map((meal) => {
          const entry = entries.find((record) => record.meal === meal)
          const name = t(`meals.${meal}`)
          return (
            <li key={meal}>
              <button
                type="button"
                className="flex min-h-14 w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-sm hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50 sm:px-4"
                disabled={status === 'saving'}
                onClick={() => onEdit({ date, meal })}
              >
                <span className="font-medium">{name}</span>
                <span className="flex min-w-0 items-center justify-end gap-2 text-right text-muted-foreground">
                  <span className="tabular-nums">
                    {entry?.kcal != null
                      ? `${formatKcal(entry.kcal)} · ${t(`origin.${entry.source}`)}`
                      : entry?.source === 'skipped'
                        ? t('origin.skipped')
                        : t('unrecorded')}
                  </span>
                  {entry ? (
                    <ChevronRight className="size-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <Plus className="size-4 shrink-0 text-primary" aria-hidden="true" />
                  )}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      <details className="mt-4">
        <summary className="cursor-pointer font-medium text-sm">{t('presets')}</summary>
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
      {editor && (
        <MealEditor
          target={editor}
          summary={summary}
          status={status === 'saving' ? status : editorStatus}
          onSave={(update) => void save(update)}
          onClose={close}
        />
      )}
    </section>
  )
}
