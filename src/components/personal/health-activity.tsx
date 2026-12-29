'use client'

import { Plus } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { type dailyEnergy, type HealthSummary, mealTypes } from '@/health/activity-contracts'
import { Button } from '../ui/button'
import { daySpan, RangeField, stepsColor, useHealthFormat } from './health-activity-fields'
import { type ChartDay, HealthChart } from './health-charts'
import { panelClass } from './tracker-toolbar'

export { HealthRecovery } from './health-recovery'
export { Workouts } from './health-workouts'
export { useHealthActivity } from './use-health-activity'

const totalColor = 'var(--health-total)'
const restingColor = 'var(--health-resting)'
const activeColor = 'var(--health-active)'
const intakeColor = 'var(--health-intake)'
const deficitColor = 'var(--health-deficit)'
type DailyEnergy = ReadonlyMap<string, ReturnType<typeof dailyEnergy>[number]>

function mealProgress(summary: HealthSummary, date: string) {
  const entries = summary.meals.find((day) => day.date === date)?.entries ?? []
  const mainMeals = mealTypes.slice(0, 3)
  return {
    logged: entries.filter((entry) => entry.kcal !== null).length,
    hasUnrecorded: mainMeals.some((meal) => !entries.some((entry) => entry.meal === meal)),
  }
}

export function TodayHealth({
  summary,
  energy,
  onRecord,
}: {
  summary: HealthSummary
  energy: DailyEnergy
  onRecord: (date: string) => void
}) {
  const t = useTranslations('HealthActivity')
  const format = useHealthFormat()
  const row = energy.get(summary.today)
  const steps = summary.steps.find((item) => item.date === summary.today)
  const meals = mealProgress(summary, summary.today)
  const gap = row?.deficit ?? null
  const cards = [
    {
      label: t('loggedIntake'),
      color: intakeColor,
      value: format.value(row?.intake ?? null, 'kcal'),
      note: row?.intake == null ? t('intakeUnrecorded') : t('mealsLogged', { count: meals.logged }),
    },
    {
      label: t('active'),
      color: activeColor,
      value: format.value(row?.active ?? null, 'kcal'),
      note: t('restingAmount', { value: format.value(row?.resting ?? null, 'kcal') }),
      secondary: t('total', { value: format.value(row?.total ?? null, 'kcal') }),
    },
    {
      label: t(gap !== null && gap < 0 ? 'estimatedSurplus' : 'energyBalance'),
      color: deficitColor,
      value: format.value(gap === null ? null : Math.abs(gap), 'kcal'),
      note: gap === null || !meals.hasUnrecorded ? t('partialToday') : t('partialMeals'),
      secondary: gap !== null && meals.hasUnrecorded ? t('partialToday') : undefined,
    },
    {
      label: t('steps'),
      color: stepsColor,
      value: format.value(steps?.steps ?? null),
      note: t('distanceAmount', {
        value: format.value(steps?.distanceM == null ? null : steps.distanceM / 1000, 'km'),
      }),
    },
  ]
  return (
    <section className="health-activity-palette" aria-label={t('todayTitle')}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold text-lg">{t('todayTitle')}</h2>
        <Button className="h-11 gap-1.5 rounded-xl" onClick={() => onRecord(summary.today)}>
          <Plus className="size-4" aria-hidden="true" />
          {t('Nutrition.jumpToLog')}
        </Button>
      </div>
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cards.map(({ label, value, note, secondary, color }) => (
          <div key={label} className="min-w-0 rounded-2xl border bg-card p-3 sm:p-4">
            <dt className="font-medium text-muted-foreground text-xs sm:text-sm">{label}</dt>
            <dd
              className="mt-1 font-semibold text-xl tabular-nums tracking-tight"
              style={{ color }}
            >
              {value}
            </dd>
            <dd className="mt-1 text-muted-foreground text-xs leading-relaxed">{note}</dd>
            {secondary && <dd className="text-muted-foreground text-xs">{secondary}</dd>}
          </div>
        ))}
      </dl>
    </section>
  )
}

export function HealthActivity({
  summary,
  energy,
  onRecord,
}: {
  summary: HealthSummary
  energy: DailyEnergy
  onRecord: (date: string) => void
}) {
  const t = useTranslations('HealthActivity')
  const format = useHealthFormat()
  const [range, setRange] = useState(7)
  const [selectedDate, setSelectedDate] = useState('')
  const dates = daySpan(summary.today, range)
  const date = dates.includes(selectedDate) ? selectedDate : summary.today
  const day = energy.get(date)
  const gap = day?.deficit ?? null
  const meals = mealProgress(summary, date)
  const source = day?.source
  const days: ChartDay[] = dates.map((item) => {
    const row = energy.get(item)
    const status = [
      item === summary.today ? t('partialToday') : '',
      row?.intake != null && mealProgress(summary, item).hasUnrecorded ? t('partialMeals') : '',
    ]
      .filter(Boolean)
      .join(' · ')
    return {
      date: item,
      values: [
        row?.total ?? null,
        row?.resting ?? null,
        row?.active ?? null,
        row?.intake ?? null,
        row?.deficit ?? null,
      ],
      note: status,
    }
  })
  const readings = [
    { label: t('resting'), value: format.value(day?.resting ?? null, 'kcal'), color: restingColor },
    { label: t('active'), value: format.value(day?.active ?? null, 'kcal'), color: activeColor },
    {
      label: t('totalExpenditure'),
      value: format.value(day?.total ?? null, 'kcal'),
      color: totalColor,
    },
    {
      label: t('loggedIntake'),
      color: intakeColor,
      value: day?.intake == null ? t('intakeUnrecorded') : format.value(day.intake, 'kcal'),
    },
    {
      label: t(gap !== null && gap < 0 ? 'estimatedSurplus' : 'energyBalance'),
      color: deficitColor,
      value: format.value(gap === null ? null : Math.abs(gap), 'kcal'),
    },
  ]
  return (
    <section className={`${panelClass} health-activity-palette`} aria-label={t('energyTrend')}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold text-xl">{t('energyTrend')}</h2>
        <RangeField range={range} onRange={setRange} options={[7, 30, 90]} />
      </div>
      <HealthChart
        label={t('energyTrend')}
        days={days}
        selection={{ date, onChange: setSelectedDate }}
        series={[
          { label: t('totalExpenditure'), color: totalColor, width: 3 },
          { label: t('resting'), color: restingColor, width: 1.75 },
          { label: t('active'), color: activeColor, width: 1.75 },
          { label: t('loggedIntake'), color: intakeColor },
          { label: t('energyBalance'), color: deficitColor, dashed: true },
        ]}
        axis="zero"
        hideReading
        unit="kcal"
      />
      <div className="mt-4 rounded-xl border bg-muted/25 p-3 sm:p-4">
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {readings.map(({ label, value, color }) => (
            <div key={label}>
              <dt className="text-muted-foreground text-xs">{label}</dt>
              <dd
                className="mt-1 font-semibold text-sm tabular-nums sm:text-base"
                style={{ color }}
              >
                {value}
              </dd>
            </div>
          ))}
        </dl>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
          <div className="text-muted-foreground text-xs leading-relaxed">
            {source && (
              <p>
                {t('restingSource', {
                  source: t(source === 's400' ? 's400Source' : 'mifitSource'),
                })}
                {day?.measuredAt ? ` · ${format.when(new Date(day.measuredAt))}` : ''}
              </p>
            )}
            {day?.total == null && <p>{t('expenditureIncomplete')}</p>}
            {date === summary.today && <p>{t('partialToday')}</p>}
            {day?.intake != null && meals.hasUnrecorded && <p>{t('partialMeals')}</p>}
          </div>
          <Button
            className="h-10 rounded-lg border bg-background text-foreground"
            onClick={() => onRecord(date)}
          >
            {t('Nutrition.recordSelectedDay')}
          </Button>
        </div>
      </div>
      <details className="mt-3 text-muted-foreground text-xs">
        <summary className="cursor-pointer">{t('energyMethod')}</summary>
        <p className="mt-2">{t('energyExplanation')}</p>
      </details>
      {summary.sync.length > 0 && (
        <details className="mt-2 text-muted-foreground text-xs">
          <summary className="cursor-pointer">{t('syncStatus')}</summary>
          <ul className="mt-2 space-y-1">
            {summary.sync.map((item) => (
              <li key={item.kind}>
                {t(`sources.${item.kind}`)} · {format.when(new Date(item.at))}
                {item.partial ? ` · ${t('partialSync')}` : ''}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}
