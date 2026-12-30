import { getTranslations } from 'next-intl/server'
import { localeSchema } from '@/domain/persistence'
import { localizeContentText } from '@/i18n/content'
import { listCachedDocuments } from '@/server/cached-content'
import { environment } from '@/server/environment'
import { blogFeed } from '@/web/rss'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const parsed = localeSchema.safeParse(new URL(request.url).searchParams.get('locale') ?? 'zh-cn')
  if (!parsed.success) return new Response(null, { status: 400 })
  const locale = parsed.data
  const t = await getTranslations({ locale, namespace: 'Web' })
  const blogs = await listCachedDocuments('blog', locale)
  const items = blogs.map((doc) => ({
    ...doc,
    title: localizeContentText(doc.title, locale),
    ...(doc.summary ? { summary: localizeContentText(doc.summary, locale) } : {}),
  }))
  return new Response(
    blogFeed(environment.siteBaseUrl, locale, t('metadataTitle'), t('metadataDescription'), items),
    {
      headers: {
        'Content-Type': 'application/rss+xml; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    },
  )
}
