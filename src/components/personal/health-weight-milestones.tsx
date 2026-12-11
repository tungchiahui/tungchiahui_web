import { ArrowRight } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'
import type { Measurement } from '@/health/contracts'
import { weightMilestoneStart, weightMilestones } from '@/health/weight-milestones'

const rowLayout =
  'grid-cols-2 gap-x-3 px-5 sm:px-7 md:grid-cols-[minmax(6rem,0.8fr)_minmax(0,2fr)_minmax(6rem,0.8fr)] md:gap-x-6'
const readingLayout = 'grid grid-cols-2 gap-x-8 md:max-w-lg'

export function HealthWeightMilestones({ records }: { records: readonly Measurement[] }) {
  const t = useTranslations('Health.weightMilestones')
  const health = useTranslations('Health')
  const format = useFormatter()
  const { steps, hasReadings, pending, totalKg, averageDays } = weightMilestones(records)
  const rows = pending ? [...steps, { from: pending, to: null, days: null }] : steps
  const longest = Math.max(1, ...steps.map(({ days }) => days))
  const calendarDate = (value: string) =>
    format.dateTime(new Date(value), {
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      timeZone: 'UTC',
    })
  const reading = (value: { day: string; weight: number }) => (
    <>
      <span className="block font-medium text-sm">
        {format.number(value.weight, { maximumFractionDigits: 3, roundingMode: 'trunc' })}{' '}
        <span className="font-normal text-muted-foreground text-xs">{health('units.kg')}</span>
      </span>
      <time className="block text-muted-foreground text-xs" dateTime={value.day}>
        {calendarDate(value.day)}
      </time>
    </>
  )

  return (
    <section
      aria-labelledby="health-weight-milestones"
      className="min-w-0 overflow-hidden rounded-2xl border bg-card"
    >
      <header className="grid gap-5 bg-primary/[0.045] px-5 py-5 sm:px-7 sm:py-6 md:grid-cols-[minmax(0,1fr)_auto] md:items-center md:gap-8">
        <div className="max-w-2xl space-y-1.5">
          <h2 id="health-weight-milestones" className="font-bold text-xl tracking-tight">
            {t('title')}
          </h2>
          <p className="text-pretty text-muted-foreground text-sm leading-6">
            {t('help', {
              date: format.dateTime(new Date(weightMilestoneStart), {
                dateStyle: 'medium',
                timeZone: 'UTC',
              }),
            })}
          </p>
        </div>
        {hasReadings && (
          <dl className="grid grid-cols-2 divide-x border-t pt-4 tabular-nums md:border-t-0 md:pt-0">
            <div className="min-w-0 pr-4 md:min-w-36 md:pr-6">
              <dt className="font-medium text-muted-foreground text-xs">{t('averageLabel')}</dt>
              <dd className="mt-1">
                {averageDays === null ? (
                  <span className="text-muted-foreground text-sm">{t('noAverage')}</span>
                ) : (
                  <>
                    <span className="font-semibold text-2xl tracking-tight">
                      {format.number(averageDays, {
                        minimumFractionDigits: 1,
                        maximumFractionDigits: 1,
                      })}
                    </span>{' '}
                    <span className="whitespace-nowrap text-muted-foreground text-xs">
                      {t('averageUnit')}
                    </span>
                  </>
                )}
              </dd>
            </div>
            <div className="min-w-0 pl-4 md:min-w-32 md:pl-6">
              <dt className="font-medium text-muted-foreground text-xs">{t('completedLabel')}</dt>
              <dd className="mt-1">
                <span className="font-semibold text-2xl tracking-tight">
                  {format.number(totalKg)}
                </span>{' '}
                <span className="whitespace-nowrap text-muted-foreground text-xs">
                  {t('completedUnit', { count: totalKg })}
                </span>
              </dd>
            </div>
          </dl>
        )}
      </header>
      {hasReadings ? (
        <>
          <div
            aria-hidden="true"
            className={`${rowLayout} hidden border-t py-3 font-medium text-muted-foreground text-xs md:grid`}
          >
            <span>{t('band')}</span>
            <div className={readingLayout}>
              <span>{t('startReading')}</span>
              <span>{t('endReading')}</span>
            </div>
            <span className="text-right">{t('elapsed')}</span>
          </div>
          <ol
            aria-label={t('band')}
            className="list-decimal divide-y border-t tabular-nums marker:text-transparent"
          >
            {rows.map(({ from, to, days }) => (
              <li key={from.band} className={`${rowLayout} grid gap-y-3 py-4 md:items-center`}>
                <div className={days === null ? 'text-muted-foreground' : undefined}>
                  <p className="whitespace-nowrap font-semibold text-lg tracking-tight">
                    {t('range', { from: from.band, to: to?.band ?? from.band - 1 })}
                  </p>
                </div>
                <dl
                  className={`${readingLayout} col-span-2 row-start-2 md:col-span-1 md:col-start-2 md:row-start-1`}
                >
                  <div className="relative min-w-0 space-y-0.5">
                    <dt className="text-muted-foreground text-xs md:sr-only">
                      {t('startReading')}
                    </dt>
                    <dd className="space-y-0.5">
                      {reading(from)}
                      <ArrowRight
                        className="absolute -right-6 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                        aria-hidden="true"
                      />
                    </dd>
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <dt className="text-muted-foreground text-xs md:sr-only">{t('endReading')}</dt>
                    <dd className="space-y-0.5">
                      {to ? reading(to) : <span className="text-muted-foreground text-sm">—</span>}
                    </dd>
                  </div>
                </dl>
                <div className="col-start-2 row-start-1 flex min-w-0 flex-col items-end justify-center gap-1.5 md:col-start-3">
                  {days === null ? (
                    <p className="flex items-center gap-1.5 text-sm font-medium text-primary">
                      <span
                        className="size-2 shrink-0 rounded-full border border-current"
                        aria-hidden="true"
                      />
                      {t('inProgress')}
                    </p>
                  ) : (
                    <>
                      <p className="whitespace-nowrap font-semibold text-base">
                        {t('days', { count: days })}
                      </p>
                      <div
                        className="h-1 w-16 rounded-full bg-primary/10 sm:w-20"
                        aria-hidden="true"
                      >
                        <div
                          className="h-full rounded-full bg-primary/70"
                          style={{ width: `${(days / longest) * 100}%` }}
                        />
                      </div>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </>
      ) : (
        <p className="border-t px-5 py-5 text-muted-foreground text-sm sm:px-7">{t('empty')}</p>
      )}
    </section>
  )
}
