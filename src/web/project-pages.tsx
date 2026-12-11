import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import type { ReactNode } from 'react'
import { localizeContentText } from '@/i18n/content'
import { orderedProjects, projectMetadata, projectPeriod } from '@/projects/catalog'
import { isProjectPreview, type ProjectMetadata, projectPreviewAnchor } from '@/projects/contracts'
import type { PublicDocument, PublicDocumentSummary } from '@/server/public-content'
import { documentDate, documentSummary } from './content-compatibility'
import { type PublicRouteContext, withLocalePrefix } from './routes'

type PortfolioTranslations = Awaited<ReturnType<typeof getTranslations<'Web.portfolio'>>>

function ProjectResources({
  metadata,
  t,
}: Readonly<{ metadata: ProjectMetadata; t: PortfolioTranslations }>) {
  const resources = (['code', 'demo', 'video'] as const).filter((key) => metadata[key])
  if (resources.length === 0) return null
  return (
    <div className="project-resources">
      {resources.map((key) => (
        <a href={metadata[key]} key={key} rel="noreferrer" target="_blank">
          {t(key)}
        </a>
      ))}
    </div>
  )
}

function ProjectTiming({
  context,
  document,
  t,
}: Readonly<{
  context: PublicRouteContext
  document: PublicDocumentSummary
  t: PortfolioTranslations
}>) {
  const period = projectPeriod(document)
  const authoredDate = period === undefined ? documentDate(document) : undefined
  const formatMonth = (yearMonth: string) =>
    new Intl.DateTimeFormat(context.locale, {
      month: 'long',
      timeZone: 'UTC',
      year: 'numeric',
    }).format(new Date(`${yearMonth}-01T00:00:00Z`))
  const periodText =
    period === undefined
      ? undefined
      : t('period', {
          start: formatMonth(period.slice(0, 7)),
          end: period.endsWith('/present') ? t('present') : formatMonth(period.slice(8)),
        })
  return (
    <div className="project-meta">
      {periodText ? <span>{periodText}</span> : null}
      {authoredDate ? <time dateTime={authoredDate}>{authoredDate}</time> : null}
      <span>{t(`status.${projectMetadata(document).status}`)}</span>
    </div>
  )
}

export async function ProjectEntries({
  context,
  documents,
  compact = false,
}: Readonly<{
  context: PublicRouteContext
  documents: readonly PublicDocumentSummary[]
  compact?: boolean
}>) {
  const t = await getTranslations({ locale: context.locale, namespace: 'Web.portfolio' })
  return (
    <ul className={compact ? 'cv-projects' : 'project-grid'}>
      {documents.map((document) => {
        const meta = projectMetadata(document)
        const title = localizeContentText(document.title, context.locale)
        const preview = isProjectPreview(document.rawFrontmatter)
        const className = compact ? 'cv-project' : 'project-card'
        const href = withLocalePrefix(document.routePath, context)
        const content = (
          <>
            {meta.cover ? (
              <div className="project-cover">
                {/* biome-ignore lint/performance/noImgElement: author-owned HTTPS project media is validated at ingestion. */}
                <img alt="" src={meta.cover} loading="lazy" />
              </div>
            ) : null}
            <div className="project-card-copy">
              <h3>{compact || preview ? title : <Link href={href}>{title}</Link>}</h3>
              <ProjectTiming context={context} document={document} t={t} />
              {!compact ? <ProjectResources metadata={meta} t={t} /> : null}
              <p>{localizeContentText(documentSummary(document) ?? '', context.locale)}</p>
              {meta.tags.length > 0 ? (
                <ul className="project-tags" aria-label={t('technologies')}>
                  {meta.tags.map((tag) => (
                    <li key={tag}>{tag}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          </>
        )
        return (
          <li
            key={document.id}
            id={preview && !compact ? projectPreviewAnchor(document.routePath) : undefined}
          >
            {compact && !preview ? (
              <Link className={className} href={href}>
                {content}
              </Link>
            ) : (
              <article className={className}>{content}</article>
            )}
          </li>
        )
      })}
    </ul>
  )
}

export async function ProjectsPage({
  context,
  documents,
}: Readonly<{ context: PublicRouteContext; documents: readonly PublicDocumentSummary[] }>) {
  const t = await getTranslations({ locale: context.locale, namespace: 'Web.portfolio' })
  return (
    <div className="projects-page">
      <header className="projects-header">
        <div>
          <h1>{t('title')}</h1>
          <p className="projects-intro">{t('intro')}</p>
        </div>
        <Link className="project-cv-link" href={withLocalePrefix('/cv', context)}>
          {t('viewCv')}
        </Link>
      </header>
      {documents.length > 0 ? (
        <section aria-label={t('allProjects')}>
          {await ProjectEntries({ context, documents: orderedProjects(documents) })}
        </section>
      ) : (
        <section className="projects-empty">
          <h2>{t('emptyTitle')}</h2>
          <p>{t('emptyBody')}</p>
          <Link href={withLocalePrefix('/cv', context)}>{t('viewCv')} →</Link>
        </section>
      )}
    </div>
  )
}

export async function ProjectDetailFrame({
  context,
  document,
  children,
}: Readonly<{ context: PublicRouteContext; document: PublicDocument; children: ReactNode }>) {
  const t = await getTranslations({ locale: context.locale, namespace: 'Web.portfolio' })
  const meta = projectMetadata(document)
  return (
    <div className="project-detail">
      <nav className="project-breadcrumb" aria-label={t('navigation')}>
        <Link href={withLocalePrefix('/projects', context)}>{t('backProjects')}</Link>
        <Link href={withLocalePrefix('/cv', context)}>{t('viewCv')}</Link>
      </nav>
      {meta.cover ? (
        <div className="project-detail-cover">
          {/* biome-ignore lint/performance/noImgElement: author-owned HTTPS project media is validated at ingestion. */}
          <img alt={localizeContentText(document.title, context.locale)} src={meta.cover} />
        </div>
      ) : null}
      <div className="project-detail-meta">
        <ProjectTiming context={context} document={document} t={t} />
        <ul className="project-tags" aria-label={t('technologies')}>
          {meta.tags.map((tag) => (
            <li key={tag}>{tag}</li>
          ))}
        </ul>
        <ProjectResources metadata={meta} t={t} />
      </div>
      {children}
    </div>
  )
}
