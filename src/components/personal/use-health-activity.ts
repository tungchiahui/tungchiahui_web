'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { z } from 'zod'
import {
  type HealthSummary,
  healthDay,
  healthSummarySchema,
  shiftDay,
} from '@/health/activity-contracts'

export const endpoint = '/api/ops/health/activity'
class HealthAccessDenied extends Error {}
export async function getHealth<T>(path: string, schema: z.ZodType<T>, signal: AbortSignal) {
  const result = await fetch(path, {
    cache: 'no-store',
    signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
  })
  if (result.status === 401 || result.status === 403) throw new HealthAccessDenied()
  if (!result.ok) throw new Error('health_unavailable')
  return schema.parse(await result.json())
}

export function useHealthActivity() {
  const [state, setState] = useState<{ data?: HealthSummary; failed?: boolean }>({})
  const pending = useRef<AbortController | null>(null)
  const refreshed = useRef(0)
  const accept = useCallback((data: HealthSummary) => {
    // A meal write returns a complete summary. Retire any older background read.
    pending.current?.abort()
    pending.current = null
    refreshed.current = Date.now()
    setState({ data })
  }, [])
  const refresh = useCallback(async () => {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    try {
      const data = await getHealth(endpoint, healthSummarySchema, controller.signal)
      if (!controller.signal.aborted) accept(data)
    } catch (error) {
      if (!controller.signal.aborted)
        setState((old) =>
          error instanceof HealthAccessDenied ? { failed: true } : { ...old, failed: true },
        )
    } finally {
      if (pending.current === controller) pending.current = null
    }
  }, [accept])
  useEffect(() => {
    void refresh()
    return () => {
      pending.current?.abort()
      pending.current = null
    }
  }, [refresh])
  useEffect(() => {
    const today = state.data?.today
    const resume = () => {
      if (document.visibilityState !== 'visible') return
      if (
        state.failed ||
        today !== healthDay(new Date()) ||
        Date.now() - refreshed.current >= 60_000
      )
        void refresh()
    }
    const current = healthDay(new Date())
    const midnight = Date.parse(`${shiftDay(current, 1)}T00:00:00+08:00`)
    const timer = window.setTimeout(
      resume,
      today && today !== current ? 60_000 : midnight - Date.now(),
    )
    window.addEventListener('focus', resume)
    document.addEventListener('visibilitychange', resume)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', resume)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [refresh, state])
  return { ...state, onSaved: accept, retry: refresh }
}
