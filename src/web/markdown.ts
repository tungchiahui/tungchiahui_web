import rehypeShiki from '@shikijs/rehype'
import {
  transformerMetaHighlight,
  transformerNotationDiff,
  transformerNotationErrorLevel,
  transformerNotationFocus,
  transformerNotationHighlight,
} from '@shikijs/transformers'
import type { Heading, Root } from 'mdast'
import rehypeKatex from 'rehype-katex'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import rehypeStringify from 'rehype-stringify'
import remarkFrontmatter from 'remark-frontmatter'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import { unified } from 'unified'
import { visit } from 'unist-util-visit'
import { z } from 'zod'

import remarkContentMath from '@/content/remark-math'
import { localizeContentText } from '@/i18n/content'
import type { AppLocale } from '@/i18n/locales'
import { messagesForLocale } from '@/i18n/messages'
import { emitTelemetry } from '@/observability/telemetry'
import remarkContainers from '../content/remark-containers'
import { resolveMarkdownAsset } from './assets'
import { rehypeCode } from './markdown/code'
import { rehypeContainers } from './markdown/containers'

export type MarkdownHeading = Readonly<{
  depth: number
  id: string
  level: number
  number: string
  text: string
}>
export type RenderedMarkdown = Readonly<{
  headings: readonly MarkdownHeading[]
  html: string
  readingMinutes: number
}>

function headingText(heading: Heading) {
  const parts: string[] = []
  visit(heading, (node) => {
    if (node.type === 'text' || node.type === 'inlineCode' || node.type === 'inlineMath')
      parts.push(node.value)
  })
  return parts.join('').trim()
}

function canonicalHeadings(source: string) {
  const tree = unified()
    .use(remarkParse)
    .use(remarkFrontmatter, ['yaml'])
    .use(remarkContainers)
    .use(remarkGfm)
    .use(remarkContentMath)
    .parse(source)
  const headings: { depth: number; text: string }[] = []
  visit(tree, 'heading', (heading) => {
    headings.push({ depth: heading.depth, text: headingText(heading) })
  })
  return headings
}

function headingId(text: string, usedIds: Map<string, number>) {
  const base =
    text
      .normalize('NFKC')
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/g, '') || 'section'
  const occurrence = usedIds.get(base) ?? 0
  usedIds.set(base, occurrence + 1)
  return occurrence === 0 ? base : `${base}-${occurrence + 1}`
}

function numberHeadings(
  headings: readonly Readonly<{ depth: number; id: string; text: string }>[],
) {
  let rootCount = 0
  const stack: Array<{ childCount: number; depth: number; parts: number[] }> = []
  return headings.map((heading): MarkdownHeading => {
    while ((stack.at(-1)?.depth ?? 0) >= heading.depth) stack.pop()
    const parent = stack.at(-1)
    let parts: number[]
    if (parent) {
      parent.childCount += 1
      parts = [...parent.parts, parent.childCount]
    } else {
      rootCount += 1
      parts = [rootCount]
    }
    const level = parts.length - 1
    stack.push({ childCount: 0, depth: heading.depth, parts })
    return { ...heading, level, number: parts.join('.') }
  })
}

function enhanceHtml(
  html: string,
  headingTexts: readonly string[],
  anchors: readonly Readonly<{ depth: number; text: string }>[] | undefined,
) {
  const headings: Array<Readonly<{ depth: number; id: string; text: string }>> = []
  const usedIds = new Map<string, number>()
  let enhanced = html.replace(
    /<h([1-6])>([\s\S]*?)<\/h\1>/g,
    (_match, depthText: string, contents: string) => {
      const text = headingTexts[headings.length] ?? ''
      const anchor = anchors?.[headings.length]
      const id = headingId(anchor?.depth === Number(depthText) ? anchor.text : text, usedIds)
      headings.push({ depth: Number(depthText), id, text })
      return `<h${depthText} id="${id}">${contents}</h${depthText}>`
    },
  )
  enhanced = enhanced.replace(
    /<a href="(https?:\/\/[^"]+)"/g,
    '<a href="$1" rel="noopener noreferrer" target="_blank"',
  )
  enhanced = enhanced.replace(
    /<a href="([^"]+\.(?:pdf|zip|tar|gz|docx?|xlsx?|pptx?))"/giu,
    '<a href="$1" data-attachment="true"',
  )
  enhanced = enhanced.replace(
    /<img([^>]*?)src="([^"]+)"([^>]*)>/g,
    (match, before: string, source: string, after: string) => {
      const asset = resolveMarkdownAsset(source)
      if (!asset) return match.replace(/\ssrc="[^"]+"/, '')
      return `<img${before}src="${asset.url}"${after} loading="lazy" decoding="async" data-asset-origin="${asset.origin}" data-cache-policy="${asset.cachePolicy}">`
    },
  )
  enhanced = enhanced.replace(
    /<table>([\s\S]*?)<\/table>/g,
    '<div class="table-scroll"><table>$1</table></div>',
  )
  const numberedHeadings = Object.freeze(numberHeadings(headings))
  const headingNumbers = new Map(numberedHeadings.map((heading) => [heading.id, heading.number]))
  enhanced = enhanced.replace(
    /<h([1-6]) id="([^"]+)">([\s\S]*?)<\/h\1>/g,
    (match, depthText: string, id: string, contents: string) => {
      const number = headingNumbers.get(id)
      if (!number) return match
      return `<h${depthText} data-heading-anchor id="${id}" tabindex="0"><span class="heading-number">${number}.</span><span>${contents}</span></h${depthText}>`
    },
  )
  return { headings: numberedHeadings, html: enhanced }
}

function remarkLocaleContent(locale: AppLocale) {
  return () => (tree: Root) => {
    visit(tree, 'text', (node) => {
      node.value = localizeContentText(node.value, locale)
    })
  }
}

export async function renderMarkdown(
  rawMarkdown: string,
  locale: AppLocale = 'zh-cn',
  options: Readonly<{ anchorSource?: string }> = {},
): Promise<RenderedMarkdown> {
  const source = z.string().min(1).parse(rawMarkdown)
  const headingTexts: string[] = []
  const rendered = await unified()
    .use(remarkParse)
    .use(remarkFrontmatter, ['yaml'])
    .use(remarkContainers)
    .use(remarkGfm)
    .use(remarkContentMath)
    .use(remarkLocaleContent(locale))
    .use(() => (tree: Root) => {
      visit(tree, 'heading', (heading) => {
        headingTexts.push(headingText(heading))
      })
    })
    .use(remarkRehype, {
      footnoteLabel: messagesForLocale(locale).Markdown.footnotes,
      footnoteBackLabel: (index: number) =>
        `${messagesForLocale(locale).Markdown.back} ${index + 1}`,
    })
    .use(rehypeSanitize, {
      ...defaultSchema,
      tagNames: [...(defaultSchema.tagNames ?? []), 'md-marker'],
      // Raw HTML is discarded by remark-rehype. GFM IDs already have user-content-.
      clobberPrefix: '',
      attributes: {
        ...defaultSchema.attributes,
        code: [['className', /^language-./, 'math-inline', 'math-display']],
      },
    })
    // Sanitize author input first; only the trusted renderer may generate MathML/styles.
    .use(rehypeKatex, { maxExpand: 1000, maxSize: 20, strict: 'ignore', trust: false })
    .use(rehypeContainers(locale))
    .use(rehypeCode)
    .use(rehypeShiki, {
      transformers: [
        transformerMetaHighlight(),
        transformerNotationDiff(),
        transformerNotationHighlight(),
        transformerNotationFocus(),
        transformerNotationErrorLevel(),
      ],
      onError: () =>
        emitTelemetry({
          attributes: { locale },
          component: 'nextjs',
          event: 'markdown_highlight_failed',
          level: 'warn',
        }),
      addLanguageClass: true,
      defaultColor: false,
      fallbackLanguage: 'text',
      // Load only grammars actually encountered; Shiki otherwise loads the entire bundle.
      langs: [],
      lazy: true,
      themes: { dark: 'github-dark', light: 'github-light' },
    })
    .use(rehypeStringify)
    .process(source)
  const mathErrors = rendered.messages.filter((message) => message.source === 'rehype-katex')
  if (mathErrors.length > 0) {
    emitTelemetry({
      attributes: { error_count: mathErrors.length, locale },
      component: 'nextjs',
      event: 'markdown_math_render_failed',
      level: 'warn',
    })
  }
  const anchors =
    options.anchorSource === undefined
      ? undefined
      : canonicalHeadings(z.string().min(1).parse(options.anchorSource))
  const enhanced = enhanceHtml(
    String(rendered),
    headingTexts,
    anchors?.length === headingTexts.length ? anchors : undefined,
  )

  const readableCharacters = source
    .replace(/^---[\s\S]*?---/m, '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/\s/g, '').length

  return Object.freeze({
    headings: enhanced.headings,
    html: enhanced.html,
    readingMinutes: Math.max(1, Math.ceil(readableCharacters / 500)),
  })
}
