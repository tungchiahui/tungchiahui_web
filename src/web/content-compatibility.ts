import type { Paragraph } from 'mdast'
import remarkFrontmatter from 'remark-frontmatter'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { visit } from 'unist-util-visit'
import { z } from 'zod'
import { legacyContentAliases } from '@/content/legacy-aliases'
import { locales } from '@/i18n/locales'
import type { PublicDocument, PublicDocumentSummary } from '@/server/public-content'
import remarkContainers, { extensionText } from '../content/remark-containers'

const chapterOrderPattern = /^(\d{4}(?:-\d{4})*)-/

type WikiChapterTitle = Pick<PublicDocumentSummary, 'title' | 'canonicalTitle'>

export type NumberedWikiDocument<Document = PublicDocumentSummary> = Readonly<{
  chapter: string | undefined
  chapterDepth: number
  chapterOrder: string | undefined
  document: Document
  isIndex: boolean
}>

export type WikiDocumentGroup = Readonly<{
  chapters: readonly NumberedWikiDocument[]
  index: PublicDocumentSummary | undefined
  key: string
  title: string
}>

function sourceFilename(sourcePath: string) {
  return sourcePath.split('/').at(-1)?.replace(/\.md$/u, '') ?? ''
}

function parseChapterOrder(document: PublicDocumentSummary) {
  return sourceFilename(document.sourcePath).match(chapterOrderPattern)?.[1]
}

export function compareWikiChapterOrders(
  left: Pick<NumberedWikiDocument<WikiChapterTitle>, 'chapterOrder' | 'document'>,
  right: Pick<NumberedWikiDocument<WikiChapterTitle>, 'chapterOrder' | 'document'>,
) {
  const leftParts = left.chapterOrder?.split('-').map(Number) ?? []
  const rightParts = right.chapterOrder?.split('-').map(Number) ?? []
  const length = Math.max(leftParts.length, rightParts.length)
  for (let index = 0; index < length; index += 1) {
    const leftPart = leftParts[index]
    const rightPart = rightParts[index]
    if (leftPart === undefined) return -1
    if (rightPart === undefined) return 1
    if (leftPart !== rightPart) return leftPart - rightPart
  }
  return (left.document.canonicalTitle ?? left.document.title).localeCompare(
    right.document.canonicalTitle ?? right.document.title,
  )
}

export function numberWikiChapters<Document extends WikiChapterTitle>(
  entries: readonly Pick<NumberedWikiDocument<Document>, 'chapterOrder' | 'document'>[],
) {
  const chapterEntries = entries.toSorted(compareWikiChapterOrders)
  const siblingOrders = new Map<string, Set<number>>()
  for (const entry of chapterEntries) {
    const parts = entry.chapterOrder?.split('-').map(Number) ?? []
    for (const [index, part] of parts.entries()) {
      const parent = parts.slice(0, index).join('-')
      const siblings = siblingOrders.get(parent) ?? new Set<number>()
      siblings.add(part)
      siblingOrders.set(parent, siblings)
    }
  }
  const siblingIndexes = new Map<string, Map<number, number>>()
  for (const [parent, siblings] of siblingOrders) {
    siblingIndexes.set(
      parent,
      new Map(
        [...siblings]
          .toSorted((left, right) => left - right)
          .map((value, index) => [value, index + 1]),
      ),
    )
  }
  return chapterEntries.map((entry): NumberedWikiDocument<Document> => {
    const parts = entry.chapterOrder?.split('-').map(Number) ?? []
    const chapter = parts
      .map((part, index) => siblingIndexes.get(parts.slice(0, index).join('-'))?.get(part))
      .filter((part): part is number => part !== undefined)
      .join('.')
    return Object.freeze({
      chapter: chapter || undefined,
      chapterDepth: Math.max(0, parts.length - 1),
      chapterOrder: entry.chapterOrder,
      document: entry.document,
      isIndex: false,
    })
  })
}

export function wikiDocumentKey(document: PublicDocumentSummary) {
  return document.sourcePath.split('/')[2] ?? document.sourcePath
}

export function groupWikiDocuments(
  documents: readonly PublicDocumentSummary[],
): readonly WikiDocumentGroup[] {
  const grouped = Map.groupBy(documents, wikiDocumentKey)
  return Object.freeze(
    [...grouped.entries()]
      .map(([key, entries]): WikiDocumentGroup => {
        const index = entries.find((entry) => sourceFilename(entry.sourcePath) === 'index')
        return Object.freeze({
          chapters: Object.freeze(
            numberWikiChapters(
              entries
                .filter((entry) => sourceFilename(entry.sourcePath) !== 'index')
                .map((document) => ({
                  chapterOrder: parseChapterOrder(document),
                  document,
                })),
            ),
          ),
          index,
          key,
          title: index?.title ?? entries[0]?.wikiGroupTitle ?? entries[0]?.title ?? key,
        })
      })
      .toSorted((left, right) => {
        const leftDate = left.index?.sourceUpdatedAt?.getTime() ?? 0
        const rightDate = right.index?.sourceUpdatedAt?.getTime() ?? 0
        const leftSourceTitle =
          left.index?.canonicalTitle ??
          left.index?.title ??
          left.chapters[0]?.document.canonicalTitle ??
          left.chapters[0]?.document.title ??
          left.key
        const rightSourceTitle =
          right.index?.canonicalTitle ??
          right.index?.title ??
          right.chapters[0]?.document.canonicalTitle ??
          right.chapters[0]?.document.title ??
          right.key
        return rightDate - leftDate || leftSourceTitle.localeCompare(rightSourceTitle)
      }),
  )
}

export function latestWikiDocumentGroups(
  documents: readonly PublicDocumentSummary[],
  limit = 5,
): readonly WikiDocumentGroup[] {
  const validatedLimit = z.number().int().min(1).max(50).parse(limit)
  return Object.freeze(groupWikiDocuments(documents).slice(0, validatedLimit))
}

export function documentDate(document: PublicDocumentSummary) {
  const frontmatterDate = document.rawFrontmatter.date
  if (typeof frontmatterDate === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(frontmatterDate)) {
    return frontmatterDate
  }
  const filenameDate = sourceFilename(document.sourcePath).match(/^\d{4}-\d{2}-\d{2}/u)?.[0]
  return filenameDate ?? document.sourceUpdatedAt?.toISOString().slice(0, 10)
}

export function compareDocumentDates(
  left: PublicDocumentSummary | undefined,
  right: PublicDocumentSummary | undefined,
) {
  const leftDate = left ? (documentDate(left) ?? '') : ''
  const rightDate = right ? (documentDate(right) ?? '') : ''
  return (
    rightDate.localeCompare(leftDate) ||
    (right?.sourceUpdatedAt?.getTime() ?? 0) - (left?.sourceUpdatedAt?.getTime() ?? 0) ||
    (left?.sourcePath ?? '').localeCompare(right?.sourcePath ?? '')
  )
}

function cleanBlogSummary(value: string) {
  return value
    .replace(/\*\*([^*]+)\*\*/gu, '$1')
    .replace(
      /^(?:组会汇报[｜|]\s*)?第\s*\d+\s*\/\s*\d+\s*页(?:[｜|]\s*约\s*(?:\d+\s*分\s*)?(?:\d+\s*秒)?(?:，含约\s*\d+\s*秒视频)?)?/u,
      '',
    )
    .trim()
}

// Guests retain the public repository order. Signed-in readers get one timeline.
export function orderedArticles(
  published: readonly PublicDocumentSummary[],
  restricted: readonly PublicDocumentSummary[] | undefined,
) {
  return restricted ? [...published, ...restricted].sort(compareDocumentDates) : published
}

export function documentSummary(document: PublicDocument | PublicDocumentSummary) {
  if (!('rawMarkdown' in document)) return document.summary
  const description = document.rawFrontmatter.description
  if (document.contentType !== 'project' && typeof description === 'string' && description.trim())
    return document.contentType === 'blog' ? cleanBlogSummary(description) : description.trim()
  const markdown = document.localizedMarkdown ?? document.rawMarkdown
  const tree = unified()
    .use(remarkParse)
    .use(remarkContainers)
    .use(remarkFrontmatter, ['yaml'])
    .use(remarkGfm)
    .parse(markdown)
  const paragraphs: string[] = []
  visit(tree, 'paragraph', (paragraph: Paragraph) => {
    const parts: string[] = []
    visit(paragraph, (node) => {
      if (node.type === 'text' || node.type === 'inlineCode')
        parts.push(node.type === 'text' ? extensionText(node.value) : node.value)
      if (node.type === 'break') parts.push(' ')
    })
    const paragraphText = parts
      .join('')
      .replace(/https?:\/\/\S+/gu, '')
      .replace(/\s+/gu, ' ')
      .trim()
    const text = document.contentType === 'blog' ? cleanBlogSummary(paragraphText) : paragraphText
    if (text && /[\p{L}\p{N}]/u.test(text) && !/^[^\s:：]{1,12}[:：]$/u.test(text))
      paragraphs.push(text)
  })
  const body = document.contentType === 'project' ? (paragraphs[0] ?? '') : paragraphs.join(' ')
  if (!body) return undefined
  if (document.contentType === 'project') return body
  return body.length > 160 ? `${body.slice(0, 157).trimEnd()}…` : body
}

export function trafficPaths(routePathInput: string) {
  const routePath = z.string().startsWith('/').min(2).parse(routePathInput)
  const canonical =
    legacyContentAliases.find((entry) => entry.aliasPath === routePath)?.canonicalRoute ?? routePath
  const aliases = legacyContentAliases
    .filter((entry) => entry.canonicalRoute === canonical)
    .map((entry) => entry.aliasPath)
  const logicalPaths = [canonical, ...aliases]
  const localized = logicalPaths.flatMap((path) => [
    path,
    ...locales.map((locale) => `/${locale}${path}`),
  ])
  return Object.freeze([...new Set(localized)].toSorted())
}
