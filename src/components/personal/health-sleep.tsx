import { useFormatter, useTranslations } from 'next-intl'
import { useId, useState } from 'react'
import type { SleepDay } from '@/health/activity-contracts'
import { healthTimeZone } from '@/health/contracts'
import { HealthChart, useHealthChartWidth } from './health-charts'
import { fieldClass } from './tracker-toolbar'

const stages = [
  { stage: 'awake', minutes: 'awakeMin', color: 'var(--health-awake)' },
  { stage: 'rem', minutes: 'remMin', color: 'var(--health-rem)' },
  { stage: 'light', minutes: 'lightMin', color: 'var(--health-light-sleep)' },
  { stage: 'deep', minutes: 'deepMin', color: 'var(--health-sleep)' },
] as const

export function SleepTrend({
  dates,
  sleeping,
  date,
  onDate,
  duration,
}: {
  dates: readonly string[]
  sleeping: ReadonlyMap<string, SleepDay>
  date: string
  onDate: (date: string) => void
  duration: (seconds: number) => string
}) {
  const t = useTranslations('HealthActivity')
  const modeId = useId()
  const [mode, setMode] = useState<'total' | 'stages'>('total')
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set())
  const visible = stages.filter(({ stage }) => !hidden.has(stage))
  const stageView = mode === 'stages'
  const label = stageView ? t('sleepStages') : t('sleep')
  return (
    <>
      <label htmlFor={modeId} className="mt-2 inline-flex items-center gap-2 text-sm">
        <span>{t('sleepView')}</span>
        <select
          id={modeId}
          value={mode}
          onChange={(event) => setMode(event.currentTarget.value === 'stages' ? 'stages' : 'total')}
          className={fieldClass}
        >
          <option value="total">{t('sleepTotal')}</option>
          <option value="stages">{t('sleepStages')}</option>
        </select>
      </label>
      {stageView && (
        <fieldset aria-label={t('sleepStages')} className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
          {stages.map(({ stage, color }) => (
            <label key={stage} className="inline-flex min-h-9 items-center gap-1.5 text-sm">
              <input
                type="checkbox"
                className="size-4"
                style={{ accentColor: color }}
                checked={!hidden.has(stage)}
                disabled={!hidden.has(stage) && visible.length === 1}
                onChange={(event) => {
                  const enabled = event.currentTarget.checked
                  setHidden((previous) => {
                    const next = new Set(previous)
                    if (enabled) next.delete(stage)
                    else next.add(stage)
                    return next
                  })
                }}
              />
              <span style={{ color }}>{t(`stages.${stage}`)}</span>
            </label>
          ))}
        </fieldset>
      )}
      <HealthChart
        key={mode}
        label={label}
        days={dates.map((day) => {
          const sleep = sleeping.get(day)
          return {
            date: day,
            values: (stageView
              ? visible.map(({ minutes }) => sleep?.[minutes])
              : [sleep?.asleepMin]
            ).map((minutes) => (minutes == null ? null : minutes / 60)),
          }
        })}
        series={
          stageView
            ? visible.map(({ stage, color }) => ({ label: t(`stages.${stage}`), color }))
            : [{ label, color: 'var(--health-sleep)' }]
        }
        unit={t('hourUnit')}
        axis="hours"
        formatValue={(hours) => duration(Math.round(hours * 3600))}
        selection={{ date, onChange: onDate }}
      />
    </>
  )
}

export function SleepTimeline({ session }: { session: SleepDay['sessions'][number] }) {
  const t = useTranslations('HealthActivity')
  const format = useFormatter()
  const { container, chartWidth } = useHealthChartWidth()
  const inSession = session.stages.flatMap((segment) => {
    const start = Math.max(segment.start, session.start)
    const end = Math.min(segment.end, session.end)
    return end > start ? [{ ...segment, start, end }] : []
  })
  const distinctSegments = new Map(
    inSession.map((segment) => [`${segment.start}-${segment.end}-${segment.stage}`, segment]),
  )
  const segments = [...distinctSegments.values()].sort((a, b) => a.start - b.start || a.end - b.end)

  if (!segments.some(({ stage }) => stage !== 'unknown'))
    return <p className="mt-2 text-muted-foreground">{t('noStages')}</p>

  const left = chartWidth < 420 ? 108 : 122
  const right = chartWidth - 24
  const height = 139
  const span = session.end - session.start
  const x = (epoch: number) => left + ((epoch - session.start) / span) * (right - left)
  const y = (index: number) => 16 + index * 30
  const clock = (epoch: number) =>
    format.dateTime(new Date(epoch * 1000), { timeStyle: 'short', timeZone: healthTimeZone })
  const ticks = chartWidth < 430 ? [0, 1] : [0, 0.5, 1]

  return (
    <figure ref={container} className="mt-2 min-w-0">
      <svg
        viewBox={`0 0 ${chartWidth} ${height}`}
        className="block w-full"
        style={{ height }}
        role="img"
        aria-label={t('sleepTimeline')}
      >
        {stages.map(({ stage }, index) => (
          <g key={stage}>
            <text x={left - 8} y={y(index) + 4} textAnchor="end" className="fill-current text-xs">
              {t(`stages.${stage}`)}
            </text>
            <line
              x1={left}
              x2={right}
              y1={y(index)}
              y2={y(index)}
              stroke="currentColor"
              opacity="0.15"
            />
          </g>
        ))}
        {segments.map((segment, index) => {
          const row = stages.findIndex(({ stage }) => stage === segment.stage)
          const stage = stages[row]
          if (!stage) return null
          const previous = segments[index - 1]
          const previousRow = stages.findIndex(({ stage }) => stage === previous?.stage)
          const start = x(segment.start)
          const end = x(segment.end)
          const level = y(row)
          return (
            <g key={`${segment.start}-${segment.end}-${segment.stage}`}>
              {previous?.end === segment.start && previousRow >= 0 && (
                <line
                  x1={start}
                  x2={start}
                  y1={y(previousRow)}
                  y2={level}
                  stroke="currentColor"
                  opacity="0.45"
                />
              )}
              <line
                x1={start}
                x2={end}
                y1={level}
                y2={level}
                stroke={stage.color}
                strokeWidth="5"
                strokeLinecap="round"
              >
                <title>
                  {t(`stages.${stage.stage}`)} · {clock(segment.start)} – {clock(segment.end)}
                </title>
              </line>
            </g>
          )
        })}
        {ticks.map((fraction) => {
          const time = session.start + span * fraction
          return (
            <text
              key={fraction}
              x={x(time)}
              y={height - 6}
              textAnchor={fraction === 0 ? 'start' : fraction === 1 ? 'end' : 'middle'}
              className="fill-current text-xs"
            >
              {clock(time)}
            </text>
          )
        })}
      </svg>
    </figure>
  )
}
