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
  Smartphone,
} from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { NextIntlClientProvider } from 'next-intl'
import { getMessages, getTranslations } from 'next-intl/server'
import type { ReactNode } from 'react'
import { LockedBlogEntry } from '@/components/blog-index'
import { CareerShell } from '@/components/career-shell'
import { ContentLink } from '@/components/content-link'
import {
  BookmarkWorkspace,
  MoreDirectory,
  MusicManagement,
  MusicPage,
  StatsDashboard,
  TechTracker,
  WeightTracker,
} from '@/components/deferred-content'
import { LockedWikiDocument } from '@/components/locked-wiki-document'
import { SiteShell } from '@/components/site-shell'
import { ListCounts, ListTraffic } from '@/components/traffic-metrics'
import { techFootprintPayloadSchema } from '@/control-plane/contracts'
import { localizeContentText } from '@/i18n/content'
import type { AppLocale } from '@/i18n/locales'
import { emptyTechPayload } from '@/personal/contracts'
import { isProjectPreview } from '@/projects/contracts'
import {
  listCachedDocuments,
  readCachedDocument,
  readCachedOwnerDataset,
} from '@/server/cached-content'
import { environment } from '@/server/environment'
import { listPrivateArticles } from '@/server/private-articles'
import {
  getPublicContentRepository,
  type PublicDocument,
  type PublicDocumentSummary,
} from '@/server/public-content'
import { ArticlePage } from './article-page'
import { ContactPage } from './contact-page'
import {
  documentDate,
  documentSummary,
  groupWikiDocuments,
  orderedArticles,
} from './content-compatibility'
import {
  ContentList,
  compareWikiGroupDates,
  makeTrafficLabels,
  WikiDocumentCard,
  wikiGroupsForList,
} from './content-list'
import { ProjectsPage } from './project-pages'
import {
  type PublicRouteContext,
  publicPath,
  type SpecialPageSlug,
  specialPageSlugSchema,
  withLocalePrefix,
} from './routes'
import { SearchPage } from './search-page'
import { pageMetadata } from './seo'
import {
  AboutInformationPage,
  CvInformationPage,
  FriendInformationPage,
  LogoInformationPage,
} from './special-information-pages'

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

const homeRecentLimit = 5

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
        pageInput={searchParameters.page}
        shared={typeof searchParameters.shared === 'string' ? searchParameters.shared : undefined}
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
