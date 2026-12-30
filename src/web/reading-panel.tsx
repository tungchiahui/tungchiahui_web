import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import { ContentLink } from '@/components/content-link'
import { localizeContentText } from '@/i18n/content'
import { listCachedDocuments } from '@/server/cached-content'
import type { PublicDocumentSummary as Doc } from '@/server/public-content'
import { documentDate, groupWikiDocuments } from './content-compatibility'
import {
  discoverable,
  needsReview,
  readingMetadata,
  relatedDocuments,
  timelineDate,
  topics,
} from './reading'
import { type PublicRouteContext, withLocalePrefix } from './routes'

type Props = { context: PublicRouteContext; document: Doc }

export async function ReadingNotes({ context, document }: Props) {
  const t = await getTranslations({ locale: context.locale, namespace: 'Web' })
  const { environment, verified } = readingMetadata(document)
  const stale =
    (document.contentType === 'wiki' || verified || environment?.length || topics(document).size) &&
    needsReview(verified ?? documentDate(document))
  if (!environment?.length && !verified && !stale) return null
  return (
    <div className="mt-4 grid gap-2 text-sm">
      {environment?.length ? (
        <div className="flex flex-wrap items-center gap-2">
          <span>{t('environment')}</span>
          {environment.map((label) => (
            <span
              className="max-w-full rounded-md border bg-card px-2 py-1 wrap-anywhere"
              key={label}
            >
              {label}
            </span>
          ))}
        </div>
      ) : null}
      {verified ? <span>{t('verified', { date: verified })}</span> : null}
      {stale ? (
        <p className="border-primary border-s-2 ps-3 text-muted-foreground">{t('outdated')}</p>
      ) : null}
    </div>
  )
}

async function library(context: PublicRouteContext) {
  const lists = await Promise.all(
    (['blog', 'wiki', 'project'] as const).map((type) => listCachedDocuments(type, context.locale)),
  )
  return lists.flat().filter(discoverable)
}

export async function RelatedReading({ context, document }: Props) {
  const t = await getTranslations({ locale: context.locale, namespace: 'Web' })
  const matches = relatedDocuments(document, await library(context))
  const selected = matches.filter((item, index) => index < 5 || item.reference || item.backlink)
  if (!selected.length) return null
  return (
    <section className="mx-auto mt-10 max-w-4xl border-t pt-6">
      <h2 className="font-bold text-xl">{t('related')}</h2>
      <ul className="mt-3 grid gap-2">
        {selected.map(({ doc, shared, reference, backlink }) => (
          <li key={doc.id}>
            <ContentLink
              href={withLocalePrefix(doc.routePath, context)}
              className="block rounded-lg p-2 hover:bg-muted"
            >
              <span className="me-3 text-primary text-sm">{t(doc.contentType)}</span>
              {localizeContentText(doc.title, context.locale)}
              <span className="mt-1 block text-xs text-muted-foreground">
                {[
                  reference ? t('reference') : '',
                  backlink ? t('backlink') : '',
                  ...shared.slice(0, 3).map((label) => localizeContentText(label, context.locale)),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </ContentLink>
          </li>
        ))}
      </ul>
    </section>
  )
}

export async function LibraryView({
  context,
  graph,
  filter,
  shared,
  topic,
}: {
  topic: string | undefined
  context: PublicRouteContext
  filter: Doc['contentType'] | undefined
  shared: string | undefined
  graph: boolean
}) {
  const t = await getTranslations({ locale: context.locale, namespace: 'Web' })
  const docs = (await library(context))
    .filter((doc) => !filter || doc.contentType === filter)
    .sort((a, b) => (timelineDate(b) ?? '').localeCompare(timelineDate(a) ?? ''))
  const row = (doc: Doc) => (
    <li
      key={doc.id}
      className="relative ms-2 border-s py-2 ps-5 before:absolute before:top-4 before:-start-1 before:size-2 before:rounded-full before:bg-primary"
    >
      <ContentLink
        href={withLocalePrefix(doc.routePath, context)}
        className="block hover:text-primary"
      >
        <span className="me-3 inline-flex gap-2 text-muted-foreground text-xs">
          <time>{timelineDate(doc)}</time>
          {t(doc.contentType)}
        </span>
        {localizeContentText(doc.title, context.locale)}
      </ContentLink>
    </li>
  )
  const branches = new Map<string, { label: string; items: Doc[] }>()
  const labels = new Map<Doc, Map<string, string>>()
  for (const doc of docs) {
    const parsed = topics(doc)
    labels.set(doc, parsed)
    for (const [key, label] of parsed) {
      const branch = branches.get(key) ?? { label, items: [] }
      branch.items.push(doc)
      branches.set(key, branch)
    }
  }
  const sorted = Array.from(branches).sort((a, b) => b[1].items.length - a[1].items.length)
  const key = graph ? topic || sorted[0]?.[0] : topic && branches.has(topic) ? topic : undefined
  const active = key ? branches.get(key) : undefined
  const href = (view: 'timeline' | 'graph', value?: string, other?: string, type = filter) =>
    withLocalePrefix('/search', context) +
    '?' +
    new URLSearchParams({
      view,
      ...(type ? { type } : {}),
      ...(other ? { shared: other } : {}),
      ...(value ? { topic: value } : {}),
    })
  if (!graph)
    return (
      <section className="mt-8 max-w-3xl">
        <h2 className="mb-4 font-bold text-xl">{t('timeline')}</h2>
        {active ? (
          <Link className="text-primary" href={href('graph', key)}>
            {localizeContentText(active.label, context.locale)} · {t('graph')}
          </Link>
        ) : null}
        <ol>{(active?.items ?? docs).map(row)}</ol>
      </section>
    )
  const types = (
    <nav className="my-4 flex flex-wrap gap-4 text-sm" aria-label={t('searchType')}>
      {(['all', 'blog', 'wiki', 'project'] as const).map((type) => (
        <ContentLink
          key={type}
          className="aria-current:font-semibold hover:underline"
          aria-current={(filter ?? 'all') === type ? 'page' : undefined}
          href={
            withLocalePrefix('/search', context) +
            '?' +
            new URLSearchParams({
              view: 'graph',
              ...(key ? { topic: key } : {}),
              ...(shared ? { shared } : {}),
              ...(type === 'all' ? {} : { type }),
            })
          }
        >
          {t(type === 'all' ? 'searchTypeAll' : type)}
        </ContentLink>
      ))}
    </nav>
  )
  const emptyGraph = (
    <>
      {types}
      <p className="mt-6">{t('searchEmpty')}</p>
      <ContentLink
        className="text-primary"
        href={withLocalePrefix('/search', context) + '?view=graph'}
      >
        {t('clearGraphFilters')}
      </ContentLink>
    </>
  )
  if (!active) return emptyGraph
  const neighbors = new Map<string, number>()
  for (const doc of active.items) {
    for (const other of labels.get(doc)?.keys() ?? []) {
      if (other !== key) neighbors.set(other, (neighbors.get(other) ?? 0) + 1)
    }
  }
  if (shared && !neighbors.has(shared)) return emptyGraph
  const intersection = shared
  const visible = intersection
    ? active.items.filter((doc) => labels.get(doc)?.has(intersection))
    : active.items
  const books = groupWikiDocuments(visible.filter((doc) => doc.contentType === 'wiki'))
  const edges = Array.from(neighbors)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
  return (
    <section className="mt-8 max-w-3xl">
      <h2 className="mb-4 font-bold text-xl">{t('graph')}</h2>
      {types}
      <nav aria-label={t('graph')} className="flex max-h-32 flex-wrap gap-2 overflow-auto pb-2">
        {sorted.map(([id, branch]) => (
          <Link
            key={id}
            prefetch={false}
            href={href('graph', id)}
            aria-current={key === id ? 'page' : undefined}
            className="rounded-full border px-3 py-1.5 text-sm wrap-anywhere hover:border-primary aria-current:bg-primary aria-current:text-primary-foreground"
          >
            {localizeContentText(branch.label, context.locale)} · {branch.items.length}
          </Link>
        ))}
      </nav>
      <div className="my-5 flex items-center justify-center rounded-2xl border bg-card p-5">
        <Link
          href={href('timeline', key)}
          className="max-w-[45%] rounded-xl bg-primary p-3 text-primary-foreground wrap-anywhere"
        >
          {localizeContentText(active.label, context.locale)}
          <span className="mt-1 block text-xs">{t('timeline')} →</span>
        </Link>
        {edges.length ? (
          <>
            <span className="w-5 border-t border-primary/50" />
            <ul aria-label={t('connections')} className="border-s border-primary/50">
              {edges.map(([id, count]) => (
                <li key={id} className="flex items-center py-1">
                  <span className="w-4 shrink-0 border-t border-primary/50" />
                  <Link
                    className="rounded-lg border px-2 py-1 text-sm wrap-anywhere hover:border-primary"
                    href={href('graph', id)}
                  >
                    {localizeContentText(branches.get(id)?.label ?? id, context.locale)}
                  </Link>
                  <ContentLink
                    className="p-2 text-primary text-sm underline"
                    href={href('graph', key, id)}
                    aria-label={
                      t('commonArticles') +
                      ' · ' +
                      localizeContentText(branches.get(id)?.label ?? id, context.locale) +
                      ' · ' +
                      count
                    }
                  >
                    {count}
                  </ContentLink>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </div>
      {intersection ? (
        <p className="mb-4">
          {t('commonArticles')} ·{' '}
          {localizeContentText(branches.get(intersection)?.label ?? intersection, context.locale)} (
          {visible.length}){' '}
          <ContentLink className="text-primary" href={href('graph', key)}>
            {t('allTopics')}
          </ContentLink>
        </p>
      ) : null}
      <ul>{visible.filter((doc) => doc.contentType !== 'wiki').map(row)}</ul>
      {books.map((book) => (
        <details className="border-b py-3" key={book.key} open={books.length === 1}>
          <summary className="cursor-pointer">
            {t('wiki')} · {localizeContentText(book.title, context.locale)} (
            {book.chapters.length + Number(Boolean(book.index))})
          </summary>
          <ul>
            {book.index ? row(book.index) : null}
            {book.chapters.map((chapter) => row(chapter.document))}
          </ul>
        </details>
      ))}
    </section>
  )
}
