import type { AppLocale } from '@/i18n/locales'
import type { PublicDocumentSummary } from '@/server/public-content'
import { compareDocumentDates, documentDate } from './content-compatibility'

function xml(value: string) {
  return value
    .replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

export function blogFeed(
  base: URL,
  locale: AppLocale,
  title: string,
  description: string,
  documents: readonly PublicDocumentSummary[],
) {
  const link = (path: string) => xml(new URL('/' + locale + path, base).href)
  const items = documents
    .filter((doc) => doc.contentType === 'blog' && doc.rawFrontmatter.visibility !== 'private')
    .toSorted(compareDocumentDates)
    .slice(0, 30)
    .map((doc) => {
      const url = link(doc.routePath)
      const date = documentDate(doc)
      return `<item><title>${xml(doc.title)}</title><link>${url}</link><guid>${url}</guid>${date ? `<pubDate>${new Date(date).toUTCString()}</pubDate>` : ''}${doc.summary ? `<description>${xml(doc.summary)}</description>` : ''}</item>`
    })
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>${xml(title)}</title><link>${link('/blog')}</link><description>${xml(description)}</description><language>${locale}</language>${items.join('')}</channel></rss>`
}
