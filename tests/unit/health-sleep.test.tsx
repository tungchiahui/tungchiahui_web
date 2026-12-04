import { fireEvent, render, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { expect, it } from 'vitest'
import messages from '../../messages/en-us.json'
import { SleepTimeline, SleepTrend } from '../../src/components/personal/health-sleep'
import type { SleepDay } from '../../src/health/activity-contracts'

const first = '2026-12-02'
const second = '2026-12-03'
const third = '2026-12-04'
const sleep: SleepDay = {
  date: first,
  asleepMin: 420,
  deepMin: 60,
  lightMin: 260,
  remMin: 100,
  awakeMin: 0,
  avgBpm: null,
  minBpm: null,
  maxBpm: null,
  avgSpo2: null,
  minSpo2: null,
  maxSpo2: null,
  invalidBpm: false,
  invalidSpo2: false,
  sessions: [],
}

it('leaves gaps for missing stages, plots a measured zero, and preserves the selected date', () => {
  render(
    <NextIntlClientProvider locale="en-us" messages={messages} timeZone="Asia/Shanghai">
      <SleepTrend
        dates={[first, second, third]}
        sleeping={
          new Map([
            [first, sleep],
            [third, { ...sleep, date: third, awakeMin: null }],
          ])
        }
        date={third}
        onDate={() => {}}
        duration={(seconds) => String(seconds)}
      />
    </NextIntlClientProvider>,
  )
  fireEvent.change(screen.getByLabelText('Sleep chart'), { target: { value: 'stages' } })
  const chart = screen.getByRole('img', { name: 'Sleep stages' })
  expect(chart.querySelectorAll('circle')).toHaveLength(7)
  expect(chart.querySelector('path[stroke="var(--health-sleep)"]')?.getAttribute('d')).toMatch(
    /^M[^L]+M[^L]+$/,
  )
  expect(chart.querySelectorAll('circle[fill="var(--health-awake)"]')).toHaveLength(1)
  expect(screen.getByLabelText(messages.HealthActivity.chartDate)).toHaveValue(third)
  fireEvent.click(screen.getByRole('checkbox', { name: messages.HealthActivity.stages.deep }))
  expect(chart.querySelectorAll('circle')).toHaveLength(5)
})

it('keeps unclassified sleep and missing intervals out of the step line', () => {
  const start = 1_796_300_000
  render(
    <NextIntlClientProvider locale="en-us" messages={messages} timeZone="Asia/Shanghai">
      <SleepTimeline
        session={{
          start,
          end: start + 3_600,
          offsetSeconds: 28_800,
          asleepMin: 30,
          stages: [
            { start, end: start + 600, stage: 'deep' },
            { start: start + 600, end: start + 1_200, stage: 'unknown' },
            { start: start + 1_200, end: start + 1_800, stage: 'rem' },
            { start: start + 2_400, end: start + 3_000, stage: 'awake' },
          ],
        }}
      />
    </NextIntlClientProvider>,
  )
  const chart = screen.getByRole('img', { name: 'Sleep session stage timeline' })
  expect(chart.querySelectorAll('line > title')).toHaveLength(3)
  expect(chart.querySelectorAll('line[opacity="0.45"]')).toHaveLength(0)
})
