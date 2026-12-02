'use client'

import { Activity, ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import type { ReactNode } from 'react'
import { timeSeriesCurve } from '@/health/chart'
import { type Measurement, measurementDay, type OwnerHealthSnapshot } from '@/health/contracts'
import {
  type DisplayMetricKey,
  displayMetricDefinitions,
  displayMetricValue,
} from '@/health/display-metrics'
import { healthPlanPhases, nextPlanTarget } from '@/health/plan'
import { metricSeries } from '@/health/trends'
import { HealthMetricAssessment } from './health-assessment'
import { panelClass } from './tracker-toolbar'

const primaryMetrics = ['weight', 'bodyFat', 'musclePercentage'] as const
const additionalMetrics = [
  'proteinPercentage',
  'bmi',
  'bodyWater',
  'visceralFat',
  'basalMetabolism',
  'bodyScore',
  'metabolicAge',
] as const
const relatedMetrics = {
  bodyFat: ['fatMass', 'leanMass'],
  musclePercentage: ['muscleMass', 'skeletalMuscleMass'],
} as const

export function HealthOverview({
  snapshot,
  children,
}: {
  snapshot: OwnerHealthSnapshot
  children?: ReactNode
}) {
  const t = useTranslations('Health')
  const locale = useLocale()
  const today = measurementDay(new Date().toISOString())
  const checkpoint = nextPlanTarget(snapshot.plan, today)
  const phase = healthPlanPhases(snapshot.plan).find(
    (item) => item.from <= today && (!item.to || today <= item.to),
  )
  const phaseStart = phase
    ? metricSeries(snapshot.measurements, 'weight', 'daily', phase.from, today)[0]
    : undefined
  const from = measurementDay(new Date(Date.now() - 29 * 86400000).toISOString())
  const format = (value: number | null | undefined) =>
    value === null || value === undefined
      ? '—'
      : new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value)
  const weightDays = metricSeries(
    snapshot.measurements,
    'weight',
    'daily',
    measurementDay(new Date(Date.now() - 6 * 86400000).toISOString()),
    today,
  )
  const average = weightDays.length
    ? weightDays.reduce((sum, point) => sum + point.value, 0) / weightDays.length
    : null
  const latestWeight = snapshot.measurements.find(
    (row) => !row.excluded && row.weight !== null,
  )?.weight
  const renderMetric = (metric: DisplayMetricKey) => {
    const latest: Measurement | undefined = snapshot.measurements.find(
      (row) => displayMetricValue(row, metric) !== null,
    )
    const hasTrend = metric !== 'bodyScore' && metric !== 'metabolicAge'
    const points = hasTrend
      ? metricSeries(snapshot.measurements, metric, 'smooth', from, today)
      : []
    const related =
      metric === 'bodyFat' || metric === 'musclePercentage' ? relatedMetrics[metric] : []
    const first = points[0],
      last = points.at(-1)
    const change =
      points.length > 1 && first && last
        ? (last.observedValue ?? last.value) - (first.observedValue ?? first.value)
        : null
    const min = Math.min(...points.map((point) => point.value))
    const max = Math.max(...points.map((point) => point.value))
    const start = Date.parse(first?.time ?? today)
    const duration = Math.max(Date.parse(last?.time ?? today) - start, 86400000)
    const unit =
      displayMetricDefinitions.find((definition) => definition.key === metric)?.unit ?? 'kg'
    const Icon =
      change === null || change === 0 ? Minus : change < 0 ? ArrowDownRight : ArrowUpRight
    return (
      <article
        key={metric}
        className={`min-w-0 rounded-2xl border bg-card p-3 sm:p-5 ${
          metric === 'weight' ? 'col-span-2 sm:col-span-1' : ''
        }`}
      >
        <h2 className="font-medium text-muted-foreground text-sm">{t(`metrics.${metric}`)}</h2>
        <p className="mt-3 break-words font-semibold text-2xl tabular-nums sm:text-3xl tracking-tight">
          {latest && (metric === 'musclePercentage' || metric === 'proteinPercentage')
            ? new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(
                displayMetricValue(latest, metric) ?? 0,
              )
            : format(displayMetricValue(latest, metric))}{' '}
          <span className="font-normal text-muted-foreground text-xs">{t(`units.${unit}`)}</span>
        </p>
        <p className="mt-1 min-h-4 text-muted-foreground text-xs">
          {latest ? measurementDay(latest.measuredAt) : t('noData')}
        </p>
        <HealthMetricAssessment metric={metric} row={latest} snapshot={snapshot} />
        {metric === 'weight' && (
          <div className="mt-2 text-xs">
            <dl>
              <div className="flex flex-wrap items-baseline gap-x-2">
                <dt className="text-muted-foreground">{t('average7')}</dt>
                <dd className="font-medium tabular-nums">
                  {format(average)} {t('units.kg')}
                </dd>
              </div>
            </dl>
            <p className="mt-1 text-muted-foreground">
              {t('effectiveDays', { count: weightDays.length })}
            </p>
          </div>
        )}
        {related.length > 0 && (
          <dl className="mt-2 space-y-1 text-xs">
            {related.map((key) => (
              <div className="flex flex-wrap items-baseline justify-between gap-x-1.5" key={key}>
                <dt className="text-muted-foreground">{t(`metrics.${key}`)}</dt>
                <dd className="whitespace-nowrap font-medium tabular-nums">
                  {format(displayMetricValue(latest, key))} {t('units.kg')}
                </dd>
              </div>
            ))}
          </dl>
        )}
        {hasTrend && (
          <>
            <svg
              viewBox="0 0 160 36"
              className="mt-3 h-7 w-full text-blue-600 dark:text-blue-400"
              aria-hidden="true"
            >
              {timeSeriesCurve(points).map((segment) => {
                const x = (time: number) => 3 + ((time - start) / duration) * 154
                const y = (value: number) => 30 - ((value - min) / Math.max(max - min, 0.1)) * 24
                return (
                  <path
                    key={segment.start.x}
                    d={`M${x(segment.start.x)},${y(segment.start.y)} C${x(segment.control1.x)},${y(segment.control1.y)} ${x(segment.control2.x)},${y(segment.control2.y)} ${x(segment.end.x)},${y(segment.end.y)}`}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeDasharray={segment.end.x - segment.start.x > 86400000 ? '3 3' : undefined}
                    strokeLinecap="round"
                  />
                )
              })}
              {points.length === 1 && <circle cx="3" cy="30" r="2.5" fill="currentColor" />}
            </svg>
            <p className="mt-3 flex flex-wrap items-center gap-x-1 text-xs">
              <Icon className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="tabular-nums">
                {change !== null && change > 0 ? '+' : ''}
                {format(change)}
              </span>
              <span className="text-muted-foreground">
                {t(
                  metric === 'musclePercentage' || metric === 'proteinPercentage'
                    ? 'recentChangePercentage'
                    : 'recentChange',
                )}
              </span>
            </p>
          </>
        )}
      </article>
    )
  }
  return (
    <section className="space-y-4" aria-label={t('overview')}>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {primaryMetrics.map(renderMetric)}
      </div>
      {children}
      <details className="rounded-2xl border bg-card px-4 py-3">
        <summary className="cursor-pointer font-medium text-sm">{t('moreMetrics')}</summary>
        <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {additionalMetrics.map(renderMetric)}
        </div>
      </details>
      <div className={`${panelClass} grid gap-5 sm:grid-cols-3`}>
        <div>
          <p className="text-muted-foreground text-xs">{t('checkpoint')}</p>
          <p className="mt-1 font-semibold text-xl">
            {format(checkpoint.weight)} <span className="text-sm">{t('units.kg')}</span>
          </p>
          <p className="mt-1 text-muted-foreground text-xs">{checkpoint.date}</p>
          {snapshot.plan.maintainAfterGoal && (
            <p className="mt-1 text-muted-foreground text-xs">
              {t('maintenanceGoal', {
                value: format(snapshot.plan.goalWeight),
                date: snapshot.plan.endDate,
              })}
            </p>
          )}
        </div>
        <div>
          <p className="text-muted-foreground text-xs">{t('remaining')}</p>
          <p className="mt-1 font-semibold text-xl tabular-nums">
            {format(average === null ? null : average - checkpoint.weight)}{' '}
            <span className="text-sm">{t('units.kg')}</span>
          </p>
        </div>
        <div>
          <p className="text-muted-foreground text-xs">{t('relativeStart')}</p>
          <p className="mt-1 font-semibold text-xl tabular-nums">
            {format(
              latestWeight === null || latestWeight === undefined || !phaseStart
                ? null
                : latestWeight - phaseStart.value,
            )}{' '}
            <span className="text-sm">{t('units.kg')}</span>
          </p>
          <p className="mt-1 text-muted-foreground text-xs">
            {phaseStart ? measurementDay(phaseStart.time) : (phase?.from ?? t('noData'))} ·{' '}
            {phaseStart ? `${format(phaseStart.value)} ${t('units.kg')}` : t('noData')}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-2 px-1 text-muted-foreground text-xs">
        <span className="flex items-center gap-1.5">
          <Activity className="size-3.5" aria-hidden="true" />
          {t('lastSync')} ·{' '}
          {snapshot.sync.lastSuccessAt
            ? new Date(snapshot.sync.lastSuccessAt).toLocaleString(locale, {
                timeZone: 'Asia/Shanghai',
                hour12: false,
              })
            : t('noData')}
        </span>
        <span>
          {t('sourceUpdated')} ·{' '}
          {snapshot.sync.sourceUpdatedAt
            ? new Date(snapshot.sync.sourceUpdatedAt).toLocaleString(locale, {
                timeZone: 'Asia/Shanghai',
                hour12: false,
              })
            : t('noData')}
        </span>
        {snapshot.sync.lastError && (
          <p role="status" className="text-amber-700 dark:text-amber-400">
            {t('syncFailed')}
          </p>
        )}
      </div>
    </section>
  )
}
