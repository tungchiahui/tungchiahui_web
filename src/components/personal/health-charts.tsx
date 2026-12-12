'use client'

import { useFormatter, useTranslations } from 'next-intl'
import { type PointerEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { healthTimeZone } from '@/health/contracts'
import { cn } from '@/lib/utils'
import { fieldClass } from './tracker-toolbar'

export type ChartDay = {
  date: string
  values: readonly (number | null)[]
  note?: string
  partial?: boolean
}
type ChartSeries = { label: string; color: string; dashed?: boolean; width?: number }
const minY = 18
const startX = 50

export function useHealthChartWidth() {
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
  return { container, chartWidth }
}

export function HealthChartPlot({
  label,
  width,
  height,
  inspect,
  clear,
  commit,
  tooltip,
  children,
}: {
  label: string
  width: number
  height: number
  inspect: (x: number) => void
  clear: () => void
  commit?: (x: number) => void
  tooltip: { x: number; content: ReactNode } | null
  children: ReactNode
}) {
  const pointerX = (event: PointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect()
    return ((event.clientX - bounds.left) / bounds.width) * width
  }
  const tooltipWidth = Math.min(width - 16, 246)
  return (
    <div
      className="relative touch-pan-y select-none"
      onPointerMove={(event) => inspect(pointerX(event))}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        if (event.pointerType !== 'mouse') event.currentTarget.setPointerCapture(event.pointerId)
        inspect(pointerX(event))
      }}
      onPointerUp={(event) => {
        if (event.button === 0) commit?.(pointerX(event))
      }}
      onPointerCancel={clear}
      onPointerLeave={(event) => {
        if (event.pointerType === 'mouse') clear()
      }}
    >
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="block w-full cursor-crosshair"
        style={{ height }}
        role="img"
        aria-label={label}
      >
        <title>{label}</title>
        {children}
      </svg>
      {tooltip && (
        <div
          aria-hidden="true"
          data-testid="health-chart-tooltip"
          className="pointer-events-none absolute top-2 z-10 rounded-xl border bg-card px-3 py-2 text-xs shadow-lg"
          style={{
            width: tooltipWidth,
            left: Math.max(
              8,
              Math.min(
                width - tooltipWidth - 8,
                tooltip.x <= width / 2 ? tooltip.x + 12 : tooltip.x - tooltipWidth - 12,
              ),
            ),
          }}
        >
          {tooltip.content}
        </div>
      )}
    </div>
  )
}

export function HealthChart({
  label,
  days,
  series,
  unit,
  axis,
  formatValue,
  bars = false,
  hideReading = false,
  selection,
}: {
  label: string
  days: readonly ChartDay[]
  series: readonly ChartSeries[]
  unit: string
  axis?: 'zero' | 'hours'
  formatValue?: (value: number) => string
  bars?: boolean
  hideReading?: boolean
  selection?: { date: string; onChange: (date: string) => void; dates?: string[] }
}) {
  const t = useTranslations('HealthActivity')
  const format = useFormatter()
  const id = useId()
  const { container, chartWidth } = useHealthChartWidth()
  const [chosen, select] = useState<string>()
  const [inspectedDate, setInspectedDate] = useState<string>()
  const recorded = days.filter((day) => day.values.some((value) => value !== null))
  const selectedDates = selection?.dates
  const available = selectedDates
    ? days.filter(({ date }) => selectedDates.includes(date))
    : selection
      ? days
      : recorded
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
  const chartHeight = chartWidth < 480 && series.length <= 3 ? 176 : 224
  const maxY = chartHeight - 31
  const endX = chartWidth - 17
  const y = (value: number) =>
    maxY - ((value - baseline) / Math.max(1, high - baseline)) * (maxY - minY)
  const width = (endX - startX) / days.length
  const x = (index: number) => startX + (index + 0.5) * width
  const inspected = days.find((day) => day.date === inspectedDate)
  const inspectedIndex = days.findIndex((day) => day.date === (inspected ?? current)?.date)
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
  const dayAt = (pointerX: number) =>
    days[Math.max(0, Math.min(days.length - 1, Math.floor((pointerX - startX) / width)))]
  const selectDate = (date: string) => {
    setInspectedDate(undefined)
    const onChange = selection?.onChange ?? select
    onChange(date)
  }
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
        <HealthChartPlot
          label={label}
          width={chartWidth}
          height={chartHeight}
          inspect={(pointerX) => setInspectedDate(dayAt(pointerX)?.date)}
          clear={() => setInspectedDate(undefined)}
          commit={(pointerX) => {
            const day = dayAt(pointerX)
            if (day && available.includes(day)) (selection?.onChange ?? select)(day.date)
          }}
          tooltip={
            inspected
              ? {
                  x: x(inspectedIndex),
                  content: (
                    <>
                      <p className="font-semibold">{inspected.date}</p>
                      <dl className="mt-1.5 space-y-1">
                        {series.map((item, index) => {
                          const value = inspected.values[index]
                          return (
                            <div key={item.label} className="flex justify-between gap-2">
                              <dt className="inline-flex items-center gap-1.5">
                                <SeriesLine series={item} />
                                {item.label}
                              </dt>
                              <dd className="shrink-0 font-medium tabular-nums">
                                {value == null ? t('missing') : reading(value)}
                              </dd>
                            </div>
                          )
                        })}
                      </dl>
                      {inspected.note && (
                        <p className="mt-1.5 text-muted-foreground">{inspected.note}</p>
                      )}
                    </>
                  ),
                }
              : null
          }
        >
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
          {inspectedIndex >= 0 && (
            <line
              x1={x(inspectedIndex)}
              x2={x(inspectedIndex)}
              y1={minY}
              y2={maxY}
              stroke="currentColor"
              opacity="0.35"
              strokeDasharray="4 4"
            />
          )}
          {!bars &&
            series.map((item, index) => (
              <path
                key={item.label}
                d={line(index)}
                fill="none"
                stroke={item.color}
                strokeWidth={item.width ?? 2.5}
                strokeDasharray={item.dashed ? '7 5' : undefined}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ))}
          {days.map((day, index) => (
            <g key={day.date}>
              {day.partial && (
                <rect
                  x={x(index) - width / 2}
                  y={minY}
                  width={width}
                  height={maxY - minY}
                  fill="currentColor"
                  opacity={0.05}
                />
              )}
              {day.values.map((value, j) => {
                const item = series[j]
                if (value === null || !item) return null
                if (bars) {
                  const step = Math.min(26, (width * 0.8) / series.length)
                  return (
                    <rect
                      key={item.label}
                      x={x(index) + (j - series.length / 2 + 0.05) * step}
                      y={Math.min(y(value), y(0))}
                      height={Math.abs(y(value) - y(0))}
                      width={step * 0.9}
                      rx={2}
                      fill={item.color}
                    />
                  )
                }
                return (
                  <circle
                    key={item.label}
                    cx={x(index)}
                    cy={y(value)}
                    r={index === inspectedIndex ? 5 : days.length > 30 ? 2 : 2.8}
                    fill={item.color}
                  />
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
        </HealthChartPlot>
      ) : (
        <p className="mb-4 text-sm text-muted-foreground">{t('noData')}</p>
      )}
      <figcaption className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        {current && (
          <label className="flex basis-full items-center gap-2 sm:basis-auto" htmlFor={id}>
            <span className="shrink-0 text-muted-foreground">{t('chartDate')}</span>
            <select
              id={id}
              className={cn(fieldClass, 'min-h-11 w-auto')}
              value={current?.date ?? ''}
              onChange={(event) => selectDate(event.target.value)}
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
                <SeriesLine series={item} />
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

function SeriesLine({ series }: { series: ChartSeries }) {
  return (
    <svg viewBox="0 0 16 8" className="h-2 w-4 shrink-0" aria-hidden="true">
      <path
        d="M2 4h12"
        stroke={series.color}
        strokeWidth={series.width ?? 2.5}
        strokeDasharray={series.dashed ? '4 3' : undefined}
        strokeLinecap="round"
      />
    </svg>
  )
}
