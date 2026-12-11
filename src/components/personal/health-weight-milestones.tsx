import { useFormatter, useTranslations } from 'next-intl'
import { useState } from 'react'
import { z } from 'zod'
import type { Measurement } from '@/health/contracts'
import { weightMilestoneStart, weightMilestones } from '@/health/weight-milestones'

const startDateSchema = z.iso.date()

export function HealthWeightMilestones({ records }: { records: readonly Measurement[] }) {
  const t = useTranslations('Health.weightMilestones')
  const health = useTranslations('Health')
  const format = useFormatter()
  const [dateInput, setDateInput] = useState<string>(weightMilestoneStart)
  const startDate = startDateSchema.safeParse(dateInput).data ?? weightMilestoneStart
  const { period, bands, netLossKg, netBandLoss, averageDaysPerKg, averageDaysPerBand } =
    weightMilestones(records, startDate)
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
      label: t('totalDays'),
      value: period ? format.number(period.elapsedDays) : '—',
      unit: t('dayUnit', { count: period?.elapsedDays ?? 0 }),
    },
    {
      label: t('bandLoss'),
      value: netBandLoss === null ? '—' : format.number(netBandLoss),
      unit: t('bandCountUnit', { count: Math.abs(netBandLoss ?? 0) }),
    },
  ]
  const bandLabel = (band: number) => t('bandLabel', { band: format.number(band) })
  const bandRange = (from: number, to: number) =>
    t('weightRange', { from: bandLabel(from), to: bandLabel(to) })

  return (
    <section
      aria-labelledby="health-weight-milestones"
      className="min-w-0 overflow-hidden rounded-2xl border bg-card"
    >
      <header className="space-y-4 bg-primary/[0.045] px-5 py-5 sm:px-7 sm:py-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="health-weight-milestones" className="font-bold text-xl tracking-tight">
            {t('title')}
          </h2>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <label className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sm">
              {t('startDate')}
              <input
                type="date"
                className="h-9 min-w-0 rounded-md border bg-background px-2 tabular-nums focus-visible:outline-2 focus-visible:outline-primary"
                value={dateInput}
                onChange={(event) => setDateInput(event.target.value)}
                onBlur={() => setDateInput(startDate)}
              />
            </label>
            {startDate !== weightMilestoneStart && (
              <button
                type="button"
                className="rounded-sm py-1 font-medium text-primary text-xs hover:underline focus-visible:outline-2 focus-visible:outline-primary"
                onClick={() => setDateInput(weightMilestoneStart)}
              >
                {t('resetStartDate')}
              </button>
            )}
          </div>
        </div>
        <div className="space-y-1.5">
          {period ? (
            <>
              <p className="flex flex-wrap gap-x-3 gap-y-0.5 font-medium text-sm tabular-nums">
                <span>
                  {t('period', {
                    from: calendarDate(period.start.day),
                    to: calendarDate(period.end.day),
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
              {t('empty', { date: calendarDate(startDate) })}
            </p>
          )}
        </div>
        {period && (
          <dl className="grid grid-cols-2 gap-x-3 gap-y-4 border-t pt-4 tabular-nums sm:grid-cols-3 md:gap-x-5 lg:grid-cols-5">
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
      {bands.length > 0 && (
        <>
          <p
            id="health-weight-band-help"
            className="border-t px-4 py-3 text-muted-foreground text-xs leading-5 sm:px-7"
          >
            {t('intervalHelp')}
          </p>
          <table
            aria-describedby="health-weight-band-help"
            className="w-full table-fixed border-t tabular-nums"
          >
            <thead className="border-b text-muted-foreground text-xs">
              <tr>
                <th scope="col" className="w-[32%] py-3 pl-3 text-start font-medium sm:pl-7">
                  {t('band')}
                </th>
                <th scope="col" className="w-[24%] py-3 text-start font-medium">
                  {t('firstSeen')}
                </th>
                <th scope="col" className="w-[26%] py-3 text-start font-medium">
                  {t('nextFirstSeen')}
                </th>
                <th scope="col" className="py-3 pr-3 text-end font-medium sm:pr-7">
                  {t('elapsed')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {bands.map(({ band, next }) => {
                const skipped = next ? band.kilograms - next.kilograms - 1 : 0
                return (
                  <tr key={band.kilograms}>
                    <th
                      scope="row"
                      className="py-3 pr-2 pl-3 text-start font-semibold text-xs sm:pl-7 sm:text-sm"
                    >
                      {next ? bandRange(band.kilograms, next.kilograms) : bandLabel(band.kilograms)}{' '}
                      <span className="font-normal text-muted-foreground text-xs">{kg}</span>
                      {next && skipped > 0 && (
                        <span className="mt-1 block pr-2 font-normal text-muted-foreground text-xs">
                          {t('missingReading', {
                            range:
                              skipped === 1
                                ? bandLabel(band.kilograms - 1)
                                : bandRange(band.kilograms - 1, next.kilograms + 1),
                          })}
                        </span>
                      )}
                    </th>
                    <td className="py-3 text-xs sm:text-sm">
                      <time dateTime={band.day}>{calendarDate(band.day)}</time>
                    </td>
                    <td className="py-3 text-xs sm:text-sm">
                      {next ? (
                        <time dateTime={next.day}>{calendarDate(next.day)}</time>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="py-3 pr-3 text-end font-semibold text-xs sm:pr-7 sm:text-sm">
                      {next ? (
                        <>
                          {t('days', { count: next.elapsedDays })}
                          {skipped > 0 && (
                            <span className="mt-1 block font-normal text-muted-foreground text-xs">
                              {t('combinedBands', { count: skipped + 1 })}
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="font-medium text-primary">{t('inProgress')}</span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </>
      )}
    </section>
  )
}
