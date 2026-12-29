'use client'
import { useLocale } from 'next-intl'
import { useCallback, useEffect, useRef, useState } from 'react'
import { accountSessionResponseSchema } from '@/control-plane/account-contracts'
import { type OwnerHealthSnapshot, ownerHealthSnapshotSchema } from '@/health/contracts'

export async function healthRequest(
  path: string,
  method = 'GET',
  body?: unknown,
  revision?: number,
) {
  const response = await fetch(`/api/ops/health/${path}`, {
    method,
    ...(revision === undefined ? {} : { headers: { 'x-health-revision': String(revision) } }),
    cache: 'no-store',
    signal: AbortSignal.timeout(30000),
    ...(body === undefined
      ? {}
      : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  })
  if (!response.ok) throw new Error(response.status === 409 ? 'conflict' : 'failed')
  return response.json() as Promise<unknown>
}
export function useHealthData() {
  const locale = useLocale()
  const [snapshot, setSnapshot] = useState<OwnerHealthSnapshot | null>(null)
  const [checking, setChecking] = useState(true)
  const [error, setError] = useState(false)
  const previous = useRef<OwnerHealthSnapshot | null>(null)
  const pending = useRef(false)
  const generation = useRef(0)
  const reload = useCallback(
    async (clear = false) => {
      pending.current = true
      const current = ++generation.current
      if (clear) {
        previous.current = null
        setSnapshot(null)
        setChecking(true)
      }
      try {
        const response = await fetch('/api/ops/auth/session', {
          cache: 'no-store',
          signal: AbortSignal.timeout(15000),
        })
        if (!response.ok) throw new Error('failed')
        const session = accountSessionResponseSchema.parse(await response.json())
        if (current !== generation.current) return
        if (!session.authenticated || session.account.role !== 'owner') {
          previous.current = null
          setSnapshot(null)
          setError(false)
          return
        }
        const last = previous.current
        const responseData = await healthRequest(
          `snapshot?locale=${encodeURIComponent(locale)}`,
          'GET',
          undefined,
          last?.revision,
        )
        const patch = last
          ? ownerHealthSnapshotSchema.omit({ measurements: true }).strict().safeParse(responseData)
          : null
        const data =
          last && patch?.success && patch.data.revision === last.revision
            ? { ...patch.data, measurements: last.measurements }
            : ownerHealthSnapshotSchema.parse(responseData)
        if (current === generation.current) {
          previous.current = data
          setSnapshot(data)
          setError(false)
        }
      } catch {
        if (current === generation.current) {
          previous.current = null
          setSnapshot(null)
          setError(true)
        }
      } finally {
        if (current === generation.current) {
          pending.current = false
          setChecking(false)
        }
      }
    },
    [locale],
  )
  useEffect(() => {
    // Retire the old browser draft containing private measurements.
    try {
      sessionStorage.removeItem('personal-draft-v1:weight_loss')
    } catch {
      /* Storage is optional. */
    }
    void reload()
    const auth = () => {
      void reload(true)
    }
    const focus = () => {
      if (!pending.current) void reload()
    }
    const storage = (event: StorageEvent) => {
      if (event.key === 'personal-auth-change') auth()
    }
    window.addEventListener('personal-auth-change', auth)
    window.addEventListener('storage', storage)
    window.addEventListener('focus', focus)
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') focus()
    }, 60000)
    return () => {
      generation.current++
      clearInterval(timer)
      window.removeEventListener('personal-auth-change', auth)
      window.removeEventListener('storage', storage)
      window.removeEventListener('focus', focus)
    }
  }, [reload])
  return { snapshot, checking, error, reload }
}
