'use client'

import { Plus } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'
import { useEffect, useId, useState } from 'react'
import { z } from 'zod'
import {
  type dailyEnergy,
  type HealthSummary,
  type HeartPoint,
  healthDay,
  healthSummarySchema,
  heartPointSchema,
  mealTypes,
  shiftDay,
  workoutType,
} from '@/health/activity-contracts'
import { healthTimeZone } from '@/health/contracts'
import { Button } from '../ui/button'
import { type ChartDay, HealthChart } from './health-charts'
import { fieldClass, panelClass } from './tracker-toolbar'

const endpoint = '/api/ops/health/activity'
const chartColor = 'var(--primary)'
const secondColor = 'var(--muted-foreground)'
async function getHealth<T>(path: string, schema: z.ZodType<T>, signal: AbortSignal) {
  const result = await fetch(path, {
    cache: 'no-store',
    signal,
  })
  if (!result.ok) throw new Error('health_unavailable')
  return schema.parse(await result.json())
}

function daySpan(today: string, range: number) {
  return Array.from({ length: range }, (_, index) => shiftDay(today, index - range + 1))
}

function useHealthFormat() {
  const t = useTranslations('HealthActivity')
  const format = useFormatter()
  return {
    value: (value: number | null, unit = '') =>
      value === null
        ? t('missing')
        : [format.number(value, { maximumFractionDigits: 1 }), unit].filter(Boolean).join(' '),
    when: (date: Date, dateStyle: 'short' | 'medium' = 'medium') =>
      format.dateTime(date, { dateStyle, timeStyle: 'short', timeZone: healthTimeZone }),
    clock: (time: number) =>
      format.dateTime(new Date(time * 1000), { timeStyle: 'short', timeZone: healthTimeZone }),
    duration: (seconds: number | null) => {
      if (seconds === null) return t('missing')
      if (seconds < 60) return t('seconds', { value: Math.round(seconds) })
      const minutes = Math.floor(seconds / 60)
      return minutes >= 60
        ? t('hoursMinutes', { hours: Math.floor(minutes / 60), minutes: minutes % 60 })
        : t('minutes', { value: minutes })
    },
  }
}

function RangeField({
  range,
  onRange,
  options,
}: {
  range: number
  onRange: (value: number) => void
  options: readonly number[]
}) {
  const t = useTranslations('HealthActivity')
  const id = useId()
  return (
    <label htmlFor={id} className="flex items-center gap-2 text-sm">
      <span className="shrink-0">{t('range')}</span>
      <select
        id={id}
        value={range}
        onChange={(event) => onRange(Number(event.target.value))}
        className={fieldClass}
      >
        {options.map((value) => (
          <option key={value} value={value}>
            {t('rangeDays', { days: value })}
          </option>
        ))}
      </select>
    </label>
  )
}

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
      value: format.value(row?.intake ?? null, 'kcal'),
      note: row?.intake == null ? t('intakeUnrecorded') : t('mealsLogged', { count: meals.logged }),
    },
    {
      label: t('active'),
      value: format.value(row?.active ?? null, 'kcal'),
      note: t('restingAmount', { value: format.value(row?.resting ?? null, 'kcal') }),
      secondary: t('total', { value: format.value(row?.total ?? null, 'kcal') }),
    },
    {
      label: t(gap !== null && gap < 0 ? 'estimatedSurplus' : 'energyBalance'),
      value: format.value(gap === null ? null : Math.abs(gap), 'kcal'),
      note: gap === null || !meals.hasUnrecorded ? t('partialToday') : t('partialMeals'),
      secondary: gap !== null && meals.hasUnrecorded ? t('partialToday') : undefined,
    },
    {
      label: t('steps'),
      value: format.value(steps?.steps ?? null),
      note: t('distanceAmount', {
        value: format.value(steps?.distanceM == null ? null : steps.distanceM / 1000, 'km'),
      }),
    },
  ]
  return (
    <section aria-label={t('todayTitle')}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold text-lg">{t('todayTitle')}</h2>
        <Button className="h-11 gap-1.5 rounded-xl" onClick={() => onRecord(summary.today)}>
          <Plus className="size-4" aria-hidden="true" />
          {t('Nutrition.jumpToLog')}
        </Button>
      </div>
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cards.map(({ label, value, note, secondary }) => (
          <div key={label} className="min-w-0 rounded-2xl border bg-card p-3 sm:p-4">
            <dt className="font-medium text-muted-foreground text-xs sm:text-sm">{label}</dt>
            <dd className="mt-1 font-semibold text-xl tabular-nums tracking-tight">{value}</dd>
            <dd className="mt-1 text-muted-foreground text-xs leading-relaxed">{note}</dd>
            {secondary && <dd className="text-muted-foreground text-xs">{secondary}</dd>}
          </div>
        ))}
      </dl>
    </section>
  )
}

function Activity({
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
  const [mode, setMode] = useState<'balance' | 'deficit'>('balance')
  const dates = daySpan(summary.today, range)
  const date = dates.includes(selectedDate) ? selectedDate : summary.today
  const day = energy.get(date)
  const gap = day?.deficit ?? null
  const meals = mealProgress(summary, date)
  const source = day?.source
  const steps = new Map(summary.steps.map((row) => [row.date, row]))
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
      values:
        mode === 'balance' ? [row?.total ?? null, row?.intake ?? null] : [row?.deficit ?? null],
      note: status,
    }
  })
  const readings = [
    { label: t('resting'), value: format.value(day?.resting ?? null, 'kcal') },
    { label: t('active'), value: format.value(day?.active ?? null, 'kcal') },
    { label: t('totalExpenditure'), value: format.value(day?.total ?? null, 'kcal') },
    {
      label: t('loggedIntake'),
      value: day?.intake == null ? t('intakeUnrecorded') : format.value(day.intake, 'kcal'),
    },
    {
      label: t(gap !== null && gap < 0 ? 'estimatedSurplus' : 'energyBalance'),
      value: format.value(gap === null ? null : Math.abs(gap), 'kcal'),
    },
  ]
  return (
    <>
      <section className={panelClass} aria-label={t('energyTrend')}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold text-xl">{t('energyTrend')}</h2>
          <RangeField range={range} onRange={setRange} options={[7, 30, 90]} />
        </div>
        <fieldset
          aria-label={t('energyTrend')}
          className="mt-4 inline-flex rounded-xl border bg-muted/40 p-1"
        >
          {(['balance', 'deficit'] as const).map((view) => (
            <Button
              key={view}
              aria-pressed={mode === view}
              className="h-8 rounded-lg bg-transparent px-3 text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm"
              onClick={() => setMode(view)}
            >
              {t(view === 'balance' ? 'balanceView' : 'deficitView')}
            </Button>
          ))}
        </fieldset>
        <HealthChart
          label={t(mode === 'balance' ? 'energyTrend' : 'energyBalance')}
          days={days}
          selection={{ date, onChange: setSelectedDate }}
          series={
            mode === 'balance'
              ? [
                  { label: t('totalExpenditure'), color: chartColor },
                  { label: t('loggedIntake'), color: 'var(--color-teal-600)' },
                ]
              : [{ label: t('energyBalance'), color: chartColor }]
          }
          mode={mode === 'balance' ? 'line' : 'signed-line'}
          unit="kcal"
        />
        <div className="mt-4 rounded-xl border bg-muted/25 p-3 sm:p-4">
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {readings.map(({ label, value }) => (
              <div key={label}>
                <dt className="text-muted-foreground text-xs">{label}</dt>
                <dd className="mt-1 font-semibold text-sm tabular-nums sm:text-base">{value}</dd>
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
      </section>
      <details className={panelClass}>
        <summary className="cursor-pointer font-medium text-sm">{t('steps')}</summary>
        <HealthChart
          label={t('steps')}
          days={dates.map((item) => {
            const data = steps.get(item)
            return {
              date: item,
              values: [data?.steps ?? null],
              note:
                data?.distanceM == null
                  ? ''
                  : t('distanceAmount', { value: format.value(data.distanceM / 1000, 'km') }),
            }
          })}
          series={[{ label: t('steps'), color: chartColor }]}
          mode="line"
          unit=""
        />
      </details>
    </>
  )
}

export function Workouts({ summary }: { summary: Pick<HealthSummary, 'workouts' | 'today'> }) {
  const t = useTranslations('HealthActivity')
  const format = useHealthFormat()
  const [range, setRange] = useState(30)
  const [kind, setKind] = useState('all')
  const [limit, setLimit] = useState(12)
  const id = useId()
  const types = [...new Set(summary.workouts.map(workoutType))].sort()
  const names = [
    'unknown',
    'biking',
    'running',
    'walking',
    'treadmill',
    'stationary_biking',
    'swimming',
    'strength_training',
    'hiking',
    'elliptical',
    'yoga',
    'rowing',
  ] as const
  const sportName = (sport: string) => {
    const key = names.find((name) => name === sport)
    return key ? t(`sports.${key}`) : t('otherSport', { sport: sport.replaceAll('_', ' ') })
  }
  const start = shiftDay(summary.today, 1 - range)
  const rows = summary.workouts
    .filter((item) => {
      const date = healthDay(new Date(item.start * 1000))
      return (
        date >= start && date <= summary.today && (kind === 'all' || workoutType(item) === kind)
      )
    })
    .sort((a, b) => b.start - a.start)
  const seconds = rows.flatMap((row) => (row.durationSeconds === null ? [] : [row.durationSeconds]))
  return (
    <section className={panelClass} aria-label={t('workoutsTitle')}>
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h3 className="font-semibold text-xl">{t('workoutsTitle')}</h3>
        <div className="flex flex-wrap gap-3">
          <RangeField
            range={range}
            onRange={(value) => {
              setRange(value)
              setLimit(12)
            }}
            options={[7, 30, 90]}
          />
          <label htmlFor={id} className="flex items-center gap-2 text-sm">
            <span className="shrink-0">{t('sportType')}</span>
            <select
              id={id}
              className={fieldClass}
              value={kind}
              onChange={(event) => {
                setKind(event.target.value)
                setLimit(12)
              }}
            >
              <option value="all">{t('allTypes')}</option>
              {types.map((type) => (
                <option key={type} value={type}>
                  {sportName(type)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
      <p aria-live="polite" className="mt-4 text-sm text-muted-foreground">
        {t('workoutCount', { count: rows.length })} ·{' '}
        {t('durationTotal', {
          value: format.duration(seconds.length ? seconds.reduce((a, b) => a + b, 0) : null),
        })}
      </p>
      {rows.length === 0 ? (
        <p className="mt-4 text-sm">{t('noMatchingWorkouts')}</p>
      ) : (
        <div className="mt-3 divide-y border-y">
          {rows.slice(0, limit).map((row) => (
            <details key={row.start} className="py-3 text-sm">
              <summary className="cursor-pointer rounded-sm focus-visible:outline-2 focus-visible:outline-primary">
                <span className="font-medium">{sportName(workoutType(row))}</span>
                <span className="ml-2 text-muted-foreground">
                  {format.when(new Date(row.start * 1000))}
                </span>
                <span className="mt-1 block pl-4 tabular-nums">
                  {format.duration(row.durationSeconds)} ·{' '}
                  {format.value(row.distanceM === null ? null : row.distanceM / 1000, 'km')} ·{' '}
                  {format.value(row.activeKcal, 'kcal')}
                </span>
              </summary>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 pl-4 sm:grid-cols-3">
                {[
                  [
                    t('ended'),
                    row.end === null ? t('missing') : format.when(new Date(row.end * 1000)),
                  ],
                  [t('workoutTotal'), format.value(row.totalKcal, 'kcal')],
                  [t('averageBpm'), format.value(row.avgBpm, 'bpm')],
                  [t('maximumBpm'), format.value(row.maxBpm, 'bpm')],
                  [t('steps'), format.value(row.steps)],
                  ...(row.sport === null ? [[t('sourceSport'), format.value(row.sportCode)]] : []),
                ].map(([name, value]) => (
                  <div key={name}>
                    <dt className="text-muted-foreground">{name}</dt>
                    <dd className="tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
            </details>
          ))}
        </div>
      )}
      {rows.length > limit && (
        <Button className="mt-4" onClick={() => setLimit(limit + 12)}>
          {t('showMore')}
        </Button>
      )}
    </section>
  )
}

function HeartTimeline({ points }: { points: HeartPoint[] }) {
  const t = useTranslations('HealthActivity')
  if (!points.length) return <p className="mt-3 text-sm text-muted-foreground">{t('noData')}</p>
  const min = Math.min(...points.map((point) => point.bpm))
  const max = Math.max(...points.map((point) => point.bpm))
  const day = healthDay(new Date((points[0]?.time ?? 0) * 1000))
  const start = Date.parse(`${day}T00:00:00+08:00`) / 1000
  const x = (time: number) => 40 + ((time - start) / 86_400) * 650
  const y = (bpm: number) => 118 - ((bpm - min) / Math.max(1, max - min)) * 100
  let path = ''
  let previous: HeartPoint | undefined
  for (const point of points) {
    path += `${previous && point.time - previous.time <= 300 ? 'L' : 'M'}${x(point.time)},${y(point.bpm)} `
    previous = point
  }
  return (
    <figure className="mt-4">
      <svg viewBox="0 0 720 152" className="w-full" role="img" aria-label={t('heartTimeline')}>
        <title>{t('heartTimeline')}</title>
        <path d={path} fill="none" stroke={chartColor} strokeWidth="2" />
        {points.length === 1 && points[0] && (
          <circle cx={x(points[0].time)} cy={y(points[0].bpm)} r="3" fill={chartColor} />
        )}
        {[0, 6, 12, 18, 24].map((hour) => (
          <text
            key={hour}
            x={x(start + hour * 3600)}
            y="144"
            textAnchor="middle"
            fontSize="14"
            fill="currentColor"
          >
            {String(hour).padStart(2, '0')}:00
          </text>
        ))}
        {[...new Set([min, max])].map((bpm) => (
          <text key={bpm} x="34" y={y(bpm) + 4} textAnchor="end" fontSize="14" fill="currentColor">
            {bpm}
          </text>
        ))}
      </svg>
      <figcaption className="text-sm text-muted-foreground">
        {t('heartSampleCount', { count: points.length })} · {min}–{max} bpm
      </figcaption>
    </figure>
  )
}

function Recovery({ summary }: { summary: HealthSummary }) {
  const t = useTranslations('HealthActivity')
  const format = useHealthFormat()
  const [range, setRange] = useState(7)
  const [heartDate, setHeartDate] = useState('')
  const [sleepDate, setSleepDate] = useState('')
  const [heart, setHeart] = useState<{ date: string; points: HeartPoint[] }>()
  const [failedDate, setFailedDate] = useState('')
  const [attempt, setAttempt] = useState(0)
  const heartId = useId()
  const sleepId = useId()
  // biome-ignore lint/correctness/useExhaustiveDependencies: retries must repeat the same date request.
  useEffect(() => {
    if (!heartDate) return
    const controller = new AbortController()
    getHealth(
      `${endpoint}?heartDate=${encodeURIComponent(heartDate)}`,
      z.object({ points: z.array(heartPointSchema) }),
      controller.signal,
    )
      .then(({ points }) => {
        if (!controller.signal.aborted) setHeart({ date: heartDate, points })
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailedDate(heartDate)
      })
    return () => controller.abort()
  }, [heartDate, attempt])
  const dates = daySpan(summary.today, range)
  const heartDays = new Map(summary.heartRate.map((entry) => [entry.date, entry]))
  const sleeping = new Map(summary.sleep.map((entry) => [entry.date, entry]))
  const sleep = sleeping.get(sleepDate)
  return (
    <section className={panelClass}>
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h3 className="font-semibold text-xl">{t('recoveryTitle')}</h3>
        <RangeField
          range={range}
          onRange={(value) => {
            setRange(value)
            setSleepDate('')
            setHeartDate('')
          }}
          options={[7, 30, 90]}
        />
      </div>
      <h4 className="mt-4 font-medium">{t('heartRate')}</h4>
      <HealthChart
        label={t('heartRate')}
        days={dates.map((date) => ({
          date,
          values: [heartDays.get(date)?.min ?? null, heartDays.get(date)?.max ?? null],
        }))}
        series={[
          { label: t('minimumBpm'), color: chartColor },
          { label: t('maximumBpm'), color: secondColor },
        ]}
        unit="bpm"
        mode="line"
      />
      {dates.some((date) => heartDays.has(date)) && (
        <label htmlFor={heartId} className="mt-4 inline-flex items-center gap-2 text-sm">
          {t('heartTimeline')}
          <select
            id={heartId}
            className={fieldClass}
            value={heartDate}
            onChange={(event) => {
              setHeartDate(event.target.value)
              setFailedDate('')
              setHeart(undefined)
            }}
          >
            <option value="">{t('chooseDay')}</option>
            {dates
              .filter((date) => heartDays.has(date))
              .map((date) => (
                <option key={date}>{date}</option>
              ))}
          </select>
        </label>
      )}
      {heartDate &&
        (heart?.date === heartDate ? (
          <HeartTimeline points={heart.points} />
        ) : failedDate === heartDate ? (
          <p className="mt-3 text-sm">
            {t('loadFailed')}{' '}
            <Button
              onClick={() => {
                setFailedDate('')
                setAttempt(attempt + 1)
              }}
            >
              {t('retry')}
            </Button>
          </p>
        ) : (
          <p role="status" className="mt-3 text-sm">
            {t('loading')}
          </p>
        ))}
      <div className="mt-6 border-t pt-4">
        <h4 className="font-medium">{t('sleep')}</h4>
        <HealthChart
          label={t('sleep')}
          days={dates.map((date) => ({ date, values: [sleeping.get(date)?.asleepMin ?? null] }))}
          series={[{ label: t('sleep'), color: chartColor }]}
          unit={t('minuteUnit')}
          mode="bar"
        />
        {dates.some((date) => sleeping.has(date)) && (
          <label htmlFor={sleepId} className="mt-4 inline-flex items-center gap-2 text-sm">
            {t('sleepDetails')}
            <select
              id={sleepId}
              className={fieldClass}
              value={sleepDate}
              onChange={(event) => setSleepDate(event.target.value)}
            >
              <option value="">{t('chooseDay')}</option>
              {dates
                .filter((date) => sleeping.has(date))
                .map((date) => (
                  <option key={date}>{date}</option>
                ))}
            </select>
          </label>
        )}
        {sleep && (
          <div className="mt-3 space-y-3 text-sm">
            <dl className="flex flex-wrap gap-x-4 gap-y-2">
              {[
                [
                  t('stages.deep'),
                  format.duration(sleep.deepMin === null ? null : sleep.deepMin * 60),
                ],
                [
                  t('stages.light'),
                  format.duration(sleep.lightMin === null ? null : sleep.lightMin * 60),
                ],
                [
                  t('stages.rem'),
                  format.duration(sleep.remMin === null ? null : sleep.remMin * 60),
                ],
                [
                  t('stages.awake'),
                  format.duration(sleep.awakeMin === null ? null : sleep.awakeMin * 60),
                ],
                [
                  t('averageBpm'),
                  sleep.invalidBpm ? t('invalid') : format.value(sleep.avgBpm, 'bpm'),
                ],
                [
                  t('averageSpo2'),
                  sleep.invalidSpo2 ? t('invalid') : format.value(sleep.avgSpo2, '%'),
                ],
              ].map(([name, value]) => (
                <div key={name}>
                  <dt className="text-muted-foreground">{name}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            {sleep.sessions.map((session) => (
              <details className="border-t pt-2" key={session.start}>
                <summary className="cursor-pointer">
                  {format.when(new Date(session.start * 1000), 'short')} –{' '}
                  {format.when(new Date(session.end * 1000), 'short')} ·{' '}
                  {format.duration(session.asleepMin === null ? null : session.asleepMin * 60)}
                </summary>
                {session.stages.length === 0 ? (
                  <p className="mt-2 text-muted-foreground">{t('noStages')}</p>
                ) : (
                  <ol className="mt-2 space-y-1 pl-4">
                    {session.stages.map((stage) => (
                      <li key={`${stage.start}-${stage.end}`}>
                        {format.clock(stage.start)} – {format.clock(stage.end)} ·{' '}
                        {t(`stages.${stage.stage}`)}
                      </li>
                    ))}
                  </ol>
                )}
              </details>
            ))}
          </div>
        )}
      </div>
    </section>
  )
}

export function useHealthActivity() {
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<{ data?: HealthSummary; failed?: boolean }>({})
  // biome-ignore lint/correctness/useExhaustiveDependencies: retries must repeat the same summary request.
  useEffect(() => {
    const controller = new AbortController()
    getHealth(endpoint, healthSummarySchema, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setState({ data })
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ failed: true })
      })
    return () => controller.abort()
  }, [attempt])
  return {
    ...state,
    onSaved: (data: HealthSummary) => setState({ data }),
    retry: () => {
      setState({})
      setAttempt((value) => value + 1)
    },
  }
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
  return (
    <section className="mb-6 space-y-4" aria-label={t('syncedData')}>
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="font-bold text-2xl">{t('syncedData')}</h2>
        {summary.sync.length > 0 && (
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">{t('syncStatus')}</summary>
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
      </div>
      <Activity summary={summary} energy={energy} onRecord={onRecord} />
      <Workouts summary={summary} />
      <Recovery summary={summary} />
    </section>
  )
}
