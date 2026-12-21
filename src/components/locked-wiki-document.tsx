import { ContentLink } from '@/components/content-link'
import { LockedArticleMark } from '@/components/locked-article-titles'
import { ListCounts } from '@/components/traffic-metrics'
import { localizeContentText } from '@/i18n/content'
import type { LockedArticleIndexEntry, PublicDocumentSummary } from '@/server/public-content'
import {
  documentDate,
  numberWikiChapters,
  type WikiDocumentGroup,
} from '@/web/content-compatibility'
import { type PublicRouteContext, withLocalePrefix } from '@/web/routes'

export function LockedWikiDocument({
  context,
  entries,
  publicGroup,
  labels,
  variant = 'index',
}: {
  context: PublicRouteContext
  entries: readonly LockedArticleIndexEntry[]
  publicGroup: WikiDocumentGroup | undefined
  variant?: 'home' | 'index'
  labels: {
    hint: string
    expand: string
    collapse: string
    overview: string
    chapterCount: (count: number) => string
  }
}) {
  const lockedIndex = entries.find((entry) => entry.wikiIndex)
  const index = lockedIndex ?? publicGroup?.index
  const chapters = numberWikiChapters<LockedArticleIndexEntry | PublicDocumentSummary>([
    ...(publicGroup?.chapters ?? []),
    ...entries
      .filter((entry) => !entry.wikiIndex)
      .map((entry) => ({
        chapterOrder: entry.chapterOrder ?? undefined,
        document: entry,
      })),
  ])
  const primary = index ?? chapters[0]?.document
  if (!primary) return null

  const shortTitle = (value: string) => localizeContentText(value, context.locale)
  const date = 'routePath' in primary ? documentDate(primary) : primary.date
  const title = shortTitle(index?.title ?? publicGroup?.title ?? primary.title)

  const entryRow = (entry: LockedArticleIndexEntry | PublicDocumentSummary, number?: string) => {
    const name = shortTitle(entry.title)
    if ('routePath' in entry)
      return (
        <ContentLink data-reading-id={entry.id} href={withLocalePrefix(entry.routePath, context)}>
          <span className="wiki-chapter-number">{number}</span>
          <span className="wiki-chapter-body">
            <span>{name}</span>
            <ListCounts id={entry.id} />
          </span>
        </ContentLink>
      )
    return (
      <div className="wiki-locked-chapter">
        <span className="wiki-chapter-number">{number}</span>
        <span className="wiki-locked-chapter-title">
          <span>{name}</span> <LockedArticleMark hint={labels.hint} showLabel />
        </span>
      </div>
    )
  }

  return (
    <details
      className="wiki-document-card"
      id={entries[0]?.wikiGroup ? `wiki-${entries[0].wikiGroup}` : undefined}
      data-locked-article="wiki"
      data-wiki-document={variant === 'home' ? 'home' : undefined}
    >
      <summary>
        <span className="wiki-document-summary">
          <span className="locked-article-heading">
            <span className="font-semibold">{title}</span>{' '}
            {(lockedIndex || !publicGroup) && <LockedArticleMark hint={labels.hint} showLabel />}
          </span>
          <span className="wiki-document-meta">
            {date ? <time dateTime={date}>{date}</time> : null}
            <span>{labels.chapterCount(chapters.length)}</span>
            <ListCounts />
          </span>
        </span>
        <span className="wiki-document-toggle" aria-hidden="true">
          <span className="wiki-toggle-expand">{labels.expand}</span>
          <span className="wiki-toggle-collapse">{labels.collapse}</span>
        </span>
      </summary>
      <ol className="wiki-document-chapters">
        {index && <li>{entryRow(index, labels.overview)}</li>}
        {chapters.map(({ document, chapter, chapterDepth }) => (
          <li
            key={
              'routePath' in document
                ? document.id
                : JSON.stringify([document.chapterOrder, document.canonicalTitle, document.date])
            }
            style={{ paddingInlineStart: `${Math.min(chapterDepth, 4) * 0.9}rem` }}
          >
            {entryRow(document, chapter)}
          </li>
        ))}
      </ol>
    </details>
  )
}
