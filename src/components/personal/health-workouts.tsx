'use client'

import {
  Activity,
  Bike,
  ChevronDown,
  Dumbbell,
  Footprints,
  Mountain,
  PersonStanding,
  Waves,
} from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useId, useState } from 'react'
import {
  type HealthSummary,
  healthDay,
  type KnownWorkoutType,
  shiftDay,
  workoutType,
} from '@/health/activity-contracts'
import { isRunningWorkout, workoutMetrics, workoutPaceLabel } from '@/health/workout-trends'
import { cn } from '@/lib/utils'
import { Button } from '../ui/button'
import { RangeField, useHealthFormat } from './health-activity-fields'
import { HealthWorkoutTrends } from './health-workout-trends'
import { fieldClass, panelClass } from './tracker-toolbar'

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
