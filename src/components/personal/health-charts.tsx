'use client'

import { useFormatter, useTranslations } from 'next-intl'
import { useEffect, useId, useRef, useState } from 'react'
import { healthTimeZone } from '@/health/contracts'
import { fieldClass } from './tracker-toolbar'

export type ChartDay = { date: string; values: readonly (number | null)[]; note?: string }
export type ChartSeries = { label: string; color: string }
const minY = 18
const startX = 50

export function HealthChart({
  label,
  days,
  series,
  unit,
  mode,
  selection,
}: {
  label: string
  days: readonly ChartDay[]
  series: readonly ChartSeries[]
  unit: string
  mode: 'bar' | 'line' | 'signed-line'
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
  const values = days.flatMap((day) => {
    const numeric = day.values.filter((value) => value !== null)
    return mode === 'bar' && numeric.length ? [numeric.reduce((a, b) => a + b, 0)] : numeric
  })
  const low =
    mode === 'signed-line'
      ? Math.min(0, ...values)
      : mode === 'line' && values.length
        ? Math.floor(Math.min(...values)) - 1
        : 0
  const high = Math.ceil(Math.max(mode === 'signed-line' && low < 0 ? 0 : 1, ...values))
  const chartHeight = chartWidth < 480 ? 176 : 224
  const maxY = chartHeight - 31
  const endX = chartWidth - 17
  const y = (value: number) => maxY - ((value - low) / Math.max(1, high - low)) * (maxY - minY)
  const width = (endX - startX) / days.length
  const x = (index: number) => startX + (index + 0.5) * width
  const selectedIndex = days.findIndex((day) => day.date === current?.date)
  const ticks = mode === 'signed-line' && low < 0 ? [low, 0, high] : [low, (low + high) / 2, high]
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
    <figure ref={container} className="mt-4 min-w-0">
      {recorded.length ? (
        <svg
          viewBox={`0 0 ${chartWidth} ${chartHeight}`}
          className={selection ? 'w-full cursor-crosshair' : 'w-full'}
          role="img"
          aria-label={label}
          onPointerUp={
            selection &&
            ((event) => {
              const svg = event.currentTarget
              const transform = svg.getScreenCTM()
              if (!transform) return
              const point = svg.createSVGPoint()
              point.x = event.clientX
              point.y = event.clientY
              const local = point.matrixTransform(transform.inverse())
              if (local.x < startX || local.x > endX || local.y < minY || local.y > maxY) return
              const day = days[Math.min(days.length - 1, Math.floor((local.x - startX) / width))]
              if (day) selection.onChange(day.date)
            })
          }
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
          {selection && (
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
          {mode !== 'bar' &&
            series.map((item, index) => (
              <path
                key={item.label}
                d={line(index)}
                fill="none"
                stroke={item.color}
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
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
                  const description =
                    `${shortDate(day.date)} · ${item.label} ${number(value)} ${unit}` +
                    (selection && day.note ? ` · ${day.note}` : '')
                  return mode !== 'bar' ? (
                    <circle
                      key={item.label}
                      cx={x(index)}
                      cy={y(value)}
                      r={day.date === current?.date ? 5 : days.length > 30 ? 2 : 2.8}
                      fill={item.color}
                    >
                      <title>{description}</title>
                    </circle>
                  ) : (
                    <rect
                      key={item.label}
                      x={x(index) - Math.min(width * 0.34, 21)}
                      y={y(base)}
                      width={Math.min(width * 0.68, 42)}
                      height={Math.max(1, y(previous) - y(base))}
                      rx="1.5"
                      fill={item.color}
                      opacity={day.date === current?.date ? 1 : 0.78}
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
                    y={chartHeight - 8}
                    textAnchor="middle"
                    className="text-[12px]"
                  >
                    {shortDate(day.date)}
                  </text>
                )}
              </g>
            )
          })}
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
                  <path d="M1 4h14" stroke={item.color} strokeWidth="2" strokeLinecap="round" />
                </svg>
                {item.label}
                {!selection && (
                  <strong>{value == null ? t('missing') : `${number(value)} ${unit}`}</strong>
                )}
              </span>
            )
          })}
        {current?.note && !selection ? (
          <span className="basis-full text-muted-foreground">{current.note}</span>
        ) : null}
      </figcaption>
    </figure>
  )
}
