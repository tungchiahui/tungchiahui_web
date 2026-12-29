'use client'
import { useTranslations } from 'next-intl'
import { useEffect, useId, useState } from 'react'
import { z } from 'zod'
import { type HealthSummary, type HeartPoint, heartPointSchema } from '@/health/activity-contracts'
import { cn } from '@/lib/utils'
import { Button } from '../ui/button'
import { daySpan, RangeField, stepsColor, useHealthFormat } from './health-activity-fields'
import { HealthChart, HealthChartPlot, useHealthChartWidth } from './health-charts'
import { SleepTimeline, SleepTrend } from './health-sleep'
import { fieldClass, panelClass } from './tracker-toolbar'
import { endpoint, getHealth } from './use-health-activity'

const heartColor = 'var(--health-heart)'
const sleepColor = 'var(--health-sleep)'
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
