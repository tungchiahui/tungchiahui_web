import { useFormatter, useTranslations } from 'next-intl'
import type { Measurement } from '@/health/contracts'
import { weightMilestoneStart, weightMilestones } from '@/health/weight-milestones'
import { panelClass } from './tracker-toolbar'

export function HealthWeightMilestones({ records }: { records: readonly Measurement[] }) {
  const t = useTranslations('Health.weightMilestones')
  const format = useFormatter()
  const { steps, hasReadings, pending, totalKg, averageDays } = weightMilestones(records)
  const day = (value: string) =>
    format.dateTime(new Date(value), { dateStyle: 'medium', timeZone: 'UTC' })
  const reading = (value: { day: string; weight: number }) =>
    t('reading', {
      date: format.dateTime(new Date(value.day), {
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        timeZone: 'UTC',
      }),
      weight: format.number(value.weight, { maximumFractionDigits: 3, roundingMode: 'trunc' }),
    })
  const range = (from: number, to: number) => t('range', { from, to })

  return (
    <section
      aria-labelledby="health-weight-milestones"
      className={`${panelClass} min-w-0 space-y-4`}
    >
      <div className="space-y-1">
        <h2 id="health-weight-milestones" className="font-bold text-xl">
          {t('title')}
        </h2>
        <p className="text-muted-foreground text-sm">
          {t('help', { date: day(weightMilestoneStart) })}
        </p>
      </div>
      {averageDays !== null ? (
        <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm tabular-nums">
          <strong className="font-semibold text-base">
            {t('average', {
              days: format.number(averageDays, {
                minimumFractionDigits: 1,
                maximumFractionDigits: 1,
              }),
            })}
          </strong>
          <span className="text-muted-foreground">{t('completed', { count: totalKg })}</span>
        </p>
      ) : (
        <p className="text-muted-foreground text-sm">{t(hasReadings ? 'noAverage' : 'empty')}</p>
      )}
      {(steps.length > 0 || pending) && (
        <table className="w-full text-left text-sm tabular-nums">
          <thead>
            <tr className="border-b text-muted-foreground">
              <th scope="col" className="pr-2 pb-2 font-medium">
                {t('band')}
              </th>
              <th scope="col" className="px-2 pb-2 font-medium">
                {t('firstReadings')}
              </th>
              <th scope="col" className="pb-2 pl-2 text-right font-medium">
                {t('elapsed')}
              </th>
            </tr>
          </thead>
          <tbody>
            {steps.map(({ from, to, days }) => (
              <tr key={from.band} className="border-b last:border-b-0">
                <th scope="row" className="whitespace-nowrap py-2.5 pr-2 font-medium">
                  {range(from.band, to.band)}
                </th>
                <td className="px-2 py-2.5">
                  <div className="flex flex-wrap gap-x-2 gap-y-0.5">
                    <span>{reading(from)}</span>
                    <span>
                      <span className="mr-1.5 text-muted-foreground">→</span>
                      {reading(to)}
                    </span>
                  </div>
                </td>
                <td className="whitespace-nowrap py-2.5 pl-2 text-right">
                  {t('days', { count: days })}
                </td>
              </tr>
            ))}
            {pending && (
              <tr className="text-muted-foreground">
                <th scope="row" className="whitespace-nowrap py-2.5 pr-2 font-medium">
                  {range(pending.band, pending.band - 1)}
                </th>
                <td className="px-2 py-2.5">{reading(pending)}</td>
                <td className="whitespace-nowrap py-2.5 pl-2 text-right">{t('inProgress')}</td>
              </tr>
            )}
          </tbody>
        </table>
      )}
    </section>
  )
}
