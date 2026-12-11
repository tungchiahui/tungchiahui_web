import { useFormatter, useTranslations } from 'next-intl'
import type { Measurement } from '@/health/contracts'
import { weightMilestoneStart, weightMilestones } from '@/health/weight-milestones'

const rowLayout =
  'grid-cols-2 gap-x-3 px-5 sm:px-7 md:grid-cols-[minmax(8rem,1fr)_minmax(0,1.8fr)_minmax(6rem,0.8fr)] md:gap-x-6'
const readingLayout = 'grid grid-cols-2 gap-x-4 md:max-w-lg'

export function HealthWeightMilestones({ records }: { records: readonly Measurement[] }) {
  const t = useTranslations('Health.weightMilestones')
  const health = useTranslations('Health')
  const format = useFormatter()
  const {
    period,
    achievements,
    nextTarget,
    netLossKg,
    completedKilograms,
    averageDaysPerKg,
    averageDaysPerBand,
  } = weightMilestones(records)
  const weight = (value: number) => format.number(value, { maximumFractionDigits: 3 })
  const pace = (value: number | null) =>
    value === null
      ? '—'
      : format.number(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const calendarDate = (value: string) =>
    format.dateTime(new Date(value), {
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      timeZone: 'UTC',
    })
  const kg = health('units.kg')
  const metrics = [
    {
      label: t('averageActual'),
      value: pace(averageDaysPerKg),
      unit: t('perKg'),
      primary: true,
    },
    {
      label: t('averageBand'),
      value: pace(averageDaysPerBand),
      unit: t('perBand'),
    },
    {
      label: t('netLoss'),
      value: netLossKg === null ? '—' : weight(netLossKg),
      unit: kg,
    },
    {
      label: t('completedLabel'),
      value: format.number(completedKilograms),
      unit: t('completedUnit', { count: completedKilograms }),
    },
  ]
  const rows = [
    ...achievements,
    ...(nextTarget
      ? [
          {
            firstKilogram: nextTarget.kilogram,
            lastKilogram: nextTarget.kilogram,
            firstTarget: nextTarget.weight,
            lastTarget: nextTarget.weight,
            reading: null,
            elapsedDays: null,
          },
        ]
      : []),
  ]

  return (
    <section
      aria-labelledby="health-weight-milestones"
      className="min-w-0 overflow-hidden rounded-2xl border bg-card"
    >
      <header className="space-y-4 bg-primary/[0.045] px-5 py-5 sm:px-7 sm:py-6">
        <div className="space-y-1.5">
          <h2 id="health-weight-milestones" className="font-bold text-xl tracking-tight">
            {t('title')}
          </h2>
          {period ? (
            <>
              <p className="flex flex-wrap gap-x-3 gap-y-0.5 font-medium text-sm tabular-nums">
                <span>
                  {t('period', {
                    from: calendarDate(period.start.day),
                    to: calendarDate(period.end.day),
                    days: period.elapsedDays,
                  })}
                </span>
                <span className="whitespace-nowrap">
                  {t('weightRange', {
                    from: weight(period.start.weight),
                    to: weight(period.end.weight),
                  })}{' '}
                  {kg}
                </span>
              </p>
              <p className="max-w-2xl text-muted-foreground text-xs leading-5">
                {t('summaryHelp')}
              </p>
            </>
          ) : (
            <p className="text-muted-foreground text-sm">
              {t('empty', { date: calendarDate(weightMilestoneStart) })}
            </p>
          )}
        </div>
        {period && (
          <dl className="grid grid-cols-2 gap-x-3 gap-y-4 border-t pt-4 tabular-nums md:grid-cols-4 md:gap-x-5">
            {metrics.map(({ label, value, unit, primary }) => (
              <div key={label} className="flex min-w-0 flex-col gap-1.5">
                <dt className="grow font-medium text-muted-foreground text-xs leading-4">
                  {label}
                </dt>
                <dd className="flex flex-wrap items-baseline gap-x-1.5">
                  <span
                    className={`font-semibold text-2xl tracking-tight ${primary ? 'text-primary' : ''}`}
                  >
                    {value}
                  </span>{' '}
                  <span className="whitespace-nowrap text-muted-foreground text-xs">{unit}</span>
                </dd>
              </div>
            ))}
          </dl>
        )}
      </header>
      {rows.length > 0 && (
        <>
          <p className="border-t px-5 py-3 text-muted-foreground text-xs leading-5 sm:px-7">
            {t('goalHelp')}
          </p>
          <div
            aria-hidden="true"
            className={`${rowLayout} hidden border-t py-3 font-medium text-muted-foreground text-xs md:grid`}
          >
            <span>{t('target')}</span>
            <div className={readingLayout}>
              <span>{t('achievedAt')}</span>
              <span>{t('actualReading')}</span>
            </div>
            <span className="text-right">{t('elapsed')}</span>
          </div>
          <ol
            aria-label={t('target')}
            className="list-decimal divide-y border-t tabular-nums marker:text-transparent"
          >
            {rows.map(
              ({ firstKilogram, lastKilogram, firstTarget, lastTarget, reading, elapsedDays }) => (
                <li
                  key={firstKilogram}
                  className={`${rowLayout} grid gap-y-3 py-4 md:items-center`}
                >
                  <div>
                    <p className="font-semibold text-lg tracking-tight">
                      {firstKilogram === lastKilogram
                        ? weight(firstTarget)
                        : t('weightRange', {
                            from: weight(firstTarget),
                            to: weight(lastTarget),
                          })}{' '}
                      <span className="font-normal text-muted-foreground text-xs">{kg}</span>
                    </p>
                    <p className="text-muted-foreground text-xs">
                      {firstKilogram === lastKilogram
                        ? t('oneGoal', { count: lastKilogram })
                        : t('multipleGoals', { from: firstKilogram, to: lastKilogram })}
                    </p>
                  </div>
                  <dl
                    className={`${readingLayout} col-span-2 row-start-2 md:col-span-1 md:col-start-2 md:row-start-1`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <dt className="text-muted-foreground text-xs md:sr-only">
                        {t('achievedAt')}
                      </dt>
                      <dd className="text-sm">
                        {reading ? (
                          <time dateTime={reading.day}>{calendarDate(reading.day)}</time>
                        ) : (
                          '—'
                        )}
                      </dd>
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <dt className="text-muted-foreground text-xs md:sr-only">
                        {t('actualReading')}
                      </dt>
                      <dd className="text-sm">
                        {reading ? (
                          <>
                            {weight(reading.weight)}{' '}
                            <span className="text-muted-foreground text-xs">{kg}</span>
                          </>
                        ) : (
                          '—'
                        )}
                      </dd>
                    </div>
                  </dl>
                  <div className="col-start-2 row-start-1 flex min-w-0 items-center justify-end md:col-start-3">
                    {elapsedDays === null ? (
                      <p className="flex items-center gap-1.5 font-medium text-primary text-sm">
                        <span
                          className="size-2 shrink-0 rounded-full border border-current"
                          aria-hidden="true"
                        />
                        {t('inProgress')}
                      </p>
                    ) : (
                      <p className="whitespace-nowrap font-semibold text-base">
                        {t('days', { count: elapsedDays })}
                      </p>
                    )}
                  </div>
                </li>
              ),
            )}
          </ol>
        </>
      )}
    </section>
  )
}
