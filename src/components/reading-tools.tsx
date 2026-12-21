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

  if (!resume || searching) return null
  return (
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
  )
}
