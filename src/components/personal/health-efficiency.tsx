import { useFormatter, useTranslations } from 'next-intl'
import { useMemo, useState } from 'react'
import type { HealthSummary } from '@/health/activity-contracts'
import type { Measurement } from '@/health/contracts'
import { type EfficiencyWeek, lossEfficiency } from '@/health/loss-efficiency'
import { HealthChart } from './health-charts'
import { fieldClass, panelClass } from './tracker-toolbar'

const overview = ['deficit', 'average', 'weight', 'fat', 'share', 'correspondence'] as const
const columns = ['intake', 'total', ...overview] as const
const pageSize = 8
type Stats = ReturnType<typeof lossEfficiency>['overall']

export function HealthEfficiency({
  summary,
  records,
}: {
  summary: HealthSummary
  records: readonly Measurement[]
}) {
  const t = useTranslations('Health.efficiency')
  const format = useFormatter()
  const [include, setInclude] = useState(false)
  const [page, setPage] = useState(0)
  const [metric, setMetric] = useState<'share' | 'correspondence'>('share')
  const { overall, weeks, from, until } = useMemo(
    () => lossEfficiency(summary, records, include),
    [summary, records, include],
  )
  const end = weeks.length - Math.min(page, Math.floor((weeks.length - 1) / pageSize)) * pageSize
  const visible = weeks.slice(Math.max(0, end - pageSize), end)
  const percent = (value: number) =>
    format.number(value, { style: 'percent', maximumFractionDigits: 1 })
  const reading = (row: Stats, key: (typeof columns)[number]) => {
    const value = row[key]
    if (key === 'share' || key === 'correspondence')
      return value === null ? t(row.count < 3 ? 'insufficient' : 'unavailable') : percent(value)
    if (value === null) return '—'
    const mass = key === 'weight' || key === 'fat'
    return `${format.number(value, { maximumFractionDigits: mass ? 3 : 1 })} ${mass ? 'kg' : 'kcal'}`
  }
  const warning = (row: Stats) => {
    if (!row.count) return t('insufficient')
    return [
      row.count < 3 && t('insufficient'),
      row.weight !== null && row.weight <= 0 && t('gain'),
      row.fat !== null && row.fat <= 0 && t('fatGain'),
      row.deficit !== null && row.deficit <= 0 && t('surplus'),
      ((row.share ?? 0) > 1 || (row.correspondence ?? 0) > 1) && t('high'),
    ]
      .filter(Boolean)
      .join(' · ')
  }
  const coverage = (row: Stats) =>
    [
      t('days', { n: row.count, total: row.possible }),
      row.coverage !== null && percent(row.coverage),
      row.automatic > 0 && t(include ? 'auto' : 'excluded', { n: row.automatic }),
    ]
      .filter(Boolean)
      .join(' · ')
  const note = (week: EfficiencyWeek) =>
    [
      week.current ? t('current') : week.count < 7 ? t('partial') : '',
      coverage(week),
      warning(week),
    ]
      .filter(Boolean)
      .join(' · ')
  return (
    <section aria-label={t('title')} className={`${panelClass} min-w-0 space-y-5`}>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold text-xl">{t('title')}</h2>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={include}
            onChange={(event) => setInclude(event.target.checked)}
          />
          {t('include')}
        </label>
      </header>
      <div className="space-y-1 text-sm">
        <p className="font-medium">
          {overall.first && overall.last
            ? t('period', { start: overall.first, end: overall.last })
            : t('insufficient')}
        </p>
        <p className="text-muted-foreground">
          {overall.possible > 0 && <>{t('base', { start: from, end: until })} · </>} {t('coverage')}{' '}
          {coverage(overall)}
        </p>
      </div>
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        {overview.map((key) => (
          <div key={key} className="min-w-0 rounded-xl bg-muted/50 p-3 sm:p-4">
            <dt className="text-muted-foreground text-xs">{t(key)}</dt>
            <dd className="mt-2 break-words font-semibold text-base tabular-nums sm:text-xl">
              {reading(overall, key)}
            </dd>
          </div>
        ))}
      </dl>
      {overall.count > 0 && warning(overall) && (
        <p className="text-amber-700 text-sm dark:text-amber-400">{warning(overall)}</p>
      )}
      <details className="space-y-2 text-muted-foreground text-sm leading-6">
        <summary className="cursor-pointer font-medium text-foreground">{t('notes')}</summary>
        {(['alignment', 'rules', 'formula', 'caution'] as const).map((key) => (
          <p key={key}>{t(key)}</p>
        ))}
      </details>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4 text-sm">
        <span className="tabular-nums">
          {visible[0]?.monday} – {visible.at(-1)?.sunday}
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            className="rounded-lg border px-3 py-2 disabled:opacity-40"
            disabled={end <= pageSize}
            onClick={() => setPage(page + 1)}
          >
            {t('older')}
          </button>
          <button
            type="button"
            className="rounded-lg border px-3 py-2 disabled:opacity-40"
            disabled={page === 0}
            onClick={() => setPage(page - 1)}
          >
            {t('newer')}
          </button>
        </div>
      </div>
      <div className="grid gap-6 xl:grid-cols-2">
        <div className="min-w-0">
          <h3 className="flex min-h-10 items-center font-semibold">{t('bars')} (kg)</h3>
          <HealthChart
            bars
            axis="zero"
            label={t('bars')}
            unit="kg"
            formatValue={(value) => `${format.number(value, { maximumFractionDigits: 3 })} kg`}
            days={visible.map((week) => ({
              date: week.monday,
              note: note(week),
              partial: week.current || week.count < 7,
              values: [week.theoretical, week.fat],
            }))}
            series={[
              { label: t('theoretical'), color: '#5286cf' },
              { label: t('fat'), color: '#0d9488' },
            ]}
          />
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">{t('trend')} (%)</h3>
            <select
              className={`${fieldClass} min-w-0 max-w-full sm:w-auto`}
              aria-label={t('metric')}
              value={metric}
              onChange={(event) =>
                setMetric(event.target.value === 'share' ? 'share' : 'correspondence')
              }
            >
              <option value="share">{t('share')}</option>
              <option value="correspondence">{t('correspondence')}</option>
            </select>
          </div>
          <HealthChart
            label={t('trend')}
            axis="zero"
            unit="%"
            formatValue={(value) => percent(value / 100)}
            days={visible.map((week) => ({
              date: week.monday,
              note: note(week),
              partial: week.current || week.count < 7,
              values: [week[metric] === null ? null : week[metric] * 100],
            }))}
            series={[{ label: t(metric), color: metric === 'share' ? '#0d9488' : '#9265cf' }]}
          />
        </div>
      </div>
      <h3 className="font-semibold">{t('table')}</h3>
      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full text-right text-sm tabular-nums" aria-label={t('table')}>
          <thead className="bg-muted/50 text-muted-foreground">
            <tr>
              {(['week', 'coverage', ...columns, 'status'] as const).map((key) => (
                <th key={key} className="whitespace-nowrap p-3 font-medium">
                  {t(key)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.toReversed().map((week) => (
              <tr key={week.monday} className="border-t">
                <th
                  scope="row"
                  className="sticky left-0 whitespace-nowrap bg-card p-3 text-left font-medium"
                >
                  {week.monday}
                  <br />
                  {week.sunday}
                  {week.current && (
                    <span className="block text-primary text-xs">{t('current')}</span>
                  )}
                </th>
                <td className="min-w-36 p-3">{coverage(week)}</td>
                {columns.map((key) => (
                  <td key={key} className="whitespace-nowrap p-3">
                    {reading(week, key)}
                  </td>
                ))}
                <td className="min-w-40 p-3 text-left text-muted-foreground text-xs">
                  {warning(week) || '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
