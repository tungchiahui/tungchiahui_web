import { useFormatter, useTranslations } from 'next-intl'
import { useId, useState } from 'react'
import { shiftDay, type Workout, workoutType } from '@/health/activity-contracts'
import { healthTimeZone } from '@/health/contracts'
import {
  isRunningWorkout,
  workoutMetrics,
  workoutPaceLabel,
  workoutVolume,
} from '@/health/workout-trends'
import { Button } from '../ui/button'
import { HealthChart, HealthChartPlot, useHealthChartWidth } from './health-charts'
import { fieldClass } from './tracker-toolbar'

type Point = ReturnType<typeof workoutMetrics> & { workout: Workout }
type Metric = {
  label: string
  unit: string
  color: string
  value: (point: Point) => number | null
  format: (value: number) => string
  invert?: boolean
  pointsOnly?: boolean
}

const plotHeight = 82
const left = 62
const top = 12
const bottom = 72

function WorkoutPlot({
  metric,
  points,
  width,
  x,
  current,
  tooltipTitle,
  inspect,
  choose,
}: {
  metric: Metric
  points: readonly Point[]
  width: number
  x: (time: number) => number
  current: Point
  tooltipTitle: string | undefined
  inspect: (time: number | undefined) => void
  choose: (time: number) => void
}) {
  const t = useTranslations('HealthActivity')
  const currentStart = current.workout.start
  const currentValue = metric.value(current)
  const values = points.map(metric.value)
  const measured = values.filter((value) => value !== null)
  const low = Math.min(...measured)
  const high = Math.max(...measured)
  const ticks = low === high ? [low] : [low, (low + high) / 2, high]
  const y = (value: number) => {
    const fraction = low === high ? 0.5 : (value - low) / (high - low)
    return top + (metric.invert ? fraction : 1 - fraction) * (bottom - top)
  }
  let connected = false
  const path = points
    .map(({ workout }, index) => {
      const value = values[index]
      if (value == null) {
        connected = false
        return ''
      }
      const command = `${connected ? 'L' : 'M'}${x(workout.start)},${y(value)}`
      connected = true
      return command
    })
    .join(' ')
  const closest = (target: number) =>
    points.reduce(
      (nearest, { workout }) =>
        Math.abs(x(workout.start) - target) < Math.abs(x(nearest) - target)
          ? workout.start
          : nearest,
      currentStart,
    )

  return (
    <div className="min-w-0">
      <h4 className="font-medium text-sm">{metric.label}</h4>
      {measured.length > 0 ? (
        <HealthChartPlot
          label={metric.label}
          width={width}
          height={plotHeight}
          inspect={(target) => inspect(closest(target))}
          clear={() => inspect(undefined)}
          commit={(target) => choose(closest(target))}
          tooltip={
            tooltipTitle
              ? {
                  x: x(currentStart),
                  content: (
                    <>
                      <p className="font-semibold">{tooltipTitle}</p>
                      <p className="mt-1 font-medium tabular-nums">
                        {currentValue === null
                          ? t('missing')
                          : `${metric.format(currentValue)} ${metric.unit}`}
                      </p>
                    </>
                  ),
                }
              : null
          }
        >
          {ticks.map((value) => (
            <g key={value}>
              <text
                x={left - 6}
                y={y(value) + 4}
                textAnchor="end"
                className="fill-current text-[11px] text-muted-foreground"
              >
                {metric.format(value)}
              </text>
              <line
                x1={left}
                x2={width - 16}
                y1={y(value)}
                y2={y(value)}
                stroke="currentColor"
                opacity="0.14"
              />
            </g>
          ))}
          <line
            x1={x(currentStart)}
            x2={x(currentStart)}
            y1={top}
            y2={bottom}
            stroke="currentColor"
            opacity="0.45"
            strokeDasharray="3 3"
          />
          {!metric.pointsOnly && (
            <path
              d={path}
              fill="none"
              stroke={metric.color}
              strokeWidth="2"
              strokeLinejoin="round"
            />
          )}
          {points.map(({ workout }, index) => {
            const value = values[index]
            if (value == null) return null
            return (
              <circle
                key={workout.start}
                cx={x(workout.start)}
                cy={y(value)}
                r={workout.start === currentStart ? 5 : points.length > 40 ? 2 : 3}
                fill={metric.color}
              />
            )
          })}
        </HealthChartPlot>
      ) : (
        <p className="py-3 text-muted-foreground text-sm">{t('noData')}</p>
      )}
    </div>
  )
}

export function HealthWorkoutTrends({
  rows,
  start,
  today,
  selectedStart,
  onSelect,
  recordLink,
  sportName,
  formatDuration,
}: {
  rows: readonly Workout[]
  start: string
  today: string
  selectedStart: number
  onSelect: (time: number) => void
  recordLink: string
  sportName: (sport: string) => string
  formatDuration: (seconds: number | null) => string
}) {
  const t = useTranslations('HealthActivity')
  const format = useFormatter()
  const headingId = useId()
  const { container, chartWidth } = useHealthChartWidth()
  const [mode, setMode] = useState<'individual' | 'volume'>('individual')
  const [speed, setSpeed] = useState(false)
  const [perKm, setPerKm] = useState(false)
  const [heart, setHeart] = useState(false)
  const [volumeMetric, setVolumeMetric] = useState<'duration' | 'distance' | 'count'>('duration')
  const [inspection, setInspection] = useState<{ start: number; label: string }>()
  const points = rows.toReversed().map((workout) => ({ workout, ...workoutMetrics(workout) }))
  const current = points.find(({ workout }) => workout.start === selectedStart) ?? points.at(-1)
  if (!current) return null
  const inspected = points.find(({ workout }) => workout.start === inspection?.start)

  const number = (value: number) => format.number(value, { maximumFractionDigits: 1 })
  const withUnit = (value: number | null, unit: string) =>
    value === null ? t('missing') : `${number(value)} ${unit}`
  const when = (epoch: number) =>
    format.dateTime(new Date(epoch * 1000), {
      dateStyle: 'short',
      timeStyle: 'short',
      timeZone: healthTimeZone,
    })
  const day = (epoch: number) =>
    format.dateTime(new Date(epoch * 1000), {
      month: 'short',
      day: 'numeric',
      timeZone: healthTimeZone,
    })
  const kinds = new Set(rows.map(workoutType))
  const onlyRunning = kinds.size === 1 && isRunningWorkout(workoutType(current.workout))
  const showPace = onlyRunning && !speed
  const showPerKm = onlyRunning && perKm
  const rate: Metric = showPace
    ? {
        label: t('averagePace'),
        unit: t('paceUnit'),
        value: (point) => point.pace,
        format: workoutPaceLabel,
        color: 'var(--health-total)',
        invert: true,
      }
    : {
        label: t('averageSpeed'),
        unit: 'km/h',
        value: (point) => point.speed,
        format: number,
        color: 'var(--health-total)',
        pointsOnly: kinds.size > 1,
      }
  const metrics: Metric[] = [
    { ...rate, label: `${rate.label} (${rate.unit})` },
    {
      label: `${t('workoutDistance')} (km)`,
      unit: 'km',
      value: (point) => point.distance,
      format: number,
      color: 'var(--health-intake)',
    },
    {
      label: showPerKm ? t('energyPerKm') : `${t('active')} (kcal)`,
      unit: showPerKm ? 'kcal/km' : 'kcal',
      value: showPerKm ? (point) => point.energyPerKm : (point) => point.workout.activeKcal,
      format: number,
      color: 'var(--health-active)',
    },
  ]
  if (heart)
    metrics.push({
      label: `${t('averageBpm')} (bpm)`,
      unit: 'bpm',
      value: (point) => point.workout.avgBpm,
      format: number,
      color: 'var(--health-heart)',
    })
  const first = points[0]?.workout.start ?? current.workout.start
  const last = points.at(-1)?.workout.start ?? current.workout.start
  const right = chartWidth - 17
  const x = (time: number) =>
    first === last ? (left + right) / 2 : left + ((time - first) / (last - first)) * (right - left)
  const dates = [...new Set([day(first), day(last)])]
  const selected = current.workout
  const selectedType = workoutType(selected)
  const selectedRate =
    isRunningWorkout(selectedType) && !speed
      ? {
          label: t('averagePace'),
          value: current.pace === null ? t('missing') : `${workoutPaceLabel(current.pace)} /km`,
        }
      : { label: t('averageSpeed'), value: withUnit(current.speed, 'km/h') }
  const summary = [
    { label: t('workoutDistance'), value: withUnit(current.distance, 'km') },
    { label: t('workoutDuration'), value: formatDuration(selected.durationSeconds) },
    selectedRate,
    { label: t('active'), value: withUnit(selected.activeKcal, 'kcal') },
    { label: t('averageBpm'), value: withUnit(selected.avgBpm, 'bpm') },
  ]
  if (showPerKm)
    summary.push({ label: t('energyPerKm'), value: withUnit(current.energyPerKm, 'kcal/km') })
  const choose = (time: number) => {
    setInspection(undefined)
    onSelect(time)
  }
  const label = {
    duration: t('workoutDuration'),
    distance: t('workoutDistance'),
    count: t('volumeCount'),
  }[volumeMetric]
  const weekly = shiftDay(start, 6) < today

  return (
    <section
      ref={container}
      className="mt-4 min-w-0 rounded-xl border bg-card px-3 py-3 sm:px-4"
      aria-labelledby={headingId}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={headingId} className="font-semibold">
          {t('workoutTrends')}
        </h3>
        <div className="flex flex-wrap gap-1">
          <Button
            className="h-9 border-transparent bg-transparent px-3 text-foreground hover:bg-muted aria-pressed:bg-muted"
            aria-pressed={mode === 'individual'}
            onClick={() => setMode('individual')}
          >
            {t('individualWorkouts')}
          </Button>
          <Button
            className="h-9 border-transparent bg-transparent px-3 text-foreground hover:bg-muted aria-pressed:bg-muted"
            aria-pressed={mode === 'volume'}
            onClick={() => {
              setInspection(undefined)
              setMode('volume')
            }}
          >
            {t('trainingVolume')}
          </Button>
        </div>
      </div>
      {mode === 'individual' ? (
        <>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2 text-sm">
            {onlyRunning && (
              <>
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={speed}
                    onChange={({ currentTarget }) => setSpeed(currentTarget.checked)}
                  />
                  {t('showSpeed')}
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={perKm}
                    onChange={({ currentTarget }) => setPerKm(currentTarget.checked)}
                  />
                  {t('energyPerKm')}
                </label>
              </>
            )}
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={heart}
                onChange={({ currentTarget }) => setHeart(currentTarget.checked)}
              />
              {t('averageBpm')}
            </label>
          </div>
          <div className="mt-4 space-y-3">
            {metrics.map((metric) => (
              <WorkoutPlot
                key={metric.color}
                metric={metric}
                points={points}
                width={chartWidth}
                x={x}
                current={inspected ?? current}
                tooltipTitle={
                  inspected && inspection?.label === metric.label
                    ? `${sportName(workoutType(inspected.workout))} · ${when(inspected.workout.start)}`
                    : undefined
                }
                inspect={(start) =>
                  setInspection(start === undefined ? undefined : { start, label: metric.label })
                }
                choose={onSelect}
              />
            ))}
          </div>
          <div
            className="flex justify-between text-muted-foreground text-xs"
            style={{
              paddingLeft: left,
              paddingRight: 17,
              justifyContent: dates.length === 1 ? 'center' : undefined,
            }}
          >
            {dates.map((label) => (
              <span key={label}>{label}</span>
            ))}
          </div>
          <div className="mt-3 rounded-lg border bg-muted/30 p-3">
            <label className="flex flex-wrap items-center gap-2 text-sm">
              {t('selectWorkout')}
              <select
                className={`${fieldClass} min-w-0`}
                value={selectedStart}
                onChange={({ currentTarget }) => choose(Number(currentTarget.value))}
              >
                {rows.map((workout) => (
                  <option key={workout.start} value={workout.start}>
                    {sportName(workoutType(workout))} · {when(workout.start)}
                  </option>
                ))}
              </select>
            </label>
            <a
              href={recordLink}
              className="mt-2 inline-block text-primary text-sm underline underline-offset-4"
            >
              {t('viewWorkout')}
            </a>
            <p className="mt-2 font-medium text-sm">
              {sportName(selectedType)} · {when(selected.start)}
            </p>
            <dl
              className="mt-2 grid grid-cols-2 gap-2 text-xs sm:grid-cols-3 lg:grid-cols-6"
              aria-label={t('selectedWorkout')}
            >
              {summary.map(({ label, value }) => (
                <div key={label}>
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="mt-0.5 tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </>
      ) : (
        <>
          <label className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            {t(weekly ? 'weeklyVolume' : 'dailyVolume')}
            <select
              className={fieldClass}
              value={volumeMetric}
              onChange={({ currentTarget }) => {
                setVolumeMetric(
                  currentTarget.value === 'count'
                    ? 'count'
                    : currentTarget.value === 'distance'
                      ? 'distance'
                      : 'duration',
                )
              }}
            >
              <option value="duration">{t('workoutDuration')}</option>
              <option value="distance">{t('workoutDistance')}</option>
              <option value="count">{t('volumeCount')}</option>
            </select>
          </label>
          <HealthChart
            key={volumeMetric}
            label={label}
            days={workoutVolume(rows, start, today, weekly).map((period) => ({
              date: period.date,
              values: [period[volumeMetric]],
            }))}
            series={[{ label, color: 'var(--health-total)' }]}
            unit={
              volumeMetric === 'duration' ? t('hourUnit') : volumeMetric === 'distance' ? 'km' : ''
            }
            axis={volumeMetric === 'duration' ? 'hours' : 'zero'}
          />
        </>
      )}
    </section>
  )
}
