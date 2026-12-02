'use client'

import { useFormatter, useTranslations } from 'next-intl'
import { useEffect, useId, useRef, useState } from 'react'
import { healthTimeZone } from '@/health/contracts'
import { fieldClass } from './tracker-toolbar'

export type ChartDay = { date: string; values: readonly (number | null)[]; note?: string }
export type ChartSeries = { label: string; color: string; dashed?: boolean }
const minY = 18
const startX = 50

export function HealthChart({
  label,
  days,
  series,
  unit,
  axis,
  formatValue,
  hideReading = false,
  selection,
}: {
  label: string
  days: readonly ChartDay[]
  series: readonly ChartSeries[]
  unit: string
  axis?: 'zero' | 'hours'
  formatValue?: (value: number) => string
  hideReading?: boolean
  selection?: { date: string; onChange: (date: string) => void }
}) {
  const t = useTranslations('HealthActivity')
  const format = useFormatter()
  const id = useId()
  const container = useRef<HTMLElement>(null)
  const [chartWidth, setChartWidth] = useState(730)
  useEffect(() => {
    const element = container.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      if (entry?.contentRect.width) setChartWidth(Math.max(230, entry.contentRect.width))
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const [chosen, select] = useState<string>()
  const recorded = days.filter((day) => day.values.some((value) => value !== null))
  const available = selection ? days : recorded
  const current =
    available.find((day) => day.date === (selection?.date ?? chosen)) ?? available.at(-1)
  const values = days.flatMap((day) => day.values.filter((value) => value !== null))
  const low = Math.floor(Math.min(0, ...values))
  const observedHigh = Math.ceil(Math.max(low < 0 ? 0 : 1, ...values))
  const hourStep = Math.max(1, Math.ceil(observedHigh / 4))
  const hours = Array.from(
    { length: Math.ceil(observedHigh / hourStep) + 1 },
    (_, i) => i * hourStep,
  )
  const high = axis === 'hours' ? (hours.at(-1) ?? 1) : observedHigh
  const baseline = axis ? low : Math.floor(Math.min(...values, high)) - 1
  const chartHeight = chartWidth < 480 ? 176 : 224
  const maxY = chartHeight - 31
  const endX = chartWidth - 17
  const y = (value: number) =>
    maxY - ((value - baseline) / Math.max(1, high - baseline)) * (maxY - minY)
  const width = (endX - startX) / days.length
  const x = (index: number) => startX + (index + 0.5) * width
  const selectedIndex = days.findIndex((day) => day.date === current?.date)
  const ticks =
    axis === 'hours'
      ? hours
      : [baseline, axis === 'zero' && baseline < 0 ? 0 : (baseline + high) / 2, high]
  const number = (value: number) => format.number(value, { maximumFractionDigits: 1 })
  const reading = (value: number) =>
    formatValue?.(value) ?? [number(value), unit].filter(Boolean).join(' ')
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
    <figure ref={container} className="mt-4 min-w-0">
      {recorded.length ? (
        <svg
          viewBox={`0 0 ${chartWidth} ${chartHeight}`}
          className="w-full cursor-crosshair"
          role="img"
          aria-label={label}
          onPointerUp={(event) => {
            const svg = event.currentTarget
            const transform = svg.getScreenCTM()
            if (!transform) return
            const point = svg.createSVGPoint()
            point.x = event.clientX
            point.y = event.clientY
            const local = point.matrixTransform(transform.inverse())
            if (local.x < startX || local.x > endX || local.y < minY || local.y > maxY) return
            const day = days[Math.min(days.length - 1, Math.floor((local.x - startX) / width))]
            if (day && (selection || day.values.some((value) => value !== null)))
              (selection?.onChange ?? select)(day.date)
          }}
        >
          <title>{label}</title>
          {ticks
            .filter((value, index, all) => all.indexOf(value) === index)
            .map((value) => (
              <g key={value}>
                <text
                  fill="currentColor"
                  x={startX - 6}
                  y={y(value) + 4}
                  textAnchor="end"
                  className="text-[12px] text-muted-foreground"
                >
                  {number(value)}
                  {axis === 'hours' ? ` ${unit}` : ''}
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
          {selectedIndex >= 0 && (
            <line
              x1={x(selectedIndex)}
              x2={x(selectedIndex)}
              y1={minY}
              y2={maxY}
              stroke="currentColor"
              opacity="0.35"
              strokeDasharray="4 4"
            />
          )}
          {series.map((item, index) => (
            <path
              key={item.label}
              d={line(index)}
              fill="none"
              stroke={item.color}
              strokeWidth="2.5"
              strokeDasharray={item.dashed ? '7 5' : undefined}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ))}
          {days.map((day, index) => (
            <g key={day.date}>
              {day.values.map((value, j) => {
                const item = series[j]
                if (value === null || !item) return null
                const description =
                  `${shortDate(day.date)} · ${item.label} ${reading(value)}` +
                  (day.note ? ` · ${day.note}` : '')
                return (
                  <circle
                    key={item.label}
                    cx={x(index)}
                    cy={y(value)}
                    r={day.date === current?.date ? 5 : days.length > 30 ? 2 : 2.8}
                    fill={item.color}
                  >
                    <title>{description}</title>
                  </circle>
                )
              })}
              {(index === 0 ||
                index === days.length - 1 ||
                (days.length > 6 && index === Math.floor(days.length / 2))) && (
                <text
                  fill="currentColor"
                  x={x(index)}
                  y={chartHeight - 8}
                  textAnchor={index === 0 ? 'start' : index === days.length - 1 ? 'end' : 'middle'}
                  className="text-[12px]"
                >
                  {shortDate(day.date)}
                </text>
              )}
            </g>
          ))}
        </svg>
      ) : (
        <p className="mb-4 text-sm text-muted-foreground">{t('noData')}</p>
      )}
      <figcaption className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        {current && (
          <label className="flex items-center gap-2" htmlFor={id}>
            <span className="text-muted-foreground">{t('chartDate')}</span>
            <select
              id={id}
              className={fieldClass}
              value={current?.date ?? ''}
              onChange={(event) => (selection?.onChange ?? select)(event.target.value)}
            >
              {available.map((day) => (
                <option value={day.date} key={day.date}>
                  {day.date}
                </option>
              ))}
            </select>
          </label>
        )}
        {current &&
          series.map((item, index) => {
            const value = current?.values[index]
            return (
              <span key={item.label} className="inline-flex items-center gap-1.5 tabular-nums">
                <svg viewBox="0 0 16 8" className="h-2 w-4" aria-hidden="true">
                  <path
                    d="M1 4h14"
                    stroke={item.color}
                    strokeWidth="2"
                    strokeDasharray={item.dashed ? '4 3' : undefined}
                    strokeLinecap="round"
                  />
                </svg>
                {item.label}
                {!hideReading && <strong>{value == null ? t('missing') : reading(value)}</strong>}
              </span>
            )
          })}
        {current?.note && !hideReading ? (
          <span className="basis-full text-muted-foreground">{current.note}</span>
        ) : null}
      </figcaption>
    </figure>
  )
}
