import {
  ArrowRight,
  BookOpen,
  Bot,
  CheckCircle2,
  Cpu,
  Globe2,
  Monitor,
  Newspaper,
  NotebookPen,
  Search as SearchIcon,
  Smartphone,
} from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { NextIntlClientProvider } from 'next-intl'
import { getMessages, getTranslations } from 'next-intl/server'
import type { ReactNode } from 'react'
import { z } from 'zod'
import { wikiTrafficKey } from '@/analytics/list-traffic'
import { ArticleReader } from '@/components/article-reader'
import { BlogIndex, LockedBlogEntry } from '@/components/blog-index'
import { BookmarkWorkspace } from '@/components/bookmark-workspace'
import { CareerShell } from '@/components/career-shell'
import { ContentLink } from '@/components/content-link'
import { MathStyles, TechTracker } from '@/components/deferred-content'
import { LockedWikiDocument } from '@/components/locked-wiki-document'
import { MoreDirectory } from '@/components/more-directory'
import { MusicManagement } from '@/components/music-management'
import { MusicPage } from '@/components/music-page'
import { WeightTracker } from '@/components/personal/weight-tracker'
import { ReadingTools } from '@/components/reading-tools'
import { SiteShell } from '@/components/site-shell'
import { StatsDashboard } from '@/components/stats-dashboard'
import { ListCounts, ListTraffic, TrafficMetrics } from '@/components/traffic-metrics'
import { techFootprintPayloadSchema } from '@/control-plane/contracts'
import { contentTypeSchema } from '@/domain/persistence'
import { localizeContentText } from '@/i18n/content'
import type { AppLocale } from '@/i18n/locales'
import { emptyTechPayload } from '@/personal/contracts'
import { isProjectPreview } from '@/projects/contracts'
import { readCachedSearch } from '@/search/cache'
import { type SearchResult, searchQuerySchema } from '@/search/contracts'
import {
  listCachedDocuments,
  readCachedDocument,
  readCachedOwnerDataset,
} from '@/server/cached-content'
import { readCachedArticleMarkdown } from '@/server/cached-markdown'
import { environment } from '@/server/environment'
import { listPrivateArticles, readPrivateArticle } from '@/server/private-articles'
import {
  getPublicContentRepository,
  type LockedArticleIndexEntry,
  type PublicDocument,
  type PublicDocumentSummary,
} from '@/server/public-content'
import { renderArticleMarkdown } from '@/web/article-markdown'
import { ContactPage } from './contact-page'
import {
  compareDocumentDates,
  documentDate,
  documentSummary,
  groupWikiDocuments,
  orderedArticles,
  trafficPaths,
  type WikiDocumentGroup,
  wikiDocumentKey,
} from './content-compatibility'
import { ProjectDetailFrame, ProjectsPage } from './project-pages'
import { LibraryView, ReadingNotes, RelatedReading } from './reading-panel'
import {
  type PublicRouteContext,
  publicPath,
  type SpecialPageSlug,
  specialPageSlugSchema,
  withLocalePrefix,
} from './routes'
import { articleStructuredData, pageMetadata, serializeStructuredData } from './seo'
import {
  AboutInformationPage,
  CvInformationPage,
  FriendInformationPage,
  LogoInformationPage,
} from './special-information-pages'

function formatDate(date: Date | null) {
  return date?.toISOString().slice(0, 10)
}

function CardLink({
  context,
  document,
  searchMatch,
  showSummary = false,
}: Readonly<{
  context: PublicRouteContext
  document: PublicDocumentSummary
  searchMatch?: Readonly<{ label: string; snippet: string }> | undefined
  showSummary?: boolean
}>) {
  const summary = searchMatch?.snippet ?? (showSummary ? documentSummary(document) : undefined)
  return (
    <li>
      <ContentLink
        className="home-latest-blog-link"
        data-content-card={document.contentType}
        href={withLocalePrefix(document.routePath, context)}
      >
        <h3 title={localizeContentText(document.title, context.locale)}>
          {localizeContentText(document.title, context.locale)}
        </h3>
        {searchMatch ? (
          <span className="mt-2 block font-medium text-primary text-xs uppercase">
            {searchMatch.label}
          </span>
        ) : null}
        {documentDate(document) ? (
          <time className="home-latest-date">{documentDate(document)}</time>
        ) : null}
        {summary ? (
          <p className="mt-3 line-clamp-3 text-muted-foreground text-sm">
            {localizeContentText(summary, context.locale)}
          </p>
        ) : null}
        <ListCounts id={document.id} />
      </ContentLink>
    </li>
  )
}

type ContentSearchMatch = Readonly<{ label: string; snippet: string }>

function WikiDocumentCard({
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

const homeRecentLimit = 5

function wikiGroupsForList(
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

function compareWikiGroupDates(left: WikiDocumentGroup, right: WikiDocumentGroup) {
  return compareDocumentDates(
    left.index ?? left.chapters[0]?.document,
    right.index ?? right.chapters[0]?.document,
  )
}

async function HomePage({ context }: Readonly<{ context: PublicRouteContext }>) {
  const t = await getTranslations({ locale: context.locale, namespace: 'Web' })
  const publicContent = getPublicContentRepository()
  const [publicBlogs, publicWikis, privateBlogs, privateWikis] = await Promise.all([
    listCachedDocuments('blog', context.locale),
    listCachedDocuments('wiki', context.locale),
    listPrivateArticles('blog', context.locale),
    listPrivateArticles('wiki', context.locale),
  ])
  const [lockedBlogs, lockedWikis] = await Promise.all([
    privateBlogs === undefined ? publicContent.listLockedIndex('blog', context.locale) : [],
    privateWikis === undefined ? publicContent.listLockedIndex('wiki', context.locale) : [],
  ])
  const blogs = orderedArticles(publicBlogs, privateBlogs)
  const wikiGroups = groupWikiDocuments([...publicWikis, ...(privateWikis ?? [])])
  const { lockedGroups, linkedPublicGroups, withTraffic } = wikiGroupsForList(
    privateWikis ? wikiGroups.toSorted(compareWikiGroupDates) : wikiGroups,
    lockedWikis,
    privateWikis,
    makeTrafficLabels(t),
  )
  const pinnedWikiGroups = [...lockedGroups].slice(0, homeRecentLimit)
  const recentWikiGroups = [...linkedPublicGroups]
    .filter(([key]) => !lockedGroups.has(key))
    .slice(0, homeRecentLimit)
  const hint = t('privateArticleLogin')
  const actions = [
    { href: '/blog', icon: Newspaper, label: t('homepageActionBlog'), variant: 'blog' },
    { href: '/wiki', icon: BookOpen, label: t('homepageActionWiki'), variant: 'wiki' },
    { href: '/more', icon: ArrowRight, label: t('homepageActionMore'), variant: 'more' },
  ] as const
  const tags = [
    t('homepageTagTechnology'),
    t('homepageTagProjects'),
    t('homepageTagLearning'),
    t('homepageTagLife'),
  ]
  const focusAreas = [
    {
      icon: Cpu,
      summary: t('homepageFocusEmbeddedSummary'),
      title: t('homepageFocusEmbeddedTitle'),
    },
    {
      icon: Bot,
      summary: t('homepageFocusRoboticsSummary'),
      title: t('homepageFocusRoboticsTitle'),
    },
    {
      icon: Monitor,
      summary: t('homepageFocusToolsSummary'),
      title: t('homepageFocusToolsTitle'),
    },
    {
      icon: Globe2,
      summary: t('homepageFocusWebSummary'),
      title: t('homepageFocusWebTitle'),
    },
    {
      icon: Smartphone,
      summary: t('homepageFocusMobileSummary'),
      title: t('homepageFocusMobileTitle'),
    },
    {
      icon: NotebookPen,
      summary: t('homepageFocusNotesSummary'),
      title: t('homepageFocusNotesTitle'),
    },
  ] as const
  return (
    <div className="home-page">
      <section className="home-hero">
        <div>
          <p className="home-kicker">{t('homepageEyebrow')}</p>
          <h1>{t('homepageTitle')}</h1>
          <p className="home-summary">{t('homepageDescription')}</p>
          <div className="home-actions">
            {actions.map(({ href, icon: Icon, label, variant }) => (
              <Link data-home-action={variant} href={withLocalePrefix(href, context)} key={href}>
                <Icon aria-hidden size={17} />
                <span>{label}</span>
              </Link>
            ))}
          </div>
          <ul className="home-tags">
            {tags.map((tag) => (
              <li key={tag}>
                <CheckCircle2 aria-hidden size={14} />
                {tag}
              </li>
            ))}
          </ul>
        </div>
        <div aria-hidden className="home-orbit">
          <span>
            <Bot size={18} />
          </span>
          <span>
            <Cpu size={18} />
          </span>
          <span>
            <BookOpen size={18} />
          </span>
          <span>
            <Globe2 size={18} />
          </span>
          <strong>
            <NotebookPen size={32} />
          </strong>
        </div>
      </section>
      <section className="home-focus" aria-labelledby="home-focus-title">
        <header>
          <p>{t('homepageFocusEyebrow')}</p>
          <h2 id="home-focus-title">{t('homepageFocusTitle')}</h2>
          <span>{t('homepageFocusDescription')}</span>
        </header>
        <div>
          {focusAreas.map(({ icon: Icon, summary, title }) => (
            <article key={title}>
              <span aria-hidden>
                <Icon size={21} />
              </span>
              <h3>{title}</h3>
              <p>{summary}</p>
            </article>
          ))}
        </div>
      </section>
      <div className="home-latest-grid">
        <section className="home-latest-panel">
          <div className="home-panel-heading">
            <h2>
              <Newspaper aria-hidden size={20} />
              {t('latestBlog')}
            </h2>
            <Link href={withLocalePrefix('/blog', context)}>
              {t('viewAll')}
              <ArrowRight aria-hidden size={15} />
            </Link>
          </div>
          {blogs.length || lockedBlogs.length ? (
            <ListTraffic
              home
              labels={makeTrafficLabels(t)}
              query={privateBlogs?.length ? { blog: true, includePrivate: true } : { blog: true }}
            >
              {lockedBlogs.slice(0, homeRecentLimit).map((entry) => (
                <LockedBlogEntry
                  context={context}
                  entry={entry}
                  heading="h3"
                  hint={hint}
                  key={JSON.stringify([entry.date, entry.title, entry.canonicalTitle])}
                />
              ))}
              {blogs.slice(0, homeRecentLimit).map((document) => (
                <CardLink context={context} document={document} key={document.id} />
              ))}
            </ListTraffic>
          ) : (
            <p className="rounded-xl border p-5 text-muted-foreground">{t('emptyContent')}</p>
          )}
        </section>
        <section className="home-latest-panel">
          <div className="home-panel-heading">
            <h2>
              <BookOpen aria-hidden size={20} />
              {t('latestWiki')}
            </h2>
            <Link href={withLocalePrefix('/wiki', context)}>
              {t('viewAll')}
              <ArrowRight aria-hidden size={15} />
            </Link>
          </div>
          {recentWikiGroups.length || pinnedWikiGroups.length ? (
            <div className="home-latest-items">
              {pinnedWikiGroups.map(([key, entries]) =>
                withTraffic(
                  key,
                  <LockedWikiDocument
                    context={context}
                    entries={entries}
                    key={key}
                    labels={{
                      hint,
                      expand: t('wikiExpand'),
                      collapse: t('wikiCollapse'),
                      overview: t('wikiOverview'),
                      chapterCount: (count) => t('chapterCount', { count }),
                    }}
                    publicGroup={key === null ? undefined : linkedPublicGroups.get(key)}
                    variant="home"
                  />,
                ),
              )}
              {recentWikiGroups.map(([key, group]) =>
                withTraffic(
                  key,
                  <WikiDocumentCard
                    context={context}
                    group={group}
                    key={group.key}
                    labels={{
                      chapterCount: t('chapterCount', { count: group.chapters.length }),
                      collapse: t('wikiCollapse'),
                      expand: t('wikiExpand'),
                      overview: t('wikiOverview'),
                    }}
                    variant="home"
                  />,
                ),
              )}
            </div>
          ) : (
            <p className="rounded-xl border p-5 text-muted-foreground">{t('emptyContent')}</p>
          )}
        </section>
      </div>
    </div>
  )
}

async function ContentList({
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

function makeTrafficLabels(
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

async function SearchPage({
  context,
  queryInput,
  typeInput,
  topic,
  view,
}: Readonly<{
  view: string | undefined
  topic: string | undefined
  context: PublicRouteContext
  queryInput: string | undefined
  typeInput: string | undefined
}>) {
  const t = await getTranslations({ locale: context.locale, namespace: 'Web' })
  const parsedQuery = searchQuerySchema.safeParse(queryInput)
  const query = parsedQuery.success ? parsedQuery.data : undefined
  const parsedType = contentTypeSchema.safeParse(typeInput)
  const contentType = parsedType.success ? parsedType.data : undefined
  const results = query
    ? await readCachedSearch({
        ...(contentType ? { contentType } : {}),
        limit: 20,
        locale: context.locale,
        query,
      })
    : undefined
  const matchedContextLabels = {
    body: t('searchMatchBody'),
    heading: t('searchMatchHeading'),
    metadata: t('searchMatchMetadata'),
    title: t('searchMatchTitle'),
  } as const

  return (
    <section>
      <h1 className="font-bold text-4xl">{t('searchTitle')}</h1>
      <p className="mt-3 max-w-3xl text-muted-foreground">{t('searchDescription')}</p>
      <search>
        <form
          action={withLocalePrefix('/search', context)}
          className="mt-8 flex max-w-3xl flex-wrap gap-3"
          method="get"
        >
          <input
            aria-label={t('searchPlaceholder')}
            className="w-full min-w-0 rounded-xl border bg-background px-4 py-3 sm:flex-1"
            defaultValue={query}
            maxLength={200}
            name="q"
            placeholder={t('searchPlaceholder')}
            required
            type="search"
          />
          <select
            aria-label={t('searchType')}
            className="min-w-0 flex-1 rounded-xl border bg-background px-4 py-3 sm:flex-none"
            defaultValue={contentType ?? ''}
            name="type"
          >
            <option value="">{t('searchTypeAll')}</option>
            <option value="blog">{t('blog')}</option>
            <option value="wiki">{t('wiki')}</option>
            <option value="project">{t('project')}</option>
          </select>
          <button
            className="inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-3 font-medium text-primary-foreground"
            type="submit"
          >
            <SearchIcon aria-hidden="true" size={17} />
            {t('searchSubmit')}
          </button>
        </form>
      </search>
      {results === undefined ? (
        <>
          <nav className="mt-5 flex gap-5 text-sm text-primary">
            {(['graph', 'timeline'] as const).map((key) => (
              <Link
                className="hover:underline aria-current:font-bold"
                key={key}
                aria-current={view === key ? 'page' : undefined}
                href={withLocalePrefix('/search', context) + '?view=' + key}
              >
                {t(key)}
              </Link>
            ))}
          </nav>
          {view === 'graph' || view === 'timeline' ? (
            <LibraryView topic={topic} context={context} graph={view === 'graph'} />
          ) : (
            <p className="mt-8 text-muted-foreground">{t('searchPrompt')}</p>
          )}
        </>
      ) : results.length === 0 ? (
        <p className="mt-8 rounded-xl border p-5 text-muted-foreground">{t('searchEmpty')}</p>
      ) : (
        <div className="mt-9" data-search-results>
          <p className="mb-4 text-muted-foreground text-sm">
            {t('searchResultCount', { count: results.length })}
          </p>
          <ol className="grid gap-4">
            {results.map((result) => (
              <li
                className="rounded-2xl border bg-card p-5"
                key={`${result.locale}:${result.route}`}
              >
                <div className="flex flex-wrap gap-3 text-muted-foreground text-xs uppercase">
                  <span>{t(result.contentType)}</span>
                  <span>{matchedContextLabels[result.matchedContext]}</span>
                </div>
                <h2 className="mt-2 font-semibold text-xl">
                  <Link className="hover:text-primary" href={result.route}>
                    {result.title}
                  </Link>
                </h2>
                <p className="mt-3 text-muted-foreground">{result.snippet}</p>
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  )
}

async function ArticlePage({
  context,
  path,
}: Readonly<{ context: PublicRouteContext; path: string }>) {
  const t = await getTranslations({ locale: context.locale, namespace: 'Web' })
  const publicDocument = await readCachedDocument(path, context.locale)
  const document = publicDocument ?? (await readPrivateArticle(path, context.locale))
  if (!document || isProjectPreview(document.rawFrontmatter)) notFound()
  const [publicDocuments, privateDocuments, rendered] = await Promise.all([
    listCachedDocuments(document.contentType, context.locale),
    document.contentType === 'project'
      ? []
      : listPrivateArticles(document.contentType, context.locale),
    publicDocument
      ? readCachedArticleMarkdown(publicDocument, context.locale)
      : renderArticleMarkdown(document, context.locale),
  ])
  const articles =
    document.contentType === 'blog'
      ? orderedArticles(publicDocuments, privateDocuments)
      : [...publicDocuments, ...(privateDocuments ?? [])]
  const all = articles.filter((candidate) => !isProjectPreview(candidate.rawFrontmatter))
  const currentWikiGroup =
    document.contentType === 'wiki'
      ? groupWikiDocuments(all).find((group) => group.key === wikiDocumentKey(document))
      : undefined
  const navigation =
    document.contentType === 'wiki' && currentWikiGroup
      ? [
          ...(currentWikiGroup.index ? [currentWikiGroup.index] : []),
          ...currentWikiGroup.chapters.map((entry) => entry.document),
        ]
      : all
  const index = navigation.findIndex((candidate) => candidate.id === document.id)
  const previous = index > 0 ? navigation[index - 1] : undefined
  const next = index >= 0 ? navigation[index + 1] : undefined
  const localizedTitle = localizeContentText(document.title, context.locale)
  const presentationState = document.contentLocaleState
  const trafficLabels = makeTrafficLabels(t)

  const wikiNavigation =
    document.contentType === 'wiki'
      ? navigation.map((candidate, navigationIndex) => {
          const numbered = currentWikiGroup?.chapters.find(
            (entry) => entry.document.id === candidate.id,
          )
          return {
            ...(numbered?.chapter ? { chapter: numbered.chapter } : {}),
            current: candidate.id === document.id,
            depth: numbered?.chapterDepth ?? 0,
            href: withLocalePrefix(candidate.routePath, context),
            title: localizeContentText(candidate.title, context.locale),
            navigationIndex,
          }
        })
      : []

  const article = (
    <article className="mx-auto max-w-[100rem]" data-article-type={document.contentType}>
      {publicDocument ? (
        <script
          type="application/ld+json"
          // biome-ignore lint/security/noDangerouslySetInnerHtml: JSON is escaped to prevent closing the script element.
          dangerouslySetInnerHTML={{
            __html: serializeStructuredData(
              articleStructuredData(
                environment.siteBaseUrl,
                document,
                context.locale,
                localizedTitle,
                localizeContentText(documentSummary(document) ?? document.title, context.locale),
              ),
            ),
          }}
        />
      ) : null}
      <header className="article-hero">
        <p className="font-medium text-primary text-sm uppercase">{t(document.contentType)}</p>
        <h1 className="mt-3 font-bold text-4xl tracking-tight sm:text-5xl">{localizedTitle}</h1>
        <div className="mt-4 flex flex-wrap gap-4 text-muted-foreground text-sm">
          {document.sourceUpdatedAt ? (
            <time>{t('updatedAt', { date: formatDate(document.sourceUpdatedAt) ?? '' })}</time>
          ) : null}
          <span>{t('readingTime', { minutes: rendered.readingMinutes })}</span>
        </div>
        {document.contentType !== 'project' ? (
          <ReadingNotes context={context} document={document} />
        ) : null}
        {presentationState === 'source' || presentationState === 'translated' ? null : (
          <p
            className="mt-4 rounded-lg border bg-muted/40 px-3 py-2 text-muted-foreground text-sm"
            data-content-locale={context.locale}
            data-content-locale-state={presentationState}
          >
            {presentationState === 'converted'
              ? t('contentStateConverted')
              : presentationState === 'mixed'
                ? t('contentStateMixed', { count: document.fallbackSegmentCount })
                : t('contentStateFallback')}
          </p>
        )}
        <TrafficMetrics
          labels={trafficLabels}
          paths={trafficPaths(document.routePath)}
          variant="detail"
        />
      </header>
      {rendered.html.includes('class="katex') ? <MathStyles /> : null}
      <ArticleReader
        {...(publicDocument && document.contentType !== 'project'
          ? { reading: { id: document.id, type: document.contentType, locale: context.locale } }
          : {})}
        documentNavigation={wikiNavigation}
        headings={rendered.headings}
        html={rendered.html}
        labels={{
          close: t('close'),
          codeCopied: t('codeCopied'),
          copyCode: t('copyCode'),
          documentNavigation: t('documentNavigation'),
          jumpChapter: t('jumpChapter'),
          noChapter: t('noChapter'),
          imagePreview: t('imagePreview'),
          tableOfContents: t('tableOfContents'),
        }}
      />
      {publicDocument && document.contentType !== 'project' ? (
        <RelatedReading context={context} document={document} />
      ) : null}
      <nav className="mt-12 grid gap-3 border-t pt-6 sm:grid-cols-2">
        {previous ? (
          <ContentLink
            className="rounded-xl border p-4 hover:border-primary"
            href={withLocalePrefix(previous.routePath, context)}
          >
            <span className="block text-muted-foreground text-sm">{t('previous')}</span>
            {localizeContentText(previous.title, context.locale)}
          </ContentLink>
        ) : (
          <span />
        )}
        {next ? (
          <ContentLink
            className="rounded-xl border p-4 text-right hover:border-primary"
            href={withLocalePrefix(next.routePath, context)}
          >
            <span className="block text-muted-foreground text-sm">{t('next')}</span>
            {localizeContentText(next.title, context.locale)}
          </ContentLink>
        ) : null}
      </nav>
    </article>
  )
  return document.contentType === 'project' ? (
    <ProjectDetailFrame context={context} document={document}>
      {article}
    </ProjectDetailFrame>
  ) : (
    article
  )
}

async function SpecialPage({
  context,
  slug,
}: Readonly<{ context: PublicRouteContext; slug: SpecialPageSlug }>) {
  switch (slug) {
    case 'contact':
      return <ContactPage locale={context.locale} />
    case 'about':
      return <AboutInformationPage context={context} />
    case 'cv':
      return (
        <CvInformationPage
          context={context}
          projects={await listCachedDocuments('project', context.locale)}
        />
      )
    case 'projects':
      return (
        <ProjectsPage
          context={context}
          documents={await listCachedDocuments('project', context.locale)}
        />
      )
    case 'friend':
      return <FriendInformationPage locale={context.locale} />
    case 'more':
      return <MoreDirectory />
    case 'mylogo':
      return <LogoInformationPage context={context} />
    case 'music':
      return <MusicPage />
    case 'start':
      return <BookmarkWorkspace homeHref={withLocalePrefix('/', context)} />
    case 'stats': {
      return <StatsDashboard />
    }
    case 'tech-footprint': {
      const dataset = await readCachedOwnerDataset('tech_footprint')
      return (
        <TechTracker
          initial={{
            payload: dataset ? techFootprintPayloadSchema.parse(dataset.payload) : emptyTechPayload,
            revision: dataset?.revision ?? 0,
          }}
        />
      )
    }
    case 'health': {
      const { Health, HealthActivity, Weight } = await getMessages({ locale: context.locale })
      return (
        <NextIntlClientProvider messages={{ Health, HealthActivity, Weight }}>
          <WeightTracker />
        </NextIntlClientProvider>
      )
    }
  }
}

export async function renderPublicPage(
  segments: readonly string[],
  context: PublicRouteContext,
  searchParameters: Readonly<Record<string, string | string[] | undefined>> = {},
) {
  const path = publicPath(segments)
  const query = typeof searchParameters.q === 'string' ? searchParameters.q : undefined
  const type = typeof searchParameters.type === 'string' ? searchParameters.type : undefined
  let page: ReactNode
  if (path === '/music/manage') page = <MusicManagement />
  else if (path === '/') page = <HomePage context={context} />
  else if (path === '/blog')
    page = <ContentList contentType="blog" context={context} queryInput={query} />
  else if (path === '/wiki')
    page = <ContentList contentType="wiki" context={context} queryInput={query} />
  else if (path === '/search')
    page = (
      <SearchPage
        topic={typeof searchParameters.topic === 'string' ? searchParameters.topic : undefined}
        view={typeof searchParameters.view === 'string' ? searchParameters.view : undefined}
        context={context}
        queryInput={query}
        typeInput={type}
      />
    )
  else if (path.startsWith('/blog/') || path.startsWith('/wiki/') || path.startsWith('/projects/'))
    page = <ArticlePage context={context} path={path} />
  else {
    const special = specialPageSlugSchema.safeParse(segments.length === 1 ? segments[0] : undefined)
    if (!special.success) notFound()
    page = <SpecialPage context={context} slug={special.data} />
  }
  const scopes: Record<string, readonly string[]> = {
    '/start': ['start', 'startDefaults'],
    '/stats': ['stats'],
    '/more': ['moreDirectory'],
    '/music': ['music', 'musicManage'],
    '/music/manage': ['musicManage'],
  }
  const keys = scopes[path]
  if (keys || path === '/tech-footprint') {
    const { Web, Tech, TechEdit, Roadmap, Personal } = await getMessages({ locale: context.locale })
    const subset = keys
      ? { Web: Object.fromEntries(Object.entries(Web).filter(([key]) => keys.includes(key))) }
      : { Tech, TechEdit, Roadmap, Personal }
    page = <NextIntlClientProvider messages={subset}>{page}</NextIntlClientProvider>
  }
  if (path === '/start') return page
  if (
    path === '/cv' ||
    path === '/contact' ||
    path === '/projects' ||
    path.startsWith('/projects/')
  ) {
    return (
      <CareerShell context={context} logicalPath={path}>
        {page}
      </CareerShell>
    )
  }
  return (
    <SiteShell context={context} logicalPath={path}>
      {page}
    </SiteShell>
  )
}

export async function publicPageMetadata(
  segments: readonly string[],
  locale: AppLocale,
  searchParameters: Readonly<Record<string, string | string[] | undefined>> = {},
): Promise<Metadata> {
  const t = await getTranslations({ locale, namespace: 'Web' })
  const path = publicPath(segments)
  const metadata = (title: string, description: string, document?: PublicDocument) =>
    pageMetadata({
      base: environment.siteBaseUrl,
      path: document?.routePath ?? path,
      locale,
      title,
      description,
      siteName: t('siteName'),
      noIndex:
        path === '/search' ||
        path === '/music/manage' ||
        ((path === '/blog' || path === '/wiki') && searchParameters.q !== undefined),
      ...(document ? { document } : {}),
    })
  if (path.startsWith('/blog/') || path.startsWith('/wiki/') || path.startsWith('/projects/')) {
    const document = await readCachedDocument(path, locale)
    if (!document || isProjectPreview(document.rawFrontmatter))
      return { title: t('notFoundTitle'), robots: { index: false, follow: true } }
    const sourceDescription = documentSummary(document) ?? document.title
    const description = localizeContentText(sourceDescription, locale)
    const title = localizeContentText(document.title, locale)
    return metadata(title, description, document)
  }
  if (path === '/') return metadata(t('metadataTitle'), t('metadataDescription'))
  if (path === '/blog') return metadata(t('blogTitle'), t('blogIndex.description'))
  if (path === '/wiki') return metadata(t('wikiTitle'), t('wikiDescription'))
  if (path === '/search') return metadata(t('searchTitle'), t('searchDescription'))
  if (path === '/music/manage')
    return metadata(t('musicManage.title'), t('musicManage.description'))
  const special = specialPageSlugSchema.safeParse(segments.length === 1 ? segments[0] : undefined)
  if (special.success) {
    switch (special.data) {
      case 'contact':
        return metadata(t('portfolio.contact'), t('portfolio.contactIntro'))
      case 'about':
        return metadata(t('special.aboutTitle'), t('special.aboutDescription'))
      case 'cv':
        return metadata(t('special.cvTitle'), t('special.cvDescription'))
      case 'projects':
        return metadata(t('special.projectsTitle'), t('special.projectsDescription'))
      case 'friend':
        return metadata(t('special.friendTitle'), t('special.friendDescription'))
      case 'more':
        return metadata(t('special.moreTitle'), t('special.moreDescription'))
      case 'music':
        return metadata(t('special.musicTitle'), t('special.musicDescription'))
      case 'mylogo':
        return metadata(t('special.mylogoTitle'), t('special.mylogoDescription'))
      case 'start':
        return metadata(t('special.startTitle'), t('special.startDescription'))
      case 'stats':
        return metadata(t('special.statsTitle'), t('special.statsDescription'))
      case 'tech-footprint':
        return metadata(t('special.techTitle'), t('special.techDescription'))
      case 'health':
        return metadata(t('special.weightTitle'), t('special.weightDescription'))
    }
  }
  return { title: t('notFoundTitle'), robots: { index: false, follow: true } }
}
