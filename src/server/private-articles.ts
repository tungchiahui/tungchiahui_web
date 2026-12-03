import 'server-only'

import { cookies } from 'next/headers'
import { cache } from 'react'
import { z } from 'zod'

import { accountSessionCookieName } from '../control-plane/account-session-policy'
import type { AppLocale } from '../i18n/locales'
import { parsePublicDocument, parsePublicDocumentSummaries } from './public-content'

async function readPrivateArticles(query: URLSearchParams): Promise<unknown> {
  const token = (await cookies()).get(accountSessionCookieName)?.value
  if (!token || !/^[a-f0-9]{64}$/u.test(token)) return undefined

  const url = new URL('http://control-api:8080/api/ops/site/private-articles')
  url.search = query.toString()
  const response = await fetch(url, {
    cache: 'no-store',
    headers: { cookie: `${accountSessionCookieName}=${token}` },
    redirect: 'error',
    signal: AbortSignal.timeout(5_000),
  })
  if (response.status === 404 || response.status === 401 || response.status === 403)
    return undefined
  if (!response.ok) throw new Error('Private article service is unavailable')
  return response.json()
}

// React memoization is scoped to the current request and its authenticated session.
export const readPrivateArticle = cache(async (path: string, locale: AppLocale) => {
  if (!/^\/(blog|wiki)\//u.test(path)) return undefined
  const body = await readPrivateArticles(new URLSearchParams({ locale, path }))
  return body === undefined
    ? undefined
    : parsePublicDocument(z.object({ document: z.unknown() }).parse(body).document)
})

export const listPrivateArticles = cache(async (type: 'blog' | 'wiki', locale: AppLocale) => {
  const body = await readPrivateArticles(new URLSearchParams({ locale, type }))
  return body === undefined
    ? undefined
    : parsePublicDocumentSummaries(
        z.object({ documents: z.array(z.unknown()) }).parse(body).documents,
      )
})
