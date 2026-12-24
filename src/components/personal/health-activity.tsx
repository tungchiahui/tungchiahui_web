'use client'

import {
  Activity,
  Bike,
  ChevronDown,
  Dumbbell,
  Footprints,
  Mountain,
  PersonStanding,
  Plus,
  Waves,
} from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { z } from 'zod'
import {
  type dailyEnergy,
  type HealthSummary,
  type HeartPoint,
  healthDay,
  healthSummarySchema,
  heartPointSchema,
  type KnownWorkoutType,
  mealTypes,
  shiftDay,
  workoutType,
} from '@/health/activity-contracts'
import { healthTimeZone } from '@/health/contracts'
import { isRunningWorkout, workoutMetrics, workoutPaceLabel } from '@/health/workout-trends'
import { cn } from '@/lib/utils'
import { Button } from '../ui/button'
import { type ChartDay, HealthChart, HealthChartPlot, useHealthChartWidth } from './health-charts'
import { SleepTimeline, SleepTrend } from './health-sleep'
import { HealthWorkoutTrends } from './health-workout-trends'
import { fieldClass, panelClass } from './tracker-toolbar'

const endpoint = '/api/ops/health/activity'
const totalColor = 'var(--health-total)'
const restingColor = 'var(--health-resting)'
const activeColor = 'var(--health-active)'
const intakeColor = 'var(--health-intake)'
const deficitColor = 'var(--health-deficit)'
const heartColor = 'var(--health-heart)'
const stepsColor = 'var(--health-steps)'
const sleepColor = 'var(--health-sleep)'
class HealthAccessDenied extends Error {}
async function getHealth<T>(path: string, schema: z.ZodType<T>, signal: AbortSignal) {
  const result = await fetch(path, {
    cache: 'no-store',
    signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
  })
  if (result.status === 401 || result.status === 403) throw new HealthAccessDenied()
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

const sportIcons = {
  unknown: Activity,
  biking: Bike,
  running: Footprints,
  walking: Footprints,
  treadmill: Footprints,
  stationary_biking: Bike,
  swimming: Waves,
  pool_swimming: Waves,
  open_water_swimming: Waves,
  strength_training: Dumbbell,
  dumbbell_training: Dumbbell,
  barbell_training: Dumbbell,
  hiking: Mountain,
  mountaineering: Mountain,
  elliptical: Activity,
  yoga: PersonStanding,
  rowing: Waves,
  free_training: Activity,
  jump_rope: Activity,
  stair_climbing_machine: Footprints,
  stair_climbing: Footprints,
  stepper: Footprints,
  physical_training: Activity,
  spinning: Bike,
} satisfies Record<KnownWorkoutType, typeof Activity>

const sportNames = Object.keys(sportIcons) as KnownWorkoutType[]

export function Workouts({ summary }: { summary: Pick<HealthSummary, 'workouts' | 'today'> }) {
  const t = useTranslations('HealthActivity')
  const format = useHealthFormat()
  const [range, setRange] = useState(30)
  const [kind, setKind] = useState('all')
  const [limit, setLimit] = useState(12)
  const [aroundSix, setAroundSix] = useState(false)
  const [selectedStart, setSelectedStart] = useState<number>()
  const id = useId()
  const sportName = (sport: string) => {
    const key = sportNames.find((name) => name === sport)
    return key
      ? t(`sports.${key}`)
      : t('otherSport', { sport: sport.replace(/^unknown:/u, '').replaceAll('_', ' ') })
  }
  const types = [...new Set(summary.workouts.map(workoutType))].map((value) => ({
    value,
    label: sportName(value),
  }))
  const start = shiftDay(summary.today, 1 - range)
  const running = isRunningWorkout(kind)
  const rows = summary.workouts
    .filter((item) => {
      const date = healthDay(new Date(item.start * 1000))
      return (
        date >= start &&
        date <= summary.today &&
        (kind === 'all' || workoutType(item) === kind) &&
        (!running ||
          !aroundSix ||
          (item.distanceM !== null && item.distanceM >= 5000 && item.distanceM <= 7000))
      )
    })
    .sort((a, b) => b.start - a.start)
  const selected = rows.find((row) => row.start === selectedStart) ?? rows[0]
  const recordId = (time: number) => `${id}-workout-${time}`
  const seconds = rows.flatMap((row) => (row.durationSeconds === null ? [] : [row.durationSeconds]))
  return (
    <section className={`${panelClass} health-activity-palette`} aria-label={t('workoutsTitle')}>
      <h2 className="font-semibold text-xl">{t('workoutsTitle')}</h2>
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3 rounded-xl border bg-muted/30 p-3 sm:px-4">
        <RangeField
          range={range}
          onRange={(value) => {
            setRange(value)
            setLimit(12)
            setSelectedStart(undefined)
          }}
          options={[7, 30, 90]}
        />
        <label htmlFor={id} className="flex min-w-0 items-center gap-2 text-sm">
          <span className="shrink-0">{t('sportType')}</span>
          <select
            id={id}
            className={`${fieldClass} min-w-0`}
            value={kind}
            onChange={(event) => {
              setKind(event.target.value)
              setLimit(12)
              setSelectedStart(undefined)
            }}
          >
            <option value="all">{t('allTypes')}</option>
            {types.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {running && (
          <label className="inline-flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={aroundSix}
              onChange={({ currentTarget }) => {
                setAroundSix(currentTarget.checked)
                setLimit(12)
                setSelectedStart(undefined)
              }}
            />
            {t('aroundSixKm')}
          </label>
        )}
        {(range !== 30 || kind !== 'all') && (
          <Button
            className="border bg-background px-3 text-foreground"
            onClick={() => {
              setRange(30)
              setKind('all')
              setLimit(12)
              setAroundSix(false)
              setSelectedStart(undefined)
            }}
          >
            {t('resetWorkoutFilters')}
          </Button>
        )}
      </div>
      <p aria-live="polite" className="mt-4 flex flex-wrap gap-x-2 text-sm">
        <span className="font-medium tabular-nums">
          {t('workoutCount', { count: rows.length })}
        </span>
        {seconds.length > 0 && (
          <span className="text-muted-foreground">
            {t('durationTotal', { value: format.duration(seconds.reduce((a, b) => a + b, 0)) })}
          </span>
        )}
      </p>
      {selected && (
        <HealthWorkoutTrends
          rows={rows}
          start={start}
          today={summary.today}
          selectedStart={selected.start}
          onSelect={(time) => {
            setSelectedStart(time)
            setLimit(Math.max(limit, rows.findIndex((row) => row.start === time) + 1))
          }}
          recordLink={`#${recordId(selected.start)}`}
          sportName={sportName}
          formatDuration={format.duration}
        />
      )}
      {rows.length === 0 ? (
        <p className="mt-3 rounded-xl border border-dashed p-4 text-muted-foreground text-sm">
          {t('noMatchingWorkouts')}
        </p>
      ) : (
        <ul className="mt-3 space-y-2">
          {rows.slice(0, limit).map((row) => {
            const type = workoutType(row)
            const iconKey = sportNames.find((name) => name === type) ?? 'unknown'
            const Icon = sportIcons[iconKey]
            const timestamp = new Date(row.start * 1000)
            const metrics = workoutMetrics(row)
            const run = isRunningWorkout(type)
            const stats = [
              [
                t('workoutDuration'),
                row.durationSeconds === null ? null : format.duration(row.durationSeconds),
              ],
              [
                t('workoutDistance'),
                row.distanceM === null ? null : format.value(row.distanceM / 1000, 'km'),
              ],
              [t('active'), row.activeKcal === null ? null : format.value(row.activeKcal, 'kcal')],
              [
                run ? t('averagePace') : t('averageSpeed'),
                run && metrics.pace !== null
                  ? `${workoutPaceLabel(metrics.pace)} /km`
                  : metrics.speed === null
                    ? null
                    : format.value(metrics.speed, 'km/h'),
              ],
              [t('averageBpm'), row.avgBpm === null ? null : format.value(row.avgBpm, 'bpm')],
            ] as const
            return (
              <li
                className="scroll-mt-24"
                id={recordId(row.start)}
                key={row.start}
                data-selected={selectedStart === row.start || undefined}
              >
                <details
                  className={cn(
                    'group overflow-hidden rounded-xl border bg-card text-sm',
                    selectedStart === row.start && 'border-primary/45',
                  )}
                >
                  <summary className="grid cursor-pointer list-none grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-3 py-3 hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-primary focus-visible:-outline-offset-2 sm:px-4 [&::-webkit-details-marker]:hidden">
                    <span className="flex size-10 items-center justify-center rounded-xl bg-[color-mix(in_srgb,var(--health-active)_12%,transparent)] text-(--health-active)">
                      <Icon className="size-5" aria-hidden="true" />
                    </span>
                    <span className="min-w-0">
                      <span className="block break-words font-semibold">{sportName(type)}</span>
                      <time
                        dateTime={timestamp.toISOString()}
                        className="mt-1 block text-muted-foreground text-xs"
                      >
                        {format.when(timestamp)}
                      </time>
                    </span>
                    <ChevronDown
                      className="col-start-3 row-start-1 size-4 text-muted-foreground transition-transform group-open:rotate-180"
                      aria-hidden="true"
                    />
                    {stats.some(([, value]) => value !== null) && (
                      <span className="col-span-full grid grid-cols-3 gap-2 border-t pt-2 sm:grid-cols-5">
                        {stats.map(
                          ([label, value]) =>
                            value !== null && (
                              <span key={label} className="min-w-0">
                                <span className="block text-muted-foreground text-xs">{label}</span>
                                <span className="mt-0.5 block break-words font-medium tabular-nums">
                                  {value}
                                </span>
                              </span>
                            ),
                        )}
                      </span>
                    )}
                  </summary>
                  <dl className="grid grid-cols-2 gap-3 border-t bg-muted/30 p-3 sm:grid-cols-3 sm:px-4">
                    {[
                      [
                        t('ended'),
                        row.end === null ? t('missing') : format.when(new Date(row.end * 1000)),
                      ],
                      [t('workoutTotal'), format.value(row.totalKcal, 'kcal')],
                      [t('averageBpm'), format.value(row.avgBpm, 'bpm')],
                      [t('maximumBpm'), format.value(row.maxBpm, 'bpm')],
                      [t('steps'), format.value(row.steps)],
                      ...(row.sport === null
                        ? [[t('sourceSport'), format.value(row.sportCode)]]
                        : []),
                    ].map(([name, value]) => (
                      <div key={name}>
                        <dt className="text-muted-foreground text-xs">{name}</dt>
                        <dd className="mt-1 tabular-nums">{value}</dd>
                      </div>
                    ))}
                  </dl>
                </details>
              </li>
            )
          })}
        </ul>
      )}
      {rows.length > limit && (
        <Button className="mt-4" onClick={() => setLimit(limit + 12)}>
          {t('showMore')}
        </Button>
      )}
    </section>
  )
}

function HeartTimeline({ date, points }: { date: string; points: HeartPoint[] }) {
  const t = useTranslations('HealthActivity')
  const format = useHealthFormat()
  const { container, chartWidth } = useHealthChartWidth()
  const [pointIndex, setPointIndex] = useState<number>()
  if (!points.length) return <p className="mt-3 text-sm text-muted-foreground">{t('noData')}</p>
  const min = Math.min(...points.map((point) => point.bpm))
  const max = Math.max(...points.map((point) => point.bpm))
  const start = Date.parse(`${date}T00:00:00+08:00`) / 1000
  const left = 36
  const plotWidth = chartWidth - left - 18
  const height = chartWidth < 480 ? 168 : 192
  const bottom = height - 28
  const x = (time: number) => left + ((time - start) / 86_400) * plotWidth
  const y = (bpm: number) =>
    min === max ? (bottom + 18) / 2 : bottom - ((bpm - min) / (max - min)) * (bottom - 18)
  const selected = pointIndex === undefined ? undefined : points[pointIndex]
  const sliderPoint = selected ?? points.at(-1)
  const sliderLabel = sliderPoint
    ? `${format.clock(sliderPoint.time)} · ${format.value(sliderPoint.bpm, 'bpm')}`
    : ''
  let path = ''
  const isolated: HeartPoint[] = []
  for (const [index, point] of points.entries()) {
    const previous = points[index - 1]
    const next = points[index + 1]
    const connected = previous && point.time - previous.time <= 300
    path += `${connected ? 'L' : 'M'}${x(point.time)},${y(point.bpm)} `
    if (!connected && (!next || next.time - point.time > 300)) isolated.push(point)
  }
  return (
    <figure ref={container} className="mt-3 min-w-0">
      <HealthChartPlot
        label={t('heartTimeline')}
        width={chartWidth}
        height={height}
        inspect={(pointerX) => {
          const time = start + ((pointerX - left) / plotWidth) * 86_400
          let closest = 0
          let distance = Infinity
          for (const [index, point] of points.entries()) {
            const delta = Math.abs(point.time - time)
            if (delta < distance) {
              closest = index
              distance = delta
            }
          }
          setPointIndex(closest)
        }}
        clear={() => setPointIndex(undefined)}
        tooltip={
          selected
            ? {
                x: x(selected.time),
                content: <p className="font-medium tabular-nums">{sliderLabel}</p>,
              }
            : null
        }
      >
        <path d={path} fill="none" stroke={heartColor} strokeWidth="2" />
        {isolated.map((point) => (
          <circle key={point.time} cx={x(point.time)} cy={y(point.bpm)} r="2.5" fill={heartColor} />
        ))}
        {selected && (
          <>
            <line
              x1={x(selected.time)}
              x2={x(selected.time)}
              y1="18"
              y2={bottom}
              stroke="currentColor"
              opacity="0.35"
              strokeDasharray="4 4"
            />
            <circle cx={x(selected.time)} cy={y(selected.bpm)} r="4.5" fill={heartColor} />
          </>
        )}
        {[0, 6, 12, 18, 24].map((hour) => (
          <text
            key={hour}
            x={x(start + hour * 3600)}
            y={height - 8}
            textAnchor={hour === 0 ? 'start' : hour === 24 ? 'end' : 'middle'}
            fontSize="12"
            fill="currentColor"
          >
            {String(hour).padStart(2, '0')}:00
          </text>
        ))}
        {[...new Set([min, max])].map((bpm) => (
          <text
            key={bpm}
            x={left - 6}
            y={y(bpm) + 4}
            textAnchor="end"
            fontSize="12"
            fill="currentColor"
          >
            {bpm}
          </text>
        ))}
      </HealthChartPlot>
      <figcaption className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm">
        <span className="text-muted-foreground">
          {t('heartSampleCount', { count: points.length })} · {min}–{max} bpm
        </span>
        {points.length > 1 && (
          <label className="flex min-h-11 flex-wrap items-center gap-x-2">
            {t('chartTime')}
            <input
              type="range"
              min={0}
              max={points.length - 1}
              value={pointIndex ?? points.length - 1}
              onChange={(event) => setPointIndex(event.target.valueAsNumber)}
              className="min-h-11 w-32 accent-(--health-heart)"
              aria-valuetext={sliderLabel}
            />
          </label>
        )}
      </figcaption>
    </figure>
  )
}

function DailyHeartTimeline({ date, isToday }: { date: string; isToday: boolean }) {
  const t = useTranslations('HealthActivity')
  const [result, setResult] = useState<HeartPoint[] | 'failed'>()
  const [request, setRequest] = useState({ date })
  useEffect(() => {
    const controller = new AbortController()
    getHealth(
      `${endpoint}?heartDate=${encodeURIComponent(request.date)}`,
      z.object({ points: z.array(heartPointSchema) }),
      controller.signal,
    )
      .then(({ points }) => {
        if (!controller.signal.aborted) setResult(points)
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult('failed')
      })
    return () => controller.abort()
  }, [request])
  if (result === 'failed')
    return (
      <p className="mt-3 text-sm">
        {t('loadFailed')}{' '}
        <Button
          onClick={() => {
            setResult(undefined)
            setRequest({ date })
          }}
        >
          {t('retry')}
        </Button>
      </p>
    )
  if (result?.length === 0 && isToday)
    return <p className="mt-3 text-sm text-muted-foreground">{t('heartTodayEmpty')}</p>
  if (result) return <HeartTimeline date={date} points={result} />
  return (
    <p role="status" className="mt-3 text-sm">
      {t('loading')}
    </p>
  )
}

export function HealthRecovery({ summary }: { summary: HealthSummary }) {
  const t = useTranslations('HealthActivity')
  const format = useHealthFormat()
  const [range, setRange] = useState(7)
  const [chosenHeartDate, setHeartDate] = useState('')
  const [sleepDate, setSleepDate] = useState('')
  const heartId = useId()
  const dates = daySpan(summary.today, range)
  const heartDays = new Map(summary.heartRate.map((entry) => [entry.date, entry]))
  const heartDates = dates.filter((date) => date === summary.today || heartDays.has(date))
  const heartDate = heartDates.includes(chosenHeartDate) ? chosenHeartDate : summary.today
  const sleeping = new Map(summary.sleep.map((entry) => [entry.date, entry]))
  const steps = new Map(summary.steps.map((entry) => [entry.date, entry]))
  const selectedSleepDate =
    sleepDate || dates.findLast((date) => sleeping.has(date)) || summary.today
  const sleep = sleeping.get(selectedSleepDate)
  return (
    <section className={`${panelClass} health-activity-palette`} aria-label={t('recoveryTitle')}>
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h3 className="font-semibold text-xl">{t('recoveryTitle')}</h3>
        <RangeField
          range={range}
          onRange={(value) => {
            setRange(value)
            setSleepDate('')
          }}
          options={[7, 30, 90]}
        />
      </div>
      <details className="mt-4 rounded-xl border p-3">
        <summary className="cursor-pointer font-medium text-sm">{t('steps')}</summary>
        <HealthChart
          label={t('steps')}
          days={dates.map((date) => {
            const data = steps.get(date)
            return {
              date,
              values: [data?.steps ?? null],
              note:
                data?.distanceM == null
                  ? ''
                  : t('distanceAmount', { value: format.value(data.distanceM / 1000, 'km') }),
            }
          })}
          series={[{ label: t('steps'), color: stepsColor }]}
          unit=""
        />
      </details>
      <h4 className="mt-4 font-medium">{t('heartRate')}</h4>
      <HealthChart
        label={t('heartRate')}
        days={dates.map((date) => ({
          date,
          values: [heartDays.get(date)?.min ?? null, heartDays.get(date)?.max ?? null],
        }))}
        series={[
          { label: t('minimumBpm'), color: 'var(--health-heart-low)', dashed: true },
          { label: t('maximumBpm'), color: heartColor },
        ]}
        selection={{ date: heartDate, onChange: setHeartDate, dates: heartDates }}
        unit="bpm"
      />
      <section className="mt-6 border-t pt-4" aria-label={t('heartTimeline')}>
        <h4 className="font-medium">{t('heartTimeline')}</h4>
        <label htmlFor={heartId} className="mt-2 inline-flex flex-wrap items-center gap-2 text-sm">
          {t('chartDate')}
          <select
            id={heartId}
            className={cn(fieldClass, 'min-h-11 w-auto')}
            value={heartDate}
            onChange={(event) => setHeartDate(event.target.value)}
          >
            {heartDates.map((date) => (
              <option key={date}>{date}</option>
            ))}
          </select>
        </label>
        <DailyHeartTimeline
          key={`${heartDate}:${summary.sync.find((item) => item.kind === 'heartRate')?.at ?? ''}`}
          date={heartDate}
          isToday={heartDate === summary.today}
        />
      </section>
      <section className="mt-6 border-t pt-4" aria-label={t('sleep')}>
        <h4 className="font-medium">{t('sleep')}</h4>
        <SleepTrend
          dates={dates}
          sleeping={sleeping}
          date={selectedSleepDate}
          onDate={setSleepDate}
          duration={format.duration}
        />
        {sleep && (
          <div className="mt-3 space-y-3 text-sm">
            <dl className="flex flex-wrap gap-x-4 gap-y-2">
              {[
                [
                  t('stages.deep'),
                  format.duration(sleep.deepMin === null ? null : sleep.deepMin * 60),
                  sleepColor,
                ],
                [
                  t('stages.light'),
                  format.duration(sleep.lightMin === null ? null : sleep.lightMin * 60),
                  sleepColor,
                ],
                [
                  t('stages.rem'),
                  format.duration(sleep.remMin === null ? null : sleep.remMin * 60),
                  sleepColor,
                ],
                [
                  t('stages.awake'),
                  format.duration(sleep.awakeMin === null ? null : sleep.awakeMin * 60),
                  sleepColor,
                ],
                [
                  t('averageBpm'),
                  sleep.invalidBpm ? t('invalid') : format.value(sleep.avgBpm, 'bpm'),
                  heartColor,
                ],
                [
                  t('averageSpo2'),
                  sleep.invalidSpo2 ? t('invalid') : format.value(sleep.avgSpo2, '%'),
                ],
              ].map(([name, value, color]) => (
                <div key={name}>
                  <dt className="text-muted-foreground">{name}</dt>
                  <dd style={{ color }}>{value}</dd>
                </div>
              ))}
            </dl>
            {sleep.sessions.map((session) => (
              <div className="border-t pt-2" key={session.start}>
                <SleepTimeline session={session} />
                <details className="mt-2">
                  <summary className="cursor-pointer">
                    {format.when(new Date(session.start * 1000), 'short')} –{' '}
                    {format.when(new Date(session.end * 1000), 'short')} ·{' '}
                    {format.duration(session.asleepMin === null ? null : session.asleepMin * 60)}
                  </summary>
                  {session.stages.length > 0 && (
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
              </div>
            ))}
          </div>
        )}
      </section>
    </section>
  )
}

export function useHealthActivity() {
  const [state, setState] = useState<{ data?: HealthSummary; failed?: boolean }>({})
  const pending = useRef<AbortController | null>(null)
  const refreshed = useRef(0)
  const accept = useCallback((data: HealthSummary) => {
    // A meal write returns a complete summary. Retire any older background read.
    pending.current?.abort()
    pending.current = null
    refreshed.current = Date.now()
    setState({ data })
  }, [])
  const refresh = useCallback(async () => {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    try {
      const data = await getHealth(endpoint, healthSummarySchema, controller.signal)
      if (!controller.signal.aborted) accept(data)
    } catch (error) {
      if (!controller.signal.aborted)
        setState((old) =>
          error instanceof HealthAccessDenied ? { failed: true } : { ...old, failed: true },
        )
    } finally {
      if (pending.current === controller) pending.current = null
    }
  }, [accept])
  useEffect(() => {
    void refresh()
    return () => {
      pending.current?.abort()
      pending.current = null
    }
  }, [refresh])
  useEffect(() => {
    const today = state.data?.today
    const resume = () => {
      if (document.visibilityState !== 'visible') return
      if (
        state.failed ||
        today !== healthDay(new Date()) ||
        Date.now() - refreshed.current >= 60_000
      )
        void refresh()
    }
    const current = healthDay(new Date())
    const midnight = Date.parse(`${shiftDay(current, 1)}T00:00:00+08:00`)
    const timer = window.setTimeout(
      resume,
      today && today !== current ? 60_000 : midnight - Date.now(),
    )
    window.addEventListener('focus', resume)
    document.addEventListener('visibilitychange', resume)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', resume)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [refresh, state])
  return { ...state, onSaved: accept, retry: refresh }
}
