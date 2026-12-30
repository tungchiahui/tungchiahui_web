import { BookOpen, Search as SearchIcon } from 'lucide-react'
import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import type { ReactNode } from 'react'
import { z } from 'zod'
import { wikiTrafficKey } from '@/analytics/list-traffic'
import { BlogIndex } from '@/components/blog-index'
import { ContentLink } from '@/components/content-link'
import { LockedWikiDocument } from '@/components/locked-wiki-document'
import { ReadingTools } from '@/components/reading-tools'
import { ListCounts, ListTraffic } from '@/components/traffic-metrics'
import { localizeContentText } from '@/i18n/content'
import { readCachedSearch } from '@/search/cache'
import type { SearchResult } from '@/search/contracts'
import { listCachedDocuments } from '@/server/cached-content'
import { listPrivateArticles } from '@/server/private-articles'
import {
  getPublicContentRepository,
  type LockedArticleIndexEntry,
  type PublicDocumentSummary,
} from '@/server/public-content'
import {
  compareDocumentDates,
  documentDate,
  groupWikiDocuments,
  orderedArticles,
  type WikiDocumentGroup,
  wikiDocumentKey,
} from './content-compatibility'
import { type PublicRouteContext, withLocalePrefix } from './routes'

type ContentSearchMatch = Readonly<{ label: string; snippet: string }>

export function WikiDocumentCard({
  context,
  defaultOpen = false,
  group,
  labels,
  searchMatch,
  fullOutline,
  variant = 'index',
}: Readonly<{
  context: PublicRouteContext
  defaultOpen?: boolean
  group: WikiDocumentGroup
  labels: Readonly<{ chapterCount: string; collapse: string; expand: string; overview: string }>
  searchMatch?: ((document: PublicDocumentSummary) => ContentSearchMatch | undefined) | undefined
  fullOutline?: string
  variant?: 'home' | 'index'
}>) {
  const primary = group.index ?? group.chapters[0]?.document
  const date = primary ? documentDate(primary) : undefined
  const matches = defaultOpen ? searchMatch : undefined
  const chapters = matches
    ? group.chapters.filter((entry) => matches(entry.document))
    : group.chapters
  const index = group.index && (!matches || matches(group.index)) ? group.index : undefined
  const anchor = `wiki-${wikiTrafficKey(group.key)}`
  return (
    <details
      id={anchor}
      className="wiki-document-card"
      data-wiki-document={variant}
      open={defaultOpen}
    >
      <summary>
        <span className="wiki-document-summary">
          <strong title={localizeContentText(group.title, context.locale)}>
            {localizeContentText(group.title, context.locale)}
          </strong>
          <span className="wiki-document-meta">
            {date ? <time>{date}</time> : null}
            <span>{labels.chapterCount}</span>
            <ListCounts />
          </span>
        </span>
        <span className="wiki-document-toggle" aria-hidden="true">
          <span className="wiki-toggle-expand">{labels.expand}</span>
          <span className="wiki-toggle-collapse">{labels.collapse}</span>
        </span>
      </summary>
      <ol className="wiki-document-chapters">
        {index ? (
          <li>
            <ContentLink
              data-reading-id={index.id}
              href={withLocalePrefix(index.routePath, context)}
            >
              <span className="wiki-chapter-number">⌂</span>
              <span className="wiki-chapter-body">
                <span>{labels.overview}</span>
                <ListCounts id={index.id} />
              </span>
            </ContentLink>
            {searchMatch?.(index) ? (
              <p>
                <strong>{searchMatch(index)?.label}</strong> · {searchMatch(index)?.snippet}
              </p>
            ) : null}
          </li>
        ) : null}
        {chapters.map((entry) => (
          <li
            key={entry.document.id}
            style={{ paddingInlineStart: `${Math.min(entry.chapterDepth, 4) * 0.9}rem` }}
          >
            <ContentLink
              data-reading-id={entry.document.id}
              href={withLocalePrefix(entry.document.routePath, context)}
            >
              <span className="wiki-chapter-number">{entry.chapter}</span>
              <span className="wiki-chapter-body">
                <span>{localizeContentText(entry.document.title, context.locale)}</span>
                <ListCounts id={entry.document.id} />
              </span>
            </ContentLink>
            {searchMatch?.(entry.document) ? (
              <p>
                <strong>{searchMatch(entry.document)?.label}</strong> ·{' '}
                {searchMatch(entry.document)?.snippet}
              </p>
            ) : null}
          </li>
        ))}
      </ol>
      {defaultOpen && fullOutline ? (
        <Link
          className="mx-5 mb-4 inline-block text-primary text-sm"
          href={`${withLocalePrefix('/wiki', context)}#${anchor}`}
        >
          {fullOutline}
        </Link>
      ) : null}
    </details>
  )
}

export function wikiGroupsForList(
  groups: readonly WikiDocumentGroup[],
  lockedEntries: readonly LockedArticleIndexEntry[],
  privateDocuments: readonly PublicDocumentSummary[] | undefined,
  labels: TrafficLabels,
) {
  const readableGroups = new Map(groups.map((group) => [wikiTrafficKey(group.key), group]))
  const restrictedGroups = new Set(
    privateDocuments?.map((doc) => wikiTrafficKey(wikiDocumentKey(doc))),
  )
  return {
    withTraffic: (key: string | null, card: ReactNode) =>
      key && readableGroups.has(key) ? (
        <ListTraffic
          key={key}
          labels={labels}
          query={restrictedGroups.has(key) ? { wiki: key, includePrivate: true } : { wiki: key }}
        >
          {card}
        </ListTraffic>
      ) : (
        card
      ),
    lockedGroups: Map.groupBy(lockedEntries, (entry) => entry.wikiGroup),
    linkedPublicGroups: readableGroups,
  }
}

export function compareWikiGroupDates(left: WikiDocumentGroup, right: WikiDocumentGroup) {
  return compareDocumentDates(
    left.index ?? left.chapters[0]?.document,
    right.index ?? right.chapters[0]?.document,
  )
}

export async function ContentList({
  context,
  contentType,
  queryInput,
}: Readonly<{
  contentType: 'blog' | 'wiki'
  context: PublicRouteContext
  queryInput: string | undefined
}>) {
  const t = await getTranslations({ locale: context.locale, namespace: 'Web' })
  const [publicDocuments, privateDocuments] = await Promise.all([
    listCachedDocuments(contentType, context.locale),
    listPrivateArticles(contentType, context.locale),
  ])
  const parsedQuery = z.string().trim().max(200).safeParse(queryInput)
  const query = parsedQuery.success && parsedQuery.data ? parsedQuery.data : undefined
  const allDocuments = orderedArticles(publicDocuments, privateDocuments)
  const lockedEntries =
    privateDocuments === undefined && !query
      ? await getPublicContentRepository().listLockedIndex(contentType, context.locale)
      : []
  const searchResults = query
    ? await readCachedSearch({ contentType, limit: 50, locale: context.locale, query })
    : undefined
  const byRoute = searchResults
    ? new Map(allDocuments.map((document) => [`/${context.locale}${document.routePath}`, document]))
    : undefined
  const documents =
    searchResults && byRoute
      ? searchResults.flatMap((result) => byRoute.get(result.route) ?? [])
      : allDocuments
  const title = t('wikiTitle')
  const description = t('wikiDescription')
  const trafficLabels = makeTrafficLabels(t)
  const matchedContextLabels = {
    body: t('searchMatchBody'),
    heading: t('searchMatchHeading'),
    metadata: t('searchMatchMetadata'),
    title: t('searchMatchTitle'),
  } as const
  const searchByRoute = new Map<string, SearchResult>(
    searchResults?.map((result) => [result.route, result]) ?? [],
  )
  const searchMatch = (document: PublicDocumentSummary) => {
    const result = searchByRoute.get(`/${context.locale}${document.routePath}`)
    return result
      ? { label: matchedContextLabels[result.matchedContext], snippet: result.snippet }
      : undefined
  }

  if (contentType === 'wiki') {
    const matchedGroupKeys = new Set(documents.map(wikiDocumentKey))
    const wikiGroups = groupWikiDocuments(
      query
        ? allDocuments.filter((document) => matchedGroupKeys.has(wikiDocumentKey(document)))
        : documents,
    )
    const groups =
      privateDocuments && !query ? wikiGroups.toSorted(compareWikiGroupDates) : wikiGroups
    const { lockedGroups, linkedPublicGroups, withTraffic } = wikiGroupsForList(
      groups,
      lockedEntries,
      privateDocuments,
      trafficLabels,
    )
    const lockedLabels = {
      hint: t('privateArticleLogin'),
      expand: t('wikiExpand'),
      collapse: t('wikiCollapse'),
      overview: t('wikiOverview'),
      chapterCount: (count: number) => t('chapterCount', { count }),
    }
    return (
      <section className="content-index content-index-wiki">
        <header className="content-index-hero">
          <span aria-hidden className="content-index-icon">
            <BookOpen size={26} />
          </span>
          <span className="content-index-hero-copy">
            <p>{t('wiki')}</p>
            <h1>{title}</h1>
            <span>{description}</span>
          </span>
        </header>
        <ContentSearch
          action={withLocalePrefix('/wiki', context)}
          defaultValue={query}
          label={t('filterWiki')}
          submitLabel={t('searchSubmit')}
        />
        <ReadingTools type="wiki" locale={context.locale} searching={Boolean(query)} />
        {query && documents.length > 0 ? (
          <div className="mt-4 flex justify-between gap-2 text-sm">
            <span>
              {documents.length === 50
                ? t('firstSearchResults', { count: documents.length })
                : t('searchResultCount', { count: documents.length })}
            </span>
            <Link className="text-primary" href={withLocalePrefix('/wiki', context)}>
              {t('blogIndex.clear')}
            </Link>
          </div>
        ) : null}
        <div className="wiki-document-list">
          {[...lockedGroups].map(([key, entries]) =>
            withTraffic(
              key,
              <LockedWikiDocument
                key={key}
                context={context}
                entries={entries}
                publicGroup={key === null ? undefined : linkedPublicGroups.get(key)}
                labels={lockedLabels}
              />,
            ),
          )}
          {[...linkedPublicGroups]
            .filter(([key]) => !lockedGroups.has(key))
            .map(([key, group]) =>
              withTraffic(
                key,
                <WikiDocumentCard
                  context={context}
                  defaultOpen={Boolean(query)}
                  group={group}
                  key={group.key}
                  labels={{
                    chapterCount: t('chapterCount', { count: group.chapters.length }),
                    collapse: t('wikiCollapse'),
                    expand: t('wikiExpand'),
                    overview: t('wikiOverview'),
                  }}
                  searchMatch={searchMatch}
                  fullOutline={t('fullOutline')}
                />,
              ),
            )}
          {groups.length === 0 && lockedEntries.length === 0 ? (
            <p className="rounded-xl border p-5 text-muted-foreground">{t('searchEmpty')}</p>
          ) : null}
        </div>
      </section>
    )
  }

  return (
    <BlogIndex
      context={context}
      documents={documents}
      lockedEntries={lockedEntries}
      query={query}
      total={allDocuments.length}
      searchResults={searchResults}
      trafficLabels={trafficLabels}
    />
  )
}

type TrafficLabels = Readonly<{
  averageTime: string
  bounceRate: string
  pageviews: string
  unavailable: string
  visits: string
}>

export function makeTrafficLabels(
  t: (
    key:
      | 'trafficAverageTime'
      | 'trafficBounceRate'
      | 'trafficPageviews'
      | 'trafficUnavailable'
      | 'trafficVisits',
  ) => string,
) {
  return {
    averageTime: t('trafficAverageTime'),
    bounceRate: t('trafficBounceRate'),
    pageviews: t('trafficPageviews'),
    unavailable: t('trafficUnavailable'),
    visits: t('trafficVisits'),
  } satisfies TrafficLabels
}

function ContentSearch({
  action,
  defaultValue,
  label,
  submitLabel,
}: Readonly<{
  action: string
  defaultValue: string | undefined
  label: string
  submitLabel: string
}>) {
  return (
    <search>
      <form action={action} className="mt-7 flex max-w-xl gap-3" method="get">
        <input
          aria-label={label}
          className="min-w-0 flex-1 rounded-xl border bg-background px-4 py-3"
          defaultValue={defaultValue}
          maxLength={200}
          name="q"
          placeholder={label}
          type="search"
        />
        <button
          aria-label={submitLabel}
          className="grid size-12 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground"
          type="submit"
        >
          <SearchIcon aria-hidden size={18} />
        </button>
      </form>
    </search>
  )
}
