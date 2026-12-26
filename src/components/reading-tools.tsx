'use client'

import { Bookmark, X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { z } from 'zod'
import type { AppLocale } from '@/i18n/locales'
import { ContentLink } from './content-link'

type ReadingList = { type: 'blog' | 'wiki'; locale: AppLocale }
export type ReadingDocument = ReadingList & { id: string }

const bookmarkSchema = z.strictObject({ id: z.uuid(), heading: z.string().max(512).optional() })
const positionSchema = z.object({
  id: z.uuid(),
  top: z.number().finite(),
  open: z.array(z.string().regex(/^wiki-[0-9a-f]{64}$/u)),
})

function key({ type, locale }: ReadingList) {
  return `last-reading-v1:${type}:${locale}`
}

export function useReadingBookmark(
  reading: ReadingDocument | undefined,
  heading: string | undefined,
) {
  useEffect(() => {
    if (!reading) return
    try {
      localStorage.setItem(key(reading), JSON.stringify({ id: reading.id, heading }))
    } catch {
      // Private browsing and blocked storage must not interrupt the reader.
    }
  }, [reading, heading])
}

function findLink(id: string) {
  return document.querySelector<HTMLAnchorElement>(`a[data-reading-id="${id}"]`)
}

function rememberPosition(event: MouseEvent) {
  if (
    !(event.target instanceof Element) ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  )
    return
  const link = event.target.closest<HTMLAnchorElement>('a[data-reading-id]')
  if (!link) return
  const open = Array.from(
    document.querySelectorAll('details.wiki-document-card[open][id]'),
    (el) => el.id,
  )
  const position = { id: link.dataset.readingId, top: link.getBoundingClientRect().top, open }
  window.history.replaceState({ ...window.history.state, readingListPosition: position }, '')
}

function restorePosition() {
  const position = positionSchema.safeParse(window.history.state?.readingListPosition)
  if (position.success) {
    const link = findLink(position.data.id)
    if (!link) return
    for (const id of position.data.open) document.getElementById(id)?.setAttribute('open', '')
    link.closest('details')?.setAttribute('open', '')
    window.scrollBy({
      top: link.getBoundingClientRect().top - position.data.top,
      behavior: 'instant',
    })
    return
  }
  const target = document.getElementById(window.location.hash.slice(1))
  if (target instanceof HTMLDetailsElement && target.matches('.wiki-document-card')) {
    target.open = true
    target.scrollIntoView({ block: 'start' })
  }
}

const laterSchema = z.array(z.uuid()).max(40)
function laterKey({ type, locale }: ReadingList) {
  return 'read-later-v1:' + type + ':' + locale
}
function savedIds(storageKey: string) {
  return laterSchema.safeParse(JSON.parse(localStorage.getItem(storageKey) ?? '[]')).data ?? []
}

export function SaveArticle({ reading }: { reading: ReadingDocument }) {
  const t = useTranslations('Web')
  const storageKey = laterKey(reading)
  const [saved, setSaved] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const sync = () => {
      try {
        setSaved(savedIds(storageKey).includes(reading.id))
        setFailed(false)
      } catch {
        setFailed(true)
      }
    }
    sync()
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [reading.id, storageKey])
  function toggle() {
    try {
      const ids = savedIds(storageKey)
      const next = ids.includes(reading.id)
        ? ids.filter((id) => id !== reading.id)
        : [reading.id, ...ids].slice(0, 40)
      localStorage.setItem(storageKey, JSON.stringify(next))
      setSaved(next.includes(reading.id))
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }
  return (
    <div className="mx-auto mb-3 max-w-4xl text-sm">
      <button
        type="button"
        onClick={toggle}
        aria-pressed={saved}
        className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 hover:bg-muted"
      >
        <Bookmark size={15} aria-hidden />
        {t(saved ? 'unsaveArticle' : 'readLater')}
      </button>
      {failed ? <span role="status">{t('localSaveError')}</span> : null}
    </div>
  )
}

function SavedList({ storageKey }: { storageKey: string }) {
  const t = useTranslations('Web')
  const [entries, setEntries] = useState<{ href: string; title: string }[]>([])
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    function sync() {
      try {
        setEntries(
          savedIds(storageKey).flatMap((id) => {
            const a = findLink(id)
            const title = a?.querySelector('h2, .wiki-chapter-body > span')?.textContent
            const book = a
              ?.closest('details')
              ?.querySelector('summary strong, .locked-article-heading > span')?.textContent
            return a && title
              ? [{ href: a.pathname, title: book ? book + ' · ' + title : title }]
              : []
          }),
        )
      } catch {
        setEntries([])
      }
    }
    sync()
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [storageKey])
  if (!entries.length) return null
  return (
    <details className="my-3 text-sm">
      <summary className="cursor-pointer">
        {t('readLater')} ({entries.length})
      </summary>
      <ul className="my-2 grid gap-2">
        {entries.map((item) => (
          <li key={item.href}>
            <ContentLink href={item.href}>{item.title}</ContentLink>
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={() => {
          try {
            localStorage.removeItem(storageKey)
            setEntries([])
          } catch {
            setFailed(true)
          }
        }}
      >
        {t('clearLater')}
      </button>
      {failed ? <span role="status">{t('localSaveError')}</span> : null}
    </details>
  )
}

export function ReadingTools({ type, locale, searching }: ReadingList & { searching: boolean }) {
  const t = useTranslations('Web')
  const storageKey = key({ type, locale })
  const [resume, setResume] = useState<{ href: string; title: string }>()
  useEffect(() => {
    setResume(undefined)
    if (!searching) {
      try {
        const bookmark = bookmarkSchema.parse(
          JSON.parse(localStorage.getItem(storageKey) ?? 'null'),
        )
        // Resolve only against links currently rendered by the server, never a stored URL.
        const link = findLink(bookmark.id)
        const chapter = link?.querySelector('h2, .wiki-chapter-body > span')?.textContent
        const book = link
          ?.closest('details')
          ?.querySelector('summary strong, .locked-article-heading > span')?.textContent
        const title = book && chapter ? `${book} · ${chapter}` : chapter
        if (link && title)
          setResume({
            href:
              link.pathname + (bookmark.heading ? `#${encodeURIComponent(bookmark.heading)}` : ''),
            title,
          })
      } catch {
        // Missing or unsupported browser storage simply omits the shortcut.
      }
    }
    document.addEventListener('click', rememberPosition, true)
    const frame = requestAnimationFrame(restorePosition)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('click', rememberPosition, true)
    }
  }, [storageKey, searching])

  if (searching) return null
  const later = <SavedList storageKey={laterKey({ type, locale })} />
  if (!resume) return later
  return (
    <>
      {later}
      <div className="mt-4 flex items-center gap-2 text-sm" data-resume-reading>
        <Bookmark aria-hidden size={15} className="shrink-0 text-primary" />
        <ContentLink className="min-w-0 truncate text-primary hover:underline" href={resume.href}>
          {t('resumeReading', { title: resume.title })}
        </ContentLink>
        <button
          type="button"
          aria-label={t('clearReading')}
          title={t('clearReading')}
          className="shrink-0 rounded-md p-2 text-muted-foreground hover:bg-muted"
          onClick={() => {
            setResume(undefined)
            try {
              localStorage.removeItem(storageKey)
            } catch {
              /* Storage may have been disabled. */
            }
          }}
        >
          <X size={15} aria-hidden />
        </button>
      </div>
    </>
  )
}
