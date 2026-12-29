'use client'

import { useFormatter, useTranslations } from 'next-intl'
import { useId } from 'react'
import { shiftDay } from '@/health/activity-contracts'
import { healthTimeZone } from '@/health/contracts'
import { fieldClass } from './tracker-toolbar'

export function daySpan(today: string, range: number) {
  return Array.from({ length: range }, (_, index) => shiftDay(today, index - range + 1))
}

export function useHealthFormat() {
  const t = useTranslations('HealthActivity')
  const format = useFormatter()
  return {
    value: (value: number | null, unit = '') =>
      value === null
        ? t('missing')
        : [format.number(value, { maximumFractionDigits: 1 }), unit].filter(Boolean).join(' '),
    when: (date: Date, dateStyle: 'short' | 'medium' = 'medium') =>
      format.dateTime(date, { dateStyle, timeStyle: 'short', timeZone: healthTimeZone }),
    clock: (time: number) =>
      format.dateTime(new Date(time * 1000), { timeStyle: 'short', timeZone: healthTimeZone }),
    duration: (seconds: number | null) => {
      if (seconds === null) return t('missing')
      if (seconds < 60) return t('seconds', { value: Math.round(seconds) })
      const minutes = Math.floor(seconds / 60)
      return minutes >= 60
        ? t('hoursMinutes', { hours: Math.floor(minutes / 60), minutes: minutes % 60 })
        : t('minutes', { value: minutes })
    },
  }
}

export function RangeField({
  range,
  onRange,
  options,
}: {
  range: number
  onRange: (value: number) => void
  options: readonly number[]
}) {
  const t = useTranslations('HealthActivity')
  const id = useId()
  return (
    <label htmlFor={id} className="flex items-center gap-2 text-sm">
      <span className="shrink-0">{t('range')}</span>
      <select
        id={id}
        value={range}
        onChange={(event) => onRange(Number(event.target.value))}
        className={fieldClass}
      >
        {options.map((value) => (
          <option key={value} value={value}>
            {t('rangeDays', { days: value })}
          </option>
        ))}
      </select>
    </label>
  )
}

export const stepsColor = 'var(--health-steps)'
