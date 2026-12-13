import { useFormatter, useTranslations } from 'next-intl'
import { useEffect, useMemo, useRef, useState } from 'react'
import { z } from 'zod'
import { type HealthSummary, shiftDay } from '@/health/activity-contracts'
import type { Measurement } from '@/health/contracts'
import {
  defaultEfficiencyStart,
  type EfficiencyInterval,
  type EfficiencyPoint,
  type EfficiencyWeek,
  lossEfficiency,
} from '@/health/loss-efficiency'
import { EfficiencyPlot } from './health-efficiency-plot'

const dateSchema = z.iso.date()
const violet = 'text-violet-700 dark:text-violet-300'
const green = 'text-teal-700 dark:text-teal-300'
const blue = 'text-blue-700 dark:text-blue-300'
const field = 'min-w-0 max-w-full rounded-lg border bg-background px-2 py-2 text-sm'
const option =
  'rounded-md border border-transparent px-3 py-2 text-sm aria-pressed:border-border aria-pressed:bg-card aria-pressed:font-semibold'
const orders = ['latest', 'highest', 'mostFat', 'largestGap'] as const

function useReadings() {
  const fmt = useFormatter()
  const t = useTranslations('Health.efficiency')
  const percent = (value: number | null) =>
    value === null ? '—' : fmt.number(value, { style: 'percent', maximumFractionDigits: 1 })
  const number = (value: number, digits = 2) => fmt.number(value, { maximumFractionDigits: digits })
  const date = (value: string) =>
    fmt.dateTime(new Date(value), { month: 'numeric', day: 'numeric', timeZone: 'UTC' })
  const span = (row: EfficiencyInterval) =>
    row.count === 1
      ? date(row.date)
      : t('combined', { start: date(row.date), end: date(shiftDay(row.end, -1)) })
  return { t, percent, number, date, span }
}

export function HealthEfficiency({
  summary,
  records,
}: {
  summary: HealthSummary
  records: readonly Measurement[]
}) {
  const { t, number, percent } = useReadings()
  const milestones = useTranslations('Health.weightMilestones')
  const efficiencyStart = defaultEfficiencyStart(summary)
  const [selected, setSelected] = useState<string>(efficiencyStart)
  const [range, setRange] = useState(0)
  const from = range
    ? shiftDay(summary.today, -range)
    : (dateSchema.safeParse(selected).data ?? efficiencyStart)
  const result = useMemo(() => lossEfficiency(summary, records, from), [summary, records, from])
  const { overall: a, fortnight, month } = result
  return (
    <section
      aria-label={t('title')}
      className="min-w-0 overflow-hidden rounded-2xl border bg-card tabular-nums"
    >
      <header className="space-y-3 bg-primary/[0.045] px-4 py-5 sm:px-7">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-xl tracking-tight">{t('title')}</h2>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex flex-wrap items-center gap-2 text-sm">
              {milestones('startDate')}
              <input
                type="date"
                className={field}
                value={range ? from : selected}
                onChange={(e) => {
                  setRange(0)
                  setSelected(e.target.value)
                }}
                onBlur={() => {
                  if (!range) setSelected(from)
                }}
              />
            </label>
            {(range !== 0 || from !== efficiencyStart) && (
              <button
                type="button"
                className={field}
                onClick={() => {
                  setSelected(efficiencyStart)
                  setRange(0)
                }}
              >
                {milestones('resetStartDate')}
              </button>
            )}
          </div>
        </div>
        {a.possible > 0 && (
          <p className="flex flex-wrap gap-x-4 text-muted-foreground text-sm">
            <span>{t('period', { start: from, end: result.until })}</span>
            <span>
              {t('coverage', { n: a.count, total: a.possible, ratio: percent(a.coverage) })}
            </span>
          </p>
        )}
        {a.count ? (
          <>
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <h3 className="font-medium">{t('correspondence')}</h3>
              <strong className={`text-3xl sm:text-4xl ${violet}`}>
                {percent(a.correspondence)}
              </strong>
              <span className="text-sm">
                {t('fat')} <b className={green}>{number(a.fat)} kg</b>
              </span>
              <span className="text-sm">
                {t('theoretical')} <b className={blue}>{number(a.theoretical)} kg</b>
              </span>
            </div>
            <p className="flex flex-wrap gap-x-5 text-muted-foreground text-sm">
              <span>
                {t('deficit')} {number(a.deficit, 0)} kcal
              </span>
              <span>
                {t('weight')} {number(a.weight)} kg
              </span>
              <span>
                {t('difference')} {number(a.fat - a.theoretical)} kg
              </span>
              {a.share !== null && (
                <span>
                  {t('share')} {percent(a.share)}
                </span>
              )}
            </p>
          </>
        ) : (
          <p className="text-muted-foreground text-sm">{t('empty')}</p>
        )}
      </header>
      <div className="flex flex-wrap items-center justify-end gap-1 px-4 pt-4 sm:px-7">
        {([0, 28, 56] as const).map((days) => (
          <button
            key={days}
            type="button"
            className={option}
            aria-pressed={range === days}
            onClick={() => setRange(days)}
          >
            {days ? t('recent', { n: days / 7 }) : t('selected')}
          </button>
        ))}
      </div>
      {a.count > 0 && (
        <Analysis key={from} points={result.points} weeks={result.weeks} bridges={result.bridges} />
      )}
      {fortnight && month && (
        <p className="px-4 pb-4 text-muted-foreground text-sm sm:px-7">
          {t('trend', {
            w14: number(fortnight.weight),
            w28: number(month.weight),
            f14: number(fortnight.fat),
            f28: number(month.fat),
          })}
        </p>
      )}
      <details className="border-t px-4 py-4 text-muted-foreground text-sm sm:px-7">
        <summary className="cursor-pointer">{t('notes')}</summary>
        {(['alignment', 'rules', 'formula', 'caution'] as const).map((key) => (
          <p className="mt-2" key={key}>
            {t(key)}
          </p>
        ))}
      </details>
    </section>
  )
}

function Analysis({
  points,
  weeks,
  bridges,
}: {
  points: EfficiencyPoint[]
  weeks: EfficiencyWeek[]
  bridges: EfficiencyInterval[]
}) {
  const { t, number, percent, span, date } = useReadings()
  const [rate, setRate] = useState(true)
  const [weight, setWeight] = useState(false)
  const [pinned, pin] = useState<string>()
  const [hover, inspect] = useState<string>()
  const [week, highlight] = useState<EfficiencyWeek>()
  const [peek, preview] = useState<EfficiencyWeek>()
  const chart = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!pinned) return
    const cancel = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        pin(undefined)
        inspect(undefined)
        highlight(undefined)
        preview(undefined)
      }
    }
    document.addEventListener('keydown', cancel)
    return () => document.removeEventListener('keydown', cancel)
  }, [pinned])
  const chosen = points.findIndex((p) => p.date === (pinned ?? hover))
  const index = chosen < 0 ? points.length - 1 : chosen
  const p = points[index]
  if (!p) return null
  const clear = () => {
    pin(undefined)
    inspect(undefined)
    highlight(undefined)
    preview(undefined)
  }
  const select = (value: string) => {
    highlight(undefined)
    pin(value)
  }
  const focusWeek = (row: EfficiencyWeek) => {
    const end = row.rows.at(-1)?.end
    if (!end) return
    clear()
    highlight(row)
    pin(end)
    chart.current?.focus({ preventScroll: true })
    chart.current?.scrollIntoView({ block: 'center' })
  }
  const interval = p.interval
  const single = interval
    ? interval.count === 1
      ? t('dailyAt', { date: span(interval) })
      : span(interval)
    : t('baseline')
  const rates = (
    <>
      <span>
        {t('cumulative')} <b className={violet}>{percent(p.correspondence)}</b>
      </span>
      <span>
        {single} <b>{percent(interval?.correspondence ?? null)}</b>
      </span>
    </>
  )
  const amounts = (
    <>
      <span>
        {t('deficit')} <b>{number(p.deficit, 0)} kcal</b>
      </span>
      <span>
        {t('fat')} <b className={green}>{number(p.fat)} kg</b>
      </span>
      <span>
        {t('theoretical')} <b className={blue}>{number(p.theoretical)} kg</b>
      </span>
      <span>
        {t('weight')} <b>{number(p.weight)} kg</b>
      </span>
      <span>
        {t('difference')} <b>{number(p.fat - p.theoretical)} kg</b>
      </span>
    </>
  )
  const heading = t('morning', { date: date(p.date), n: p.count })
  const selectedWeek = week ?? peek
  return (
    <>
      <div className="space-y-3 px-4 pb-5 sm:px-7">
        <div className="flex w-fit flex-wrap rounded-lg bg-muted/50 p-1">
          {(['rateMode', 'massMode'] as const).map((key) => (
            <button
              type="button"
              key={key}
              className={option}
              aria-pressed={rate === (key === 'rateMode')}
              onClick={() => setRate(key === 'rateMode')}
            >
              {t(key)}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-muted-foreground text-xs">
          {rate ? (
            <>
              <span className={violet}>━ {t('cumulative')}</span>
              <span className="text-sky-700 dark:text-sky-300">▮ {t('daily')}</span>
              <span>┄ {t('reference')}</span>
            </>
          ) : (
            <>
              <span className={green}>━ {t('fat')}</span>
              <span className={blue}>┄ {t('theoretical')}</span>
              <label className="flex gap-2">
                <input
                  type="checkbox"
                  checked={weight}
                  onChange={(e) => setWeight(e.target.checked)}
                />
                {t('weight')}
              </label>
            </>
          )}
        </div>
        <EfficiencyPlot
          points={points}
          rate={rate}
          weight={weight}
          index={index}
          week={selectedWeek}
          inspect={inspect}
          select={(value) => (pinned === value ? clear() : select(value))}
          tooltip={
            chosen < 0 ? null : (
              <>
                <strong>{heading}</strong>
                <div className="my-2 grid grid-cols-2 gap-2 border-y py-2 [&_b]:block [&_b]:text-base">
                  {rates}
                </div>
                <div className="space-y-1 [&_b]:shrink-0 [&_span]:flex [&_span]:justify-between [&_span]:gap-1">
                  {amounts}
                </div>
              </>
            )
          }
        />
        <input
          ref={chart}
          type="range"
          min={0}
          max={points.length - 1}
          value={index}
          aria-label={t('cursor')}
          aria-valuetext={t('cursorValue', {
            date: p.date,
            cumulative: percent(p.correspondence),
            daily: percent(interval?.correspondence ?? null),
          })}
          onChange={(e) => {
            const point = points[e.target.valueAsNumber]
            if (point) select(point.date)
          }}
          className="w-full accent-violet-500"
        />
        <div className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground text-xs">
          {week
            ? t('highlight', { start: week.start, end: week.until })
            : pinned
              ? t('pinned', { date: p.date })
              : t('hint')}
          {pinned && (
            <button type="button" className="font-semibold text-primary" onClick={clear}>
              {t('clear')}
            </button>
          )}
        </div>
        <div className="space-y-2 rounded-xl bg-muted/50 p-3 text-sm">
          <div className="flex flex-wrap gap-x-5 gap-y-1 [&_b]:text-base">
            <strong>{heading}</strong>
            {rates}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground text-xs">
            {amounts}
          </div>
        </div>
        <p className="text-muted-foreground text-xs">{t('warning')}</p>
      </div>
      <Weekly
        weeks={weeks}
        bridges={bridges}
        locate={focusWeek}
        preview={preview}
        active={week?.start ?? (chosen >= 0 ? interval?.date : undefined)}
      />
    </>
  )
}

function Weekly({
  weeks,
  bridges,
  locate,
  preview,
  active,
}: {
  weeks: EfficiencyWeek[]
  bridges: EfficiencyInterval[]
  locate: (week: EfficiencyWeek) => void
  preview: (week?: EfficiencyWeek) => void
  active: string | undefined
}) {
  const { t, number, percent, date, span } = useReadings()
  const [order, sort] = useState<(typeof orders)[number]>('latest')
  const rows =
    order === 'latest'
      ? weeks.toReversed()
      : weeks
          .filter((w) => w.count === 7)
          .sort((a, b) => {
            switch (order) {
              case 'highest':
                return (b.correspondence ?? -Infinity) - (a.correspondence ?? -Infinity)
              case 'mostFat':
                return b.fat - a.fat
              case 'largestGap':
                return b.theoretical - b.fat - (a.theoretical - a.fat)
              default:
                return order satisfies never
            }
          })
  const values = rows.flatMap((w) => [w.theoretical, w.fat])
  const min = Math.min(0, ...values),
    max = Math.max(0, ...values)
  const position = (v: number) => 2 + ((v - min) / (max - min || 1)) * 96
  const grid =
    'grid grid-cols-[1.25fr_1fr_1fr_1fr_12px] items-center gap-1 py-3 text-right text-xs sm:grid-cols-[1fr_1fr_1.45fr_1.15fr_1fr_1fr_1fr_14px] sm:text-sm lg:grid-cols-[1fr_1.8fr_1.35fr_1.1fr_0.9fr_1.4fr_0.9fr_0.9fr_14px]'
  return (
    <div className="border-t px-4 py-5 sm:px-7">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold text-lg">{t('table')}</h3>
        <select
          className={field}
          aria-label={t('sort')}
          value={order}
          onChange={(e) => sort(z.enum(orders).parse(e.target.value))}
        >
          {orders.map((key) => (
            <option value={key} key={key}>
              {t(key)}
            </option>
          ))}
        </select>
      </div>
      <p className="mt-2 text-muted-foreground text-xs">{t('guide')}</p>
      {bridges.map((row) => (
        <p className="mt-2 text-sm" key={row.date}>
          {t('bridge', { date: span(row), rate: percent(row.correspondence) })}
        </p>
      ))}
      {rows.length === 0 ? (
        <p className="mt-3 text-sm">{t('emptyWeeks')}</p>
      ) : (
        <div className={`${grid} text-muted-foreground`}>
          <span className="text-left">{t('week')}</span>
          <span className={violet}>
            <span className="lg:hidden">{t('shortRate')}</span>
            <span className="hidden lg:inline">{t('correspondence')}</span>
          </span>
          <span className="hidden break-keep sm:inline">{t('deficit')} kcal</span>
          <span className="hidden break-keep sm:inline">{t('average')} kcal</span>
          <span>{t('refKg')}</span>
          <span className="hidden lg:inline">{t('compare')}</span>
          <span>{t('fatKg')}</span>
          <span className="hidden sm:inline">{t('weightKg')}</span>
        </div>
      )}
      {rows.map((row) => (
        <details
          key={row.monday}
          className="group border-t open:bg-muted/30 hover:bg-muted/30 data-[active=true]:bg-muted/40"
          data-active={!!active && active >= row.start && active <= row.until}
          onPointerEnter={() => preview(row)}
          onPointerLeave={() => preview()}
        >
          <summary className={`${grid} cursor-pointer list-none`}>
            <span className="text-left">
              {date(row.start)}
              <small className="block text-muted-foreground">
                {t('days', { n: row.count, total: row.possible })}
              </small>
              {row.current && <small className="block text-muted-foreground">{t('current')}</small>}
            </span>
            <strong className={violet}>{percent(row.correspondence)}</strong>
            <span className="order-last col-span-full flex justify-between gap-x-2 pt-1 sm:contents">
              <span className="max-sm:text-left">
                <span className="text-muted-foreground max-[400px]:block sm:hidden">
                  {t('deficit')}{' '}
                </span>
                {number(row.deficit, 0)}
                <span className="sm:hidden"> kcal</span>
              </span>
              <span>
                <span className="text-muted-foreground max-[400px]:block sm:hidden">
                  {t('average')}{' '}
                </span>
                {number(row.deficit / row.count, 0)}
                <span className="sm:hidden"> kcal</span>
              </span>
            </span>
            <span className={blue}>{number(row.theoretical)}</span>
            <svg viewBox="0 0 100 12" aria-hidden="true" className="hidden w-full lg:block">
              <rect
                x={Math.min(position(row.fat), position(0))}
                width={Math.abs(position(row.fat) - position(0))}
                height="5"
                y="3.5"
                rx="1"
                className="fill-teal-600 dark:fill-teal-300"
              />
              <path
                d={`M${position(row.theoretical)} 0v12`}
                className="stroke-blue-600 dark:stroke-blue-300"
                strokeWidth="1.5"
              />
            </svg>
            <span className={green}>{number(row.fat)}</span>
            <span className="hidden sm:inline">{number(row.weight)}</span>
            <span aria-hidden="true" className="group-open:rotate-180">
              ⌄
            </span>
          </summary>
          <div className="space-y-3 pb-3 text-xs">
            <p>
              {row.start} – {row.until} · {t('weight')} {number(row.weight)} kg{' '}
              {row.share !== null && (
                <>
                  · {t('share')} {percent(row.share)}
                </>
              )}
            </p>
            <table className="w-full text-right [&_td]:py-2">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="text-left">{t('foodDay')}</th>
                  <th>{t('gapKcal')}</th>
                  <th>{t('fatKg')}</th>
                  <th className="hidden sm:table-cell">{t('weightKg')}</th>
                  <th>{t('shortRate')}</th>
                </tr>
              </thead>
              <tbody>
                {row.rows.map((d) => (
                  <tr key={d.date} className="border-t">
                    <td className="text-left">{span(d)}</td>
                    <td>{number(d.deficit, 0)}</td>
                    <td>{number(d.fat, 3)}</td>
                    <td className="hidden sm:table-cell">{number(d.weight)}</td>
                    <td className={violet}>{percent(d.correspondence)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button type="button" className={field} onClick={() => locate(row)}>
              {t('locate')}
            </button>
          </div>
        </details>
      ))}
    </div>
  )
}
