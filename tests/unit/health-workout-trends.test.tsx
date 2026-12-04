import { fireEvent, render, screen, within } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { expect, it, vi } from 'vitest'
import messages from '../../messages/en-us.json'
import { Workouts } from '../../src/components/personal/health-activity'
import type { Workout } from '../../src/health/activity-contracts'
import { workoutMetrics, workoutVolume } from '../../src/health/workout-trends'

function session(localTime: string, overrides: Partial<Workout> = {}): Workout {
  return {
    start: Date.parse(`${localTime}+08:00`) / 1000,
    end: null,
    offsetSeconds: null,
    sport: 'running',
    sportCode: 1,
    durationSeconds: 2520,
    distanceM: 6000,
    activeKcal: 480,
    totalKcal: 550,
    steps: null,
    avgBpm: 160,
    maxBpm: 180,
    ...overrides,
  }
}

it('keeps same-day workouts separate and links selection and the 5–7 km filter', () => {
  const early = session('2026-12-03T08:00:00')
  const late = session('2026-12-03T17:00:00', { durationSeconds: 2160, avgBpm: null })
  const long = session('2026-12-04T08:00:00', { distanceM: 12000 })
  const bike = session('2026-12-04T17:00:00', { sport: 'biking', sportCode: 6 })
  const { container } = render(
    <NextIntlClientProvider locale="en-us" messages={messages} timeZone="Asia/Shanghai">
      <Workouts summary={{ today: '2026-12-04', workouts: [late, bike, early, long] }} />
    </NextIntlClientProvider>,
  )
  fireEvent.change(screen.getByLabelText(messages.HealthActivity.sportType), {
    target: { value: 'running' },
  })
  const pace = screen.getByRole('img', { name: 'Average pace (min/km)' })
  expect(pace.querySelectorAll('circle')).toHaveLength(3)
  fireEvent.click(screen.getByRole('checkbox', { name: /Around 6 km/ }))
  const dots = [...pace.querySelectorAll('circle')]
  expect(dots).toHaveLength(2)
  expect(dots[0]?.getAttribute('cx')).not.toBe(dots[1]?.getAttribute('cx'))
  expect(dots[0]?.getAttribute('cy')).not.toBe(dots[1]?.getAttribute('cy'))

  const pacePlot = pace.parentElement
  if (!pacePlot) throw new Error('Missing pace plot')
  vi.spyOn(pacePlot, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 730, 82))
  fireEvent.pointerMove(pace, { clientX: 62, pointerType: 'mouse' })
  const tooltip = screen.getByTestId('health-chart-tooltip')
  expect(tooltip).toHaveTextContent('7′00″ min/km')
  expect(tooltip).toHaveTextContent('8:00 AM')
  expect(screen.getByLabelText('Select workout')).toHaveValue(String(late.start))
  fireEvent.pointerOut(pace, { pointerType: 'mouse' })
  expect(screen.queryByTestId('health-chart-tooltip')).not.toBeInTheDocument()

  fireEvent.change(screen.getByLabelText('Select workout'), {
    target: { value: String(early.start) },
  })
  expect(within(screen.getByLabelText('Selected workout')).getByText('7′00″ /km')).toBeVisible()
  expect(screen.getByRole('link', { name: 'View workout record' }).getAttribute('href')).toBe(
    `#${container.querySelector('[data-selected="true"]')?.id}`,
  )
  fireEvent.click(screen.getByRole('checkbox', { name: 'Show speed' }))
  expect(screen.getByRole('img', { name: 'Average speed (km/h)' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('checkbox', { name: 'Active calories per km' }))
  expect(screen.getByRole('img', { name: 'Active calories per km' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('checkbox', { name: messages.HealthActivity.averageBpm }))
  expect(
    screen.getByRole('img', { name: 'Average heart rate (bpm)' }).querySelectorAll('circle'),
  ).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: 'Training volume' }))
  expect(screen.getByLabelText('Weekly training volume')).toBeVisible()
})

it('keeps zero energy and distinguishes missing measurements from periods without workouts', () => {
  const row = session('2026-12-04T08:00:00', {
    distanceM: 6000,
    durationSeconds: null,
    activeKcal: 0,
  })
  expect(workoutMetrics(row)).toEqual({ distance: 6, pace: null, speed: null, energyPerKm: 0 })
  expect(workoutVolume([row], '2026-12-03', '2026-12-04', false)).toEqual([
    { date: '2026-12-03', count: 0, duration: 0, distance: 0 },
    { date: '2026-12-04', count: 1, duration: null, distance: 6 },
  ])
  expect(workoutVolume([row], '2026-12-03', '2026-12-04', true)).toEqual([
    { date: '2026-11-30', count: 1, duration: null, distance: 6 },
  ])
})
