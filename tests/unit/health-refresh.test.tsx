import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import messages from '../../messages/zh-cn.json'
import { useHealthActivity } from '../../src/components/personal/health-activity'
import { NutritionLog } from '../../src/components/personal/nutrition-log'
import type { HealthSummary } from '../../src/health/activity-contracts'

const summary = (today: string): HealthSummary => ({
  today,
  energy: [],
  steps: [],
  workouts: [],
  heartRate: [],
  sleep: [],
  sync: [],
  meals: [],
  presets: [],
})
const before = summary('2026-12-31')
const after = summary('2027-01-01')

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  vi.setSystemTime('2026-12-31T15:59:59Z')
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('refreshes at Beijing midnight, coalesces resume events and rejects pre-save responses', async () => {
  const stale = Promise.withResolvers<Response>()
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json(before))
    .mockResolvedValueOnce(Response.json(after))
    .mockReturnValueOnce(stale.promise)
  vi.stubGlobal('fetch', fetcher)
  const hook = renderHook(useHealthActivity)
  await act(async () => {})
  expect(hook.result.current.data).toEqual(before)
  fireEvent.focus(window)
  expect(fetcher).toHaveBeenCalledTimes(1)
  await act(async () => vi.advanceTimersByTimeAsync(1000))
  expect(hook.result.current.data).toEqual(after)
  await act(async () => vi.advanceTimersByTimeAsync(60_000))
  fireEvent.focus(window)
  fireEvent(document, new Event('visibilitychange'))
  expect(fetcher).toHaveBeenCalledTimes(3)
  const saved = { ...after, presets: [{ meal: 'lunch' as const, kcal: 500 }] }
  act(() => hook.result.current.onSaved(saved))
  await act(async () => stale.resolve(Response.json(before)))
  expect(hook.result.current.data).toEqual(saved)
  hook.unmount()
  fireEvent.focus(window)
  expect(fetcher).toHaveBeenCalledTimes(3)
})

it('defers hidden refresh, keeps data on network failure and clears it on denied access', async () => {
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(Response.json(before))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(new Response(null, { status: 403 })),
  )
  const hook = renderHook(useHealthActivity)
  await act(async () => vi.advanceTimersByTimeAsync(1000))
  expect(fetch).toHaveBeenCalledTimes(1)
  visibility.mockReturnValue('visible')
  await act(async () => {
    fireEvent(document, new Event('visibilitychange'))
  })
  expect(hook.result.current).toMatchObject({ data: before, failed: true })
  await act(async () => hook.result.current.retry())
  expect(hook.result.current.data).toBeUndefined()
})

it.each(['今天', '昨天'])(
  'keeps the draft and waits for an explicit %s selection across midnight',
  async (choice) => {
    const fetcher = vi.fn().mockResolvedValue(Response.json(after))
    vi.stubGlobal('fetch', fetcher)
    render(
      <NextIntlClientProvider locale="zh-cn" messages={messages} timeZone="Asia/Shanghai">
        <NutritionLog
          summary={before}
          editor={{ date: before.today, meal: 'lunch' }}
          onEdit={vi.fn()}
          onSaved={vi.fn()}
          onRecord={vi.fn()}
        />
      </NextIntlClientProvider>,
    )
    const editor = within(screen.getByRole('dialog'))
    const kcal = editor.getByRole('spinbutton')
    fireEvent.change(kcal, { target: { value: '456' } })
    vi.setSystemTime('2026-12-31T16:00:00Z')
    const save = editor.getByRole('button', { name: '保存' })
    fireEvent.click(save)
    expect(fetcher).not.toHaveBeenCalled()
    expect(editor.getByRole('alert')).toHaveTextContent(
      messages.HealthActivity.Nutrition.dayChanged,
    )
    fireEvent.click(editor.getByRole('button', { name: choice }))
    expect(kcal).toHaveValue(456)
    await act(async () => {
      fireEvent.click(save)
    })
    expect(fetcher).toHaveBeenCalledWith(
      '/api/ops/health/activity/meals',
      expect.objectContaining({
        body: JSON.stringify({
          action: 'record',
          date: choice === '今天' ? after.today : before.today,
          meal: 'lunch',
          kcal: 456,
        }),
      }),
    )
  },
)

it('blocks a historical meal that has left the 90-day window, retaining its draft', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValue(Response.json({ today: after.today, meals: [], presets: [] }))
  vi.stubGlobal('fetch', fetcher)
  const saved = vi.fn()
  const form = (data: HealthSummary) => (
    <NextIntlClientProvider locale="zh-cn" messages={messages} timeZone="Asia/Shanghai">
      <NutritionLog
        summary={data}
        editor={{ date: '2026-10-03', meal: 'lunch' }}
        onEdit={vi.fn()}
        onSaved={saved}
        onRecord={vi.fn()}
      />
    </NextIntlClientProvider>
  )
  const page = render(form(before))
  const editor = within(screen.getByRole('dialog'))
  const input = editor.getByRole('spinbutton')
  fireEvent.change(input, { target: { value: '456' } })
  vi.setSystemTime('2026-12-31T16:00:00Z')
  page.rerender(form(after))
  const save = editor.getByRole('button', { name: '保存' })
  fireEvent.click(save)
  expect(fetcher).not.toHaveBeenCalled()
  expect(editor.getByRole('alert')).toHaveTextContent(messages.HealthActivity.Nutrition.dateExpired)
  fireEvent.click(editor.getByRole('button', { name: '今天' }))
  expect(input).toHaveValue(456)
  await act(async () => {
    fireEvent.click(save)
  })
  expect(saved).toHaveBeenCalledWith(after)
})
