'use client'

import { Search, X } from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useRef, useState } from 'react'
import { type SearchResult, searchResponseSchema } from '@/search/contracts'

export function QuickSearch() {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const locale = useLocale()
  const path = usePathname()
  const t = useTranslations('Web')
  const [composing, setComposing] = useState(false)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<readonly SearchResult[]>([])
  const [status, setStatus] = useState<
    'loadingPage' | 'searchPrompt' | 'searchEmpty' | 'searchFailed' | null
  >('searchPrompt')
  const action =
    path.startsWith('/' + locale + '/') || path === '/' + locale
      ? '/' + locale + '/search'
      : '/search'
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing && dialog.current?.open) {
        event.preventDefault()
        dialog.current.close()
        return
      }
      if (
        event.isComposing ||
        event.altKey ||
        !(event.ctrlKey || event.metaKey) ||
        event.key.toLowerCase() !== 'k'
      )
        return
      event.preventDefault()
      if (!dialog.current?.open) dialog.current?.showModal()
      input.current?.select()
    }
    document.addEventListener('keydown', shortcut)
    return () => document.removeEventListener('keydown', shortcut)
  }, [])
  useEffect(() => {
    if (composing) return
    const q = query.trim()
    setResults([])
    if (!q) {
      setStatus('searchPrompt')
      return
    }
    setStatus('loadingPage')
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q, locale, limit: '6' })
        const response = await fetch('/api/search?' + params, { signal: controller.signal })
        if (!response.ok) throw new Error('search_unavailable')
        const data = searchResponseSchema.parse(await response.json())
        if (controller.signal.aborted) return
        const matches = data.results.filter((item) => item.route.startsWith('/' + locale + '/'))
        setResults(matches)
        setStatus(matches.length ? null : 'searchEmpty')
      } catch {
        if (!controller.signal.aborted) setStatus('searchFailed')
      }
    }, 250)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [query, locale, composing])
  return (
    <dialog
      ref={dialog}
      aria-label={t('searchTitle')}
      onClose={() => {
        setComposing(false)
        setQuery('')
      }}
      className="fixed inset-x-0 top-[12dvh] mx-auto max-h-[76dvh] w-[min(38rem,94vw)] rounded-2xl border bg-background text-foreground shadow-xl backdrop:bg-black/45"
    >
      <form
        action={action}
        method="get"
        className="sticky top-0 flex items-center gap-2 border-b bg-background p-3"
      >
        <input
          ref={input}
          onCompositionStart={() => setComposing(true)}
          onCompositionEnd={() => setComposing(false)}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          name="q"
          required
          maxLength={200}
          type="search"
          placeholder={t('searchPlaceholder')}
          aria-label={t('searchPlaceholder')}
          className="min-w-0 flex-1 rounded-lg bg-muted px-3 py-2"
        />
        <button
          className="grid size-10 place-items-center rounded-lg bg-primary text-primary-foreground"
          aria-label={t('searchSubmit')}
          type="submit"
        >
          <Search size={18} />
        </button>
        <button
          className="grid size-10 place-items-center"
          type="button"
          onClick={() => dialog.current?.close()}
          aria-label={t('close')}
        >
          <X size={18} />
        </button>
      </form>
      <div className="p-2" aria-live="polite">
        {status ? <p className="p-3 text-sm text-muted-foreground">{t(status)}</p> : null}
        {results.map((item) => (
          <Link
            key={item.route}
            href={item.route}
            onClick={() => dialog.current?.close()}
            className="block rounded-xl p-3 hover:bg-muted focus-visible:bg-muted"
          >
            <span className="me-2 text-xs text-primary">{t(item.contentType)}</span>
            {item.title}
            <span className="mt-1 line-clamp-2 text-muted-foreground text-sm">{item.snippet}</span>
          </Link>
        ))}
      </div>
    </dialog>
  )
}
