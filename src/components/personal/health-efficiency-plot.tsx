import { useFormatter, useTranslations } from 'next-intl'
import type { ReactNode } from 'react'
import { shiftDay } from '@/health/activity-contracts'
import type { EfficiencyPoint, EfficiencyWeek } from '@/health/loss-efficiency'
import { HealthChartPlot, useHealthChartWidth } from './health-charts'

type Line = { color: string; dashed?: boolean; value: (p: EfficiencyPoint) => number | null }
const rateLine: Line = {
  color: 'text-violet-600 dark:text-violet-300',
  value: (p) => (p.interval ? p.correspondence : null),
}
const massLines: Line[] = [
  { color: 'text-teal-600 dark:text-teal-300', value: (p) => p.fat },
  { color: 'text-blue-600 dark:text-blue-300', dashed: true, value: (p) => p.theoretical },
  { color: 'text-muted-foreground', dashed: true, value: (p) => p.weight },
]

export function EfficiencyPlot({
  points,
  rate,
  weight,
  index,
  week,
  inspect,
  select,
  tooltip,
}: {
  points: EfficiencyPoint[]
  rate: boolean
  weight: boolean
  index: number
  week: EfficiencyWeek | undefined
  inspect: (value: string | undefined) => void
  select: (value: string) => void
  tooltip: ReactNode
}) {
  const t = useTranslations('Health.efficiency')
  const fmt = useFormatter()
  const { container, chartWidth: w } = useHealthChartWidth()
  const h = w < 500 ? 244 : 322
  const first = points[0],
    last = points.at(-1),
    focus = points[index]
  if (!first || !last || !focus) return null
  const lines = rate ? [rateLine] : massLines.slice(0, weight ? 3 : 2)
  const values = [0, rate ? 1 : 0]
  for (const p of points) {
    for (const line of lines) values.push(line.value(p) ?? 0)
    if (rate && p.interval?.count === 1) values.push(p.interval.correspondence ?? 0)
  }
  const max = Math.max(...values),
    min = Math.min(...values)
  const raw = (max - min) / 5 || 0.1
  const unit = 10 ** Math.floor(Math.log10(raw))
  const step = unit * ([1, 2, 2.5, 5, 10].find((k) => k * unit >= raw) ?? 10)
  const high = Math.ceil(max / step) * step,
    low = Math.floor(min / step) * step
  const top = 18,
    bottom = h - 32,
    left = rate ? 62 : 40,
    right = w - 21
  const y = (value: number) => bottom - ((value - low) / (high - low || 1)) * (bottom - top)
  const duration = Date.parse(last.date) - Date.parse(first.date)
  const x = (date: string) =>
    left + ((Date.parse(date) - Date.parse(first.date)) / (duration || 1)) * (right - left)
  const nearest = (px: number) =>
    points.reduce((a, b) => (Math.abs(x(a.date) - px) <= Math.abs(x(b.date) - px) ? a : b))
  const barWidth = Math.min(26, (((right - left) * 86400000) / (duration || 86400000)) * 0.55)
  const ticks = Array.from(
    { length: Math.round((high - low) / step) + 1 },
    (_, i) => low + i * step,
  )
  const days = Math.round(duration / 86400000)
  const labels = Math.min(days, Math.max(1, Math.floor((right - left) / 74)))
  const path = (line: Line) => {
    let result = '',
      open = false
    for (const p of points) {
      const value = line.value(p)
      if (value === null) {
        open = false
        continue
      }
      result += `${open && p.interval ? 'L' : 'M'}${x(p.date)} ${y(value)} `
      open = true
    }
    return result
  }
  return (
    <figure ref={container} className="min-w-0">
      <HealthChartPlot
        width={w}
        height={h}
        label={t(rate ? 'rateMode' : 'massMode')}
        inspect={(px) => inspect(nearest(px).date)}
        clear={() => inspect(undefined)}
        commit={(px) => select(nearest(px).date)}
        tooltip={tooltip && w > 540 ? { x: x(focus.date), content: tooltip } : null}
      >
        {week && (
          <rect
            x={Math.max(left, x(week.start))}
            y={top}
            height={bottom - top}
            width={Math.max(
              0,
              Math.min(right, x(shiftDay(week.until, 1))) - Math.max(left, x(week.start)),
            )}
            fill="currentColor"
            opacity={0.06}
          />
        )}
        {ticks
          .filter((v) => !rate || Math.abs(y(1) - y(v)) > 15)
          .map((v) => (
            <g key={v}>
              <line
                x1={left}
                x2={right}
                y1={y(v)}
                y2={y(v)}
                stroke="currentColor"
                opacity={Math.abs(v) < 1e-9 ? 0.45 : 0.13}
              />
              <text
                textAnchor="end"
                x={left - 6}
                y={y(v) + 4}
                fill="currentColor"
                className="text-[11px] text-muted-foreground"
              >
                {fmt.number(Math.abs(v) < 1e-9 ? 0 : v, {
                  style: rate ? 'percent' : 'decimal',
                  maximumFractionDigits: rate ? 1 : 3,
                  notation: Math.abs(v) > 999 ? 'compact' : 'standard',
                })}
              </text>
            </g>
          ))}
        {rate && (
          <g>
            <line
              x1={left}
              x2={right}
              y1={y(1)}
              y2={y(1)}
              stroke="currentColor"
              opacity=".6"
              strokeDasharray="5 5"
            />
            <text
              x={left - 6}
              y={y(1) + 4}
              textAnchor="end"
              fill="currentColor"
              className="text-[11px]"
            >
              {fmt.number(1, { style: 'percent' })}
            </text>
          </g>
        )}
        {Array.from({ length: labels + 1 }, (_, i) =>
          shiftDay(first.date, Math.round((i * days) / (labels || 1))),
        ).map((day) => (
          <text
            key={day}
            x={x(day)}
            y={h - 8}
            textAnchor={day === first.date ? 'start' : day === last.date ? 'end' : 'middle'}
            fill="currentColor"
            className="text-[11px] text-muted-foreground"
          >
            {fmt.dateTime(new Date(day), { month: 'numeric', day: 'numeric', timeZone: 'UTC' })}
          </text>
        ))}
        {rate &&
          points.map((p) => {
            const v = p.interval?.correspondence
            if (v == null || p.interval?.count !== 1) return null
            return (
              <rect
                key={p.date}
                x={x(p.date) - barWidth / 2}
                width={barWidth}
                y={Math.min(y(v), y(0))}
                height={Math.max(1, Math.abs(y(v) - y(0)))}
                rx={2}
                className="fill-sky-600 dark:fill-sky-300"
                opacity={p === focus ? 0.85 : 0.45}
              />
            )
          })}
        <line
          x1={x(focus.date)}
          x2={x(focus.date)}
          y1={top}
          y2={bottom}
          stroke="currentColor"
          strokeDasharray="3 4"
          opacity=".65"
        />
        {lines.map((line) => (
          <g key={line.color} className={line.color}>
            <path
              d={path(line)}
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray={line.dashed ? '6 5' : undefined}
            />
            {points.map((p) => {
              const value = line.value(p)
              if (value === null) return null
              return (
                <circle
                  key={p.date}
                  cx={x(p.date)}
                  cy={y(value)}
                  r={p === focus ? 5 : points.length > 60 ? 1.3 : 2.7}
                  stroke="currentColor"
                  strokeWidth={2}
                  className="fill-card"
                />
              )
            })}
          </g>
        ))}
      </HealthChartPlot>
    </figure>
  )
}
