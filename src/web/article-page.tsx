import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { ArticleReader } from '@/components/article-reader'
import { ContentLink } from '@/components/content-link'
import { MathStyles } from '@/components/deferred-content'
import { SaveArticle } from '@/components/reading-tools'
import { TrafficMetrics } from '@/components/traffic-metrics'
import { localizeContentText } from '@/i18n/content'
import { messagesForLocale } from '@/i18n/messages'
import { isProjectPreview } from '@/projects/contracts'
import { listCachedDocuments, readCachedDocument } from '@/server/cached-content'
import { readCachedArticleMarkdown } from '@/server/cached-markdown'
import { environment } from '@/server/environment'
import { listPrivateArticles, readPrivateArticle } from '@/server/private-articles'
import { renderArticleMarkdown } from '@/web/article-markdown'
import {
  documentSummary,
  groupWikiDocuments,
  orderedArticles,
  trafficPaths,
  wikiDocumentKey,
} from './content-compatibility'
import { makeTrafficLabels } from './content-list'
import { ProjectDetailFrame } from './project-pages'
import { ReadingNotes, RelatedReading } from './reading-panel'
import { type PublicRouteContext, withLocalePrefix } from './routes'
import { articleStructuredData, serializeStructuredData } from './seo'

function formatDate(date: Date | null) {
  return date?.toISOString().slice(0, 10)
}

export async function ArticlePage({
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
      {publicDocument && document.contentType !== 'project' ? (
        <SaveArticle
          reading={{ id: document.id, type: document.contentType, locale: context.locale }}
        />
      ) : null}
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
          copySection: t('copySection'),
          copyError: t('readerCopyError'),
          copyCode: t('copyCode'),
          extensions: messagesForLocale(context.locale).Markdown,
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
