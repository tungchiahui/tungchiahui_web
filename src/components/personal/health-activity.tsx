'use client'

import { useFormatter, useTranslations } from 'next-intl'
import { useEffect, useId, useState } from 'react'
import { z } from 'zod'
import {
  dailyEnergy,
  type HealthSummary,
  type HeartPoint,
  healthDay,
  healthSummarySchema,
  heartPointSchema,
  type ScaleEnergy,
  shiftDay,
  workoutType,
} from '@/health/activity-contracts'
import { healthTimeZone } from '@/health/contracts'
import { Button } from '../ui/button'
import { type ChartDay, HealthChart } from './health-charts'
import { NutritionLog } from './nutrition-log'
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

function Activity({
  summary,
  measurements,
}: {
  summary: HealthSummary
  measurements: readonly ScaleEnergy[]
}) {
  const t = useTranslations('HealthActivity')
  const format = useHealthFormat()
  const [range, setRange] = useState(7)
  const dates = daySpan(summary.today, range)
  const energy = new Map(dailyEnergy(summary, measurements).map((row) => [row.date, row]))
  const steps = new Map(summary.steps.map((row) => [row.date, row]))
  const consumption: ChartDay[] = dates.map((date) => {
    const row = energy.get(date)
    const source =
      row?.source === 's400'
        ? t('s400Source')
        : row?.source === 'mifit'
          ? t('mifitSource')
          : t('missing')
    const note = row
      ? [
          t('restingSource', { source }),
          t('total', { value: format.value(row.total, 'kcal') }),
          row.measuredAt ? format.when(new Date(row.measuredAt)) : '',
          date === summary.today ? t('partialToday') : '',
        ]
          .filter(Boolean)
          .join(' · ')
      : ''
    return { date, values: [row?.resting ?? null, row?.active ?? null], note }
  })
  const deficits: ChartDay[] = dates.map((date) => {
    const row = energy.get(date)
    const value = row?.deficit ?? null
    const note =
      row?.intake == null
        ? t('intakeUnrecorded')
        : [
            t('intakeAmount', { value: format.value(row.intake, 'kcal') }),
            value === null
              ? t('missing')
              : value === 0
                ? t('balanced')
                : value > 0
                  ? t('deficit')
                  : t('surplus'),
            date === summary.today ? t('partialToday') : '',
          ]
            .filter(Boolean)
            .join(' · ')
    return { date, values: [value], note }
  })
  const stepDays: ChartDay[] = dates.map((date) => {
    const data = steps.get(date)
    return {
      date,
      values: [data?.steps ?? null],
      note:
        data?.distanceM == null
          ? ''
          : t('distanceAmount', { value: format.value(data.distanceM / 1000, 'km') }),
    }
  })
  return (
    <section className={panelClass}>
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h3 className="font-semibold text-xl">{t('activityTitle')}</h3>
        <RangeField range={range} onRange={setRange} options={[7, 30, 90]} />
      </div>
      <div className="mt-5 space-y-7">
        <div>
          <h4 className="font-medium">{t('energy')}</h4>
          <HealthChart
            label={t('energy')}
            days={consumption}
            series={[
              { label: t('resting'), color: chartColor },
              { label: t('active'), color: secondColor },
            ]}
            mode="bar"
            unit="kcal"
          />
          <p className="mt-3 text-sm text-muted-foreground">{t('energyExplanation')}</p>
        </div>
        <div className="border-t pt-4">
          <h4 className="font-medium">{t('energyBalance')}</h4>
          <HealthChart
            label={t('energyBalance')}
            days={deficits}
            series={[{ label: t('energyBalance'), color: chartColor }]}
            mode="signed"
            unit="kcal"
          />
          {!deficits.some((day) => day.values[0] !== null) && (
            <p className="mt-2 text-sm text-muted-foreground">{t('balanceEmpty')}</p>
          )}
          {dates.filter((date) => energy.get(date)?.intake != null).length > 0 && (
            <details className="mt-3 text-sm">
              <summary className="cursor-pointer">{t('intakeHistory')}</summary>
              <ul className="mt-2 space-y-1 tabular-nums">
                {[...dates].reverse().map((date) => {
                  const row = energy.get(date)
                  return (
                    <li key={date} className="flex justify-between gap-4 border-b py-1">
                      <time dateTime={date}>{date}</time>
                      <span>
                        {row?.intake == null
                          ? t('intakeUnrecorded')
                          : format.value(row.intake, 'kcal')}
                      </span>
                    </li>
                  )
                })}
              </ul>
            </details>
          )}
        </div>
        <div className="border-t pt-4">
          <h4 className="font-medium">{t('steps')}</h4>
          <HealthChart
            label={t('steps')}
            days={stepDays}
            series={[{ label: t('steps'), color: chartColor }]}
            mode="bar"
            unit=""
          />
        </div>
      </div>
    </section>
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

export function HealthActivity({ measurements }: { measurements: readonly ScaleEnergy[] }) {
  const t = useTranslations('HealthActivity')
  const format = useHealthFormat()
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
  return (
    <section className="mb-6 space-y-4" aria-label={t('syncedData')}>
      {state.failed ? (
        <div className={panelClass}>
          <p role="status">{t('loadFailed')}</p>
          <Button
            className="mt-3"
            onClick={() => {
              setState({})
              setAttempt(attempt + 1)
            }}
          >
            {t('retry')}
          </Button>
        </div>
      ) : state.data ? (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h2 className="font-bold text-2xl">{t('syncedData')}</h2>
            {state.data.sync.length > 0 && (
              <details className="text-sm">
                <summary className="cursor-pointer text-muted-foreground">
                  {t('syncStatus')}
                </summary>
                <ul className="mt-2 space-y-1">
                  {state.data.sync.map((item) => (
                    <li key={item.kind}>
                      {t(`sources.${item.kind}`)} · {format.when(new Date(item.at))}
                      {item.partial ? ` · ${t('partialSync')}` : ''}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
          <NutritionLog summary={state.data} onSaved={(data) => setState({ data })} />
          <Activity summary={state.data} measurements={measurements} />
          <Workouts summary={state.data} />
          <Recovery summary={state.data} />
        </>
      ) : (
        <p role="status" className="text-sm text-muted-foreground">
          {t('loading')}
        </p>
      )}
    </section>
  )
}
