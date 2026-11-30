'use client'

import { useFormatter, useTranslations } from 'next-intl'
import { useId, useState } from 'react'
import { healthTimeZone } from '@/health/contracts'
import { fieldClass } from './tracker-toolbar'

export type ChartDay = { date: string; values: readonly (number | null)[]; note?: string }
export type ChartSeries = { label: string; color: string }
const minY = 18
const maxY = 144
const startX = 78
const endX = 710

export function HealthChart({
  label,
  days,
  series,
  unit,
  mode,
}: {
  label: string
  days: readonly ChartDay[]
  series: readonly ChartSeries[]
  unit: string
  mode: 'bar' | 'line' | 'signed'
}) {
  const t = useTranslations('HealthActivity')
  const format = useFormatter()
  const id = useId()
  const [chosen, select] = useState<string>()
  const recorded = days.filter((day) => day.values.some((value) => value !== null))
  const current = recorded.find((day) => day.date === chosen) ?? recorded.at(-1)
  if (!current) return <p className="mt-4 text-sm text-muted-foreground">{t('noData')}</p>
  const values = days.flatMap((day) => {
    const numeric = day.values.filter((value) => value !== null)
    return mode === 'bar' && numeric.length ? [numeric.reduce((a, b) => a + b, 0)] : numeric
  })
  const high = Math.ceil(Math.max(1, ...values))
  const low =
    mode === 'signed'
      ? Math.min(0, ...values)
      : mode === 'line'
        ? Math.floor(Math.min(...values)) - 1
        : 0
  const y = (value: number) => maxY - ((value - low) / Math.max(1, high - low)) * (maxY - minY)
  const width = (endX - startX) / days.length
  const x = (index: number) => startX + (index + 0.5) * width
  const number = (value: number) => format.number(value, { maximumFractionDigits: 1 })
  const shortDate = (date: string) =>
    format.dateTime(new Date(`${date}T00:00:00+08:00`), {
      month: 'numeric',
      day: 'numeric',
      timeZone: healthTimeZone,
    })
  const line = (seriesIndex: number) => {
    let path = ''
    let open = false
    for (const [index, day] of days.entries()) {
      const value = day.values[seriesIndex]
      if (value == null) {
        open = false
        continue
      }
      path += `${open ? 'L' : 'M'}${x(index)},${y(value)} `
      open = true
    }
    return path
  }
  return (
    <figure className="mt-4 min-w-0">
      <svg viewBox="0 0 730 178" className="w-full" role="img" aria-label={label}>
        <title>{label}</title>
        {[low, (low + high) / 2, high, ...(mode === 'signed' && low < 0 ? [0] : [])]
          .filter((value, index, all) => all.indexOf(value) === index)
          .map((value) => (
            <g key={value}>
              <text
                fill="currentColor"
                x={startX - 6}
                y={y(value) + 4}
                textAnchor="end"
                className="text-[22px] sm:text-[13px]"
              >
                {number(value)}
              </text>
              <line
                stroke="currentColor"
                opacity={value === 0 ? 0.4 : 0.18}
                x1={startX}
                x2={endX}
                y1={y(value)}
                y2={y(value)}
              />
            </g>
          ))}
        {mode === 'line' &&
          series.map((item, index) => (
            <path
              key={item.label}
              d={line(index)}
              fill="none"
              stroke={item.color}
              strokeWidth="2.5"
            />
          ))}
        {days.map((day, index) => {
          let base = 0
          return (
            <g key={day.date}>
              {day.values.map((value, j) => {
                const item = series[j]
                if (value === null || !item) return null
                const previous = base
                if (mode === 'bar') base += value
                const upper = mode === 'bar' ? base : Math.max(0, value)
                const lower = mode === 'bar' ? previous : Math.min(0, value)
                const color =
                  mode === 'signed' && value < 0 ? 'var(--muted-foreground)' : item.color
                const description = `${shortDate(day.date)} · ${item.label} ${number(value)} ${unit}`
                return mode === 'line' ? (
                  <circle
                    key={item.label}
                    cx={x(index)}
                    cy={y(value)}
                    r={day.date === current.date ? 4.5 : 2.8}
                    fill={color}
                  >
                    <title>{description}</title>
                  </circle>
                ) : (
                  <rect
                    key={item.label}
                    x={x(index) - Math.min(width * 0.34, 21)}
                    y={y(upper)}
                    width={Math.min(width * 0.68, 42)}
                    height={Math.max(1, y(lower) - y(upper))}
                    rx="1.5"
                    fill={color}
                    opacity={day.date === current.date ? 1 : 0.78}
                  >
                    <title>{description}</title>
                  </rect>
                )
              })}
              {(index === 0 ||
                index === days.length - 1 ||
                (days.length > 6 && index === Math.floor(days.length / 2))) && (
                <text
                  fill="currentColor"
                  x={x(index)}
                  y="166"
                  textAnchor="middle"
                  className="text-[22px] sm:text-[14px]"
                >
                  {shortDate(day.date)}
                </text>
              )}
            </g>
          )
        })}
      </svg>
      <figcaption className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <label className="flex items-center gap-2" htmlFor={id}>
          <span className="text-muted-foreground">{t('chartDate')}</span>
          <select
            id={id}
            className={fieldClass}
            value={current.date}
            onChange={(event) => select(event.target.value)}
          >
            {recorded.map((day) => (
              <option value={day.date} key={day.date}>
                {day.date}
              </option>
            ))}
          </select>
        </label>
        {series.map((item, index) => {
          const value = current.values[index]
          return (
            <span key={item.label} className="tabular-nums">
              {item.label}{' '}
              <strong>{value == null ? t('missing') : `${number(value)} ${unit}`}</strong>
            </span>
          )
        })}
        {current.note ? (
          <span className="basis-full text-muted-foreground">{current.note}</span>
        ) : null}
      </figcaption>
    </figure>
  )
}
