'use client'

import { BookOpen, ListTree, X } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { memo, useEffect, useMemo, useRef, useState } from 'react'

import type { MarkdownHeading } from '@/web/markdown'

import { ContentLink } from './content-link'
import { ReaderNavigationPanel } from './reader-navigation-panel'
import { type ReadingDocument, useReadingBookmark } from './reading-tools'
import { useReaderNavigation } from './use-reader-navigation'

type NavigationItem = Readonly<{
  chapter?: string
  current: boolean
  depth: number
  href: string
  title: string
}>

type ReaderLabels = Readonly<{
  close: string
  codeCopied: string
  copyCode: string
  copySection?: string
  copyError?: string
  documentNavigation: string
  jumpChapter?: string
  noChapter?: string
  imagePreview: string
  tableOfContents: string
}>

export async function copyReaderText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const textarea = document.createElement('textarea')
    const focused = document.activeElement
    try {
      textarea.value = text
      textarea.style.position = 'fixed'
      textarea.style.opacity = '0'
      document.body.append(textarea)
      textarea.select()
      return document.execCommand('copy') === true
    } catch {
      return false
    } finally {
      textarea.remove()
      if (focused instanceof HTMLElement) focused.focus({ preventScroll: true })
    }
  }
}

function getCodeLanguage(pre: HTMLPreElement) {
  const languageClass = Array.from(pre.querySelector('code')?.classList ?? []).find((className) =>
    className.startsWith('language-'),
  )
  return languageClass ? languageClass.slice('language-'.length).toUpperCase() : 'CODE'
}

function Toc({
  activeId,
  headings,
  label,
  onNavigate,
}: Readonly<{
  activeId: string | undefined
  headings: readonly MarkdownHeading[]
  label: string
  onNavigate?: () => void
}>) {
  return (
    <nav aria-label={label} data-reader-toc>
      <h2 className="font-semibold">{label}</h2>
      <ol className="mt-3 grid gap-1 text-sm">
        {headings.map((heading) => (
          <li
            key={heading.id}
            style={{ paddingInlineStart: `${Math.min(heading.level, 4) * 0.75}rem` }}
          >
            <a
              aria-current={heading.id === activeId ? 'location' : undefined}
              aria-label={`${heading.number}. ${heading.text}`}
              className="flex gap-2 rounded-md px-1.5 py-1 hover:bg-background hover:text-primary"
              data-toc-link={heading.id}
              href={`#${heading.id}`}
              {...(onNavigate ? { onClick: onNavigate } : {})}
            >
              <span className="shrink-0 whitespace-nowrap font-medium text-muted-foreground tabular-nums">
                {heading.number}.
              </span>
              <span className="min-w-0 [overflow-wrap:anywhere]">{heading.text}</span>
            </a>
          </li>
        ))}
      </ol>
    </nav>
  )
}

const DocumentNavigation = memo(function DocumentNavigation({
  items,
  label,
  filter,
  onNavigate,
}: Readonly<{
  items: readonly NavigationItem[]
  label: string
  filter: Pick<ReaderLabels, 'jumpChapter' | 'noChapter'>
  onNavigate?: () => void
}>) {
  const [term, setTerm] = useState('')
  const keyword = term.trim().toLowerCase()
  const visible = keyword
    ? items.filter((item) => `${item.chapter ?? ''} ${item.title}`.toLowerCase().includes(keyword))
    : items
  return (
    <nav aria-label={label} data-wiki-document-navigation>
      <h2 className="font-semibold">{label}</h2>
      {items.length > 12 && filter.jumpChapter ? (
        <input
          type="search"
          className="mt-3 w-full rounded-lg border bg-background px-3 py-2 text-sm"
          aria-label={filter.jumpChapter}
          placeholder={filter.jumpChapter}
          value={term}
          onChange={(event) => setTerm(event.target.value)}
        />
      ) : null}
      {visible.length === 0 ? (
        <p role="status" className="mt-3 text-muted-foreground text-sm">
          {filter.noChapter}
        </p>
      ) : null}
      <ol className="mt-3 grid gap-1 text-sm">
        {visible.map((item) => (
          <li
            key={item.href}
            style={{ paddingInlineStart: `${Math.min(item.depth, 4) * 0.75}rem` }}
          >
            <ContentLink
              aria-current={item.current ? 'page' : undefined}
              className={`flex items-baseline gap-3 ${item.current ? 'font-semibold text-primary' : 'hover:text-primary'}`}
              href={item.href}
              {...(onNavigate ? { onClick: onNavigate } : {})}
            >
              {item.chapter ? (
                <span className="shrink-0 whitespace-nowrap tabular-nums">{item.chapter}</span>
              ) : null}
              <span className="min-w-0 [overflow-wrap:anywhere]">{item.title}</span>
            </ContentLink>
          </li>
        ))}
      </ol>
    </nav>
  )
})

export function ArticleReader({
  documentNavigation,
  reading,
  headings,
  html,
  labels,
}: Readonly<{
  reading?: ReadingDocument
  documentNavigation: readonly NavigationItem[]
  headings: readonly MarkdownHeading[]
  html: string
  labels: ReaderLabels
}>) {
  const contentRef = useRef<HTMLDivElement>(null)
  const readerRef = useRef<HTMLDivElement>(null)
  const router = useRouter()
  const [drawer, setDrawer] = useState<'document' | 'toc' | undefined>()
  const [image, setImage] = useState<Readonly<{ alt: string; src: string }> | undefined>()
  const hasToc = headings.length > 1
  const activeId = useReaderNavigation(readerRef, contentRef, headings, html)
  useReadingBookmark(reading, activeId)
  const currentDocument = documentNavigation.find((item) => item.current)?.href
  // Highlight/drawer updates must retain the enhanced DOM and its heading/image references.
  const markup = useMemo(() => ({ __html: html }), [html])

  useEffect(() => {
    const content = contentRef.current
    if (!content || !html) return
    const cleanup: Array<() => void> = []
    const timers = new Map<HTMLButtonElement, number>()
    cleanup.push(() => {
      for (const id of timers.values()) window.clearTimeout(id)
    })
    async function showCopy(button: HTMLButtonElement, text: string, initial: string) {
      const ok = await copyReaderText(text)
      if (!button.isConnected) return
      window.clearTimeout(timers.get(button))
      button.textContent = ok ? labels.codeCopied : (labels.copyError ?? initial)
      timers.set(
        button,
        window.setTimeout(() => {
          button.textContent = initial
        }, 2000),
      )
    }
    if (labels.copySection && reading) {
      const initial = labels.copySection
      for (const heading of content.querySelectorAll<HTMLElement>('[data-heading-anchor][id]')) {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'reader-copy-section'
        button.title = initial
        button.setAttribute('aria-label', initial)
        button.setAttribute('aria-live', 'polite')
        button.addEventListener('click', () => {
          const url = new URL(window.location.pathname, window.location.origin)
          url.hash = encodeURIComponent(heading.id)
          void showCopy(button, url.href, '')
        })
        heading.append(button)
        cleanup.push(() => button.remove())
      }
    }
    for (const pre of content.querySelectorAll('pre')) {
      const wrapper = document.createElement('div')
      wrapper.className = 'code-block'
      pre.before(wrapper)
      const toolbar = document.createElement('div')
      toolbar.className = 'code-toolbar'
      const language = document.createElement('span')
      language.className = 'code-language'
      language.textContent = getCodeLanguage(pre)
      language.dataset.codeLanguage = language.textContent
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'code-copy-button'
      button.textContent = labels.copyCode
      const copy = () => showCopy(button, pre.textContent ?? '', labels.copyCode)
      button.addEventListener('click', copy)
      toolbar.append(language, button)
      wrapper.append(toolbar, pre)
      cleanup.push(() => {
        button.removeEventListener('click', copy)
        wrapper.replaceWith(pre)
      })
    }
    for (const candidate of content.querySelectorAll('img')) {
      const source = candidate.getAttribute('src')
      if (!source) continue
      candidate.tabIndex = 0
      const open = () => setImage({ alt: candidate.alt, src: source })
      const onKeyDown = (event: Event) => {
        if (event instanceof KeyboardEvent && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault()
          open()
        }
      }
      candidate.addEventListener('click', open)
      candidate.addEventListener('keydown', onKeyDown)
      cleanup.push(() => {
        candidate.removeEventListener('click', open)
        candidate.removeEventListener('keydown', onKeyDown)
      })
    }
    const navigateInternal = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return
      }
      const anchor =
        event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null
      const href = anchor?.getAttribute('href')
      if (
        !anchor ||
        !href?.startsWith('/') ||
        href.startsWith('/docs/') ||
        anchor.hasAttribute('download')
      ) {
        return
      }
      event.preventDefault()
      router.push(href)
    }
    content.addEventListener('click', navigateInternal)
    cleanup.push(() => content.removeEventListener('click', navigateInternal))
    return () => {
      for (const dispose of cleanup) dispose()
    }
  }, [
    html,
    labels.codeCopied,
    labels.copyCode,
    labels.copySection,
    labels.copyError,
    reading,
    router,
  ])

  useEffect(() => {
    if (!drawer) return
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDrawer(undefined)
    }
    document.addEventListener('keydown', close)
    return () => document.removeEventListener('keydown', close)
  }, [drawer])

  return (
    <div data-reader-root ref={readerRef}>
      <div aria-hidden="true" className="reading-progress" data-reading-progress />
      {(documentNavigation.length > 0 || hasToc) && (
        <div className="article-mobile-tools xl:hidden">
          {documentNavigation.length > 0 ? (
            <button
              aria-label={labels.documentNavigation}
              onClick={() => setDrawer('document')}
              title={labels.documentNavigation}
              type="button"
            >
              <BookOpen aria-hidden size={20} strokeWidth={1.8} />
            </button>
          ) : null}
          {hasToc ? (
            <button
              aria-label={labels.tableOfContents}
              onClick={() => setDrawer('toc')}
              title={labels.tableOfContents}
              type="button"
            >
              <ListTree aria-hidden size={20} strokeWidth={1.8} />
            </button>
          ) : null}
        </div>
      )}
      <div className="article-reader-grid">
        {documentNavigation.length > 0 ? (
          <ReaderNavigationPanel
            className="article-reader-sidebar hidden xl:block"
            selectedKey={currentDocument}
          >
            <DocumentNavigation
              filter={labels}
              items={documentNavigation}
              label={labels.documentNavigation}
            />
          </ReaderNavigationPanel>
        ) : null}
        <div
          className="prose-site min-w-0"
          ref={contentRef}
          // biome-ignore lint/security/noDangerouslySetInnerHtml: Markdown is sanitized before this client boundary.
          dangerouslySetInnerHTML={markup}
        />
        {hasToc ? (
          <ReaderNavigationPanel
            className="article-reader-toc hidden xl:block"
            selectedKey={activeId}
          >
            <Toc activeId={activeId} headings={headings} label={labels.tableOfContents} />
          </ReaderNavigationPanel>
        ) : null}
      </div>
      {drawer ? (
        <div className="article-drawer-backdrop" data-reader-drawer>
          <button
            aria-label={labels.close}
            className="absolute inset-0"
            onClick={() => setDrawer(undefined)}
            type="button"
          />
          <ReaderNavigationPanel
            className="article-drawer-panel"
            key={drawer}
            selectedKey={drawer === 'toc' ? activeId : currentDocument}
          >
            <div aria-hidden className="article-drawer-handle" />
            <button
              aria-label={labels.close}
              className="article-drawer-close"
              data-reader-pinned-control
              onClick={() => setDrawer(undefined)}
              type="button"
            >
              <X aria-hidden size={18} />
            </button>
            {drawer === 'document' ? (
              <DocumentNavigation
                filter={labels}
                items={documentNavigation}
                label={labels.documentNavigation}
                onNavigate={() => setDrawer(undefined)}
              />
            ) : (
              <Toc
                activeId={activeId}
                headings={headings}
                label={labels.tableOfContents}
                onNavigate={() => setDrawer(undefined)}
              />
            )}
          </ReaderNavigationPanel>
        </div>
      ) : null}
      {image ? (
        <div
          aria-label={labels.imagePreview}
          aria-modal="true"
          className="image-preview"
          role="dialog"
        >
          <button
            aria-label={labels.close}
            className="absolute inset-0 z-10 grid place-items-center border-0 bg-transparent p-4"
            onClick={() => setImage(undefined)}
            type="button"
          >
            {/* biome-ignore lint/performance/noImgElement: the zoom overlay reuses the already validated and loaded Markdown image URL. */}
            <img
              alt={image.alt}
              className="max-h-[88vh] max-w-[92vw] object-contain"
              src={image.src}
            />
          </button>
          <button
            className="absolute top-4 right-4 z-20 rounded-lg bg-background px-4 py-2"
            onClick={() => setImage(undefined)}
            type="button"
          >
            {labels.close}
          </button>
        </div>
      ) : null}
    </div>
  )
}
