import type { Element, ElementContent, Root } from 'hast'
import { visit } from 'unist-util-visit'
import type { AppLocale } from '@/i18n/locales'
import { messagesForLocale } from '@/i18n/messages'

type Child = ElementContent
function el(tagName: string, className: string, children: Child[]): Element {
  return { type: 'element', tagName, properties: { className: [className] }, children }
}
function text(value: string): Child {
  return { type: 'text', value }
}
function group(nodes: Child[]) {
  type Frame = { title: string; start: number; parts: { title: string; body: Child[] }[] }
  const stack: Frame[] = []
  const result: Child[] = []
  const append = (node: Child) => (stack.at(-1)?.parts.at(-1)?.body ?? result).push(node)
  for (const [index, node] of nodes.entries()) {
    if (node.type !== 'element' || node.tagName !== 'md-marker') {
      append(node)
      continue
    }
    node.tagName = 'p'
    const first = node.children[0]
    if (first?.type !== 'text') {
      append(node)
      continue
    }
    const value = first.value.trim()
    const current = stack.at(-1)
    if (value.startsWith(':::') && value !== ':::') {
      if (stack.length >= 16) return nodes
      stack.push({ title: value.slice(3), start: index, parts: [{ title: '', body: [] }] })
    } else if (value.startsWith('== ') && current?.title.startsWith('tabs')) {
      current.parts.push({ title: value.slice(3).trim(), body: [] })
    } else if (current && value === ':::') {
      stack.pop()
      const [lead, ...panels] = current.parts
      if (!lead) continue
      if (current.title.startsWith('tabs')) {
        if (
          !panels.length ||
          lead.body.some((child) => child.type !== 'text' || child.value.trim())
        ) {
          for (const original of nodes.slice(current.start, index + 1)) append(original)
          continue
        }
        const tabs = el(
          'div',
          'md-tabs',
          panels.map(({ title, body }) =>
            el('section', 'md-panel', [el('div', 'md-panel-title', [text(title)]), ...body]),
          ),
        )
        tabs.properties.dataGroup = current.title.split(' group=')[1]
        append(tabs)
      } else {
        const details = el('details', 'md-details', [
          el('summary', 'md-summary', [text(current.title.slice(current.title.indexOf(' ') + 1))]),
          ...lead.body,
        ])
        details.properties.open = current.title.startsWith('details-open ')
        append(details)
      }
    } else append(node)
  }
  const unfinished = stack[0]
  if (unfinished) result.push(...nodes.slice(unfinished.start))
  return result
}
export function rehypeContainers(locale: AppLocale) {
  const labels = messagesForLocale(locale).Markdown
  return () => (tree: Root) => {
    visit(tree, 'element', (node) => {
      if (node.tagName === 'blockquote') {
        const first = node.children.find((child) => child.type === 'element')
        const marker = first?.children[0]
        if (first?.tagName !== 'p' || marker?.type !== 'text') return
        const match = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\r?\n|$)/.exec(
          marker.value,
        )
        const kind = (['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION'] as const).find(
          (k) => k === match?.[1],
        )
        if (!match || !kind) return
        marker.value = marker.value.slice(match[0].length)
        if (!marker.value && first.children.length === 1)
          node.children.splice(node.children.indexOf(first), 1)
        node.tagName = 'aside'
        node.properties.className = ['md-alert', `md-${kind.toLowerCase()}`]
        node.children.unshift(el('div', 'md-alert-title', [text(labels[kind])]))
      }
      if (node.tagName === 'p' && node.children.length === 1) {
        const img = node.children[0]
        if (
          img?.type === 'element' &&
          img.tagName === 'img' &&
          typeof img.properties.title === 'string' &&
          img.properties.title
        ) {
          node.tagName = 'figure'
          node.children.push(el('figcaption', 'md-caption', [text(img.properties.title)]))
        }
      }
    })
    // Only siblings may share a container. Never cross quote/list boundaries.
    visit(tree, 'element', (node) => {
      if (node.children.some((child) => child.type === 'element' && child.tagName === 'md-marker'))
        node.children = group(node.children)
    })
    tree.children = group(tree.children.filter((child) => child.type !== 'doctype'))
  }
}
