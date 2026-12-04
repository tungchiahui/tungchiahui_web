'use client'

import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { z } from 'zod'
import { type PublicRouteContext, withLocalePrefix } from '@/web/routes'
import { requestAccountLogin } from './account-button'
import { LockedArticleMark } from './locked-article-titles'

const privateArticleRoutes = z.object({
  documents: z.array(
    z.object({
      title: z.string().min(1),
      routePath: z.string().regex(/^\/(blog|wiki)\/[^?#\s\\]+$/u),
    }),
  ),
})

export function HomeLockedArticle({
  context,
  type,
  title,
  label,
}: {
  context: PublicRouteContext
  type: 'blog' | 'wiki'
  title: string
  label: string
}) {
  const router = useRouter()
  const t = useTranslations('Web')
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const query = new URLSearchParams({ locale: context.locale, type })
  const openArticle = async (allowLogin: boolean) => {
    setPending(true)
    setFailed(false)
    try {
      const response = await fetch(`/api/ops/site/private-articles?${query}`, {
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      })
      if (response.status === 404 && allowLogin) {
        requestAccountLogin(() => {
          void openArticle(false)
        })
        return
      }
      if (!response.ok) throw new Error('private_article_lookup_failed')
      const { documents } = privateArticleRoutes.parse(await response.json())
      const matched = documents.filter(
        (article) =>
          article.title === title &&
          new URL(article.routePath, window.location.origin).pathname.startsWith(`/${type}/`),
      )
      // Identical titles have no unique public identifier. Let the signed-in
      // reader choose the article from the full index rather than guessing.
      const path = matched.length === 1 ? matched[0]?.routePath : undefined
      router.push(withLocalePrefix(path ?? `/${type}`, context))
    } catch {
      setFailed(true)
    } finally {
      setPending(false)
    }
  }

  return (
    <>
      <h3 className="m-0 min-w-0">
        <button
          className="home-latest-blog-link flex min-h-[3.75rem] w-full items-center gap-2 text-left font-semibold text-sm leading-5"
          type="button"
          data-home-locked-article={type}
          disabled={pending}
          onClick={() => void openArticle(true)}
        >
          <span className="min-w-0 truncate" title={label}>
            {label}
          </span>
          <LockedArticleMark hint={t('privateArticleLogin')} />
        </button>
      </h3>
      {failed && (
        <p role="alert" className="pb-2 text-muted-foreground text-xs">
          {t('errorTitle')}
        </p>
      )}
    </>
  )
}
