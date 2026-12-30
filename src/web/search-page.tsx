import { Search as SearchIcon } from 'lucide-react'
import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import { ContentLink } from '@/components/content-link'
import { contentTypeSchema } from '@/domain/persistence'
import { readCachedSearch } from '@/search/cache'
import { searchQuerySchema } from '@/search/contracts'
import { LibraryView } from './reading-panel'
import { type PublicRouteContext, withLocalePrefix } from './routes'

export async function SearchPage({
  pageInput,
  shared,
  context,
  queryInput,
  typeInput,
  topic,
  view,
}: Readonly<{
  pageInput: unknown
  shared: string | undefined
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
  const page =
    typeof pageInput === 'string' && /^[1-9][0-9]{0,2}$/u.test(pageInput) ? Number(pageInput) : 1
  const pageHref = (n: number) =>
    withLocalePrefix('/search', context) +
    '?' +
    new URLSearchParams({
      q: query ?? '',
      ...(contentType ? { type: contentType } : {}),
      page: String(n),
    })
  const pageRows = query
    ? await readCachedSearch({
        ...(contentType ? { contentType } : {}),
        limit: 21,
        offset: (page - 1) * 20,
        locale: context.locale,
        query,
      })
    : undefined
  const results = pageRows?.slice(0, 20)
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
            <LibraryView
              shared={shared}
              filter={contentType}
              topic={topic}
              context={context}
              graph={view === 'graph'}
            />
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
                  {query &&
                  result.matchedContext === 'heading' &&
                  result.contentType !== 'project' &&
                  !result.route.includes('#') ? (
                    <ContentLink
                      className="text-primary hover:underline"
                      href={result.route + '#find:' + encodeURIComponent(query)}
                    >
                      {t('jumpToMatch')}
                    </ContentLink>
                  ) : null}
                </div>
                <h2 className="mt-2 font-semibold text-xl">
                  <ContentLink className="hover:text-primary" href={result.route}>
                    {result.title}
                  </ContentLink>
                </h2>
                <p className="mt-3 text-muted-foreground">{result.snippet}</p>
              </li>
            ))}
          </ol>
        </div>
      )}
      {query ? (
        <nav className="mt-6 flex gap-6 text-primary">
          {page > 1 ? (
            <ContentLink href={pageHref(page - 1)}>{t('priorResults')}</ContentLink>
          ) : null}
          {page < 999 && pageRows?.length === 21 ? (
            <ContentLink href={pageHref(page + 1)}>{t('nextResults')}</ContentLink>
          ) : null}
        </nav>
      ) : null}
    </section>
  )
}
