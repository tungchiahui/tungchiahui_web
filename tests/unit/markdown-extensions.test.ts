import { describe, expect, it } from 'vitest'
import { diagramFormat } from '@/diagrams/formats'
import { guardTree } from '@/diagrams/worker'
import { localizeContentMarkdown } from '@/i18n/content-markdown'
import { locales } from '@/i18n/locales'
import { messagesForLocale } from '@/i18n/messages'
import {
  createTranslationTextTemplate,
  isSafeTranslationCandidate,
  segmentMarkdownForTranslation,
} from '@/translation/segmentation'
import { renderMarkdown } from '@/web/markdown'
import { mixedFixture } from '../fixtures/markdown-extensions'

const fence = (info: string, body: string) => [`\`\`\`${info}`, body, '```'].join('\n')
describe('technical Markdown', () => {
  it.each(locales)('keeps GFM, alerts, math, captions and anchors in %s', async (locale) => {
    const kinds = ['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION'] as const
    const { html, headings } = await renderMarkdown(
      [
        '# STM32',
        ...kinds.map((k) =>
          [
            `> [!${k}]`,
            '> **ADC** $x$',
            '>',
            '> - A',
            '> - B',
            '>',
            '> ```cpp',
            '> int i;',
            '> ```',
          ].join('\n'),
        ),
        '> Quote',
        '|a|b|\n|-|-|\n|0|1|',
        '- [x] ~~done~~',
        '![ADC](/adc.png "ADC & DAC")',
        'https://example.com ADC[^1]',
        '[^1]: reference',
        '<script>alert(0)</script>',
      ].join('\n\n'),
      locale,
    )
    for (const kind of kinds)
      expect(html).toContain(`md-alert-title">${messagesForLocale(locale).Markdown[kind]}</div>`)
    for (const part of [
      '<blockquote>',
      '<ul>',
      '<strong>ADC',
      'class="katex"',
      'class="table-scroll"',
      '<del>done',
      'type="checkbox"',
      '<figcaption',
      'ADC &#x26; DAC',
      'href="https://example.com',
      'href="#user-content-fn-1"',
      'id="user-content-fn-1"',
      'href="#user-content-fnref-1"',
      'id="user-content-fnref-1"',
    ])
      expect(html).toContain(part)
    expect(html).not.toContain('<script')
    expect(headings.map((h) => h.text)).toEqual(['STM32'])
  })
  it('balances nested panels while leaving fenced markers, partial and malformed syntax readable', async () => {
    const { html } = await renderMarkdown(
      [
        ':::details-open ADC',
        ':::tabs group=boards',
        '== F1',
        fence('text', ':::\n== F4'),
        '== F3',
        ':::details <b>nested</b>',
        'test',
        ':::',
        ':::',
        ':::',
        ':::tabs',
        'orphan',
        ':::',
        ':::details incomplete',
      ].join('\n\n'),
    )
    expect(html).toContain('data-group="boards"')
    expect(html.match(/<details/g)).toHaveLength(2)
    expect(html).toContain('&#x3C;b>nested')
    expect(html).toContain('== F4')
    expect(html).toContain(':::details incomplete')
    expect(html).toContain(':::tabs')
    expect(html).not.toContain('md-marker')
  })
  it('preserves author metadata, line decorations and cleans notation', async () => {
    const body = ['++', '--', 'highlight', 'focus', 'error', 'warning']
      .map((tag, i) => `int n${i}; // [!code ${tag}]`)
      .join('\n')
    const { html } = await renderMarkdown(
      fence('cpp filename="main.cpp" {1,3-4} line-numbers:21 fold', body),
    )
    for (const cls of [
      'diff add',
      'diff remove',
      'highlighted',
      'focused',
      'error',
      'warning',
      'data-title="main.cpp"',
      'data-lines="21"',
      'data-fold="yes"',
    ])
      expect(html).toContain(cls)
    expect(html).not.toContain('[!code')
    const plain = await renderMarkdown(fence('cpp {2-9999999999}', 'int x = 1;'))
    expect(plain.html).not.toContain('highlighted')
  })
  it('makes every diagram alias opt-out explicit and escapes literal source', async () => {
    for (const lang of ['dot', 'graphviz', 'mermaid', 'wavedrom', 'vega-lite', 'vegalite']) {
      const { html } = await renderMarkdown(
        [fence(lang, 'a <script> & b'), fence(`${lang} source-only`, '<iframe>')].join('\n'),
      )
      expect(html.match(/data-diagram=/g)).toHaveLength(1)
      expect(html).toContain(`data-diagram="${diagramFormat(lang)}"`)
      expect(html).not.toMatch(/<(script|iframe)/)
    }
  })
  it('keeps syntax out of translation, including fences inside containers', () => {
    const source = [
      ':::tabs group=ros',
      '== 驱动',
      ':::details 开发',
      fence('mermaid', 'graph LR\n A[开发] --> B'),
      ':::',
      ':::',
    ].join('\n\n')
    const localized = localizeContentMarkdown(source, 'zh-tw')
    expect(localized).toContain('== 驅動')
    expect(localized).toContain('A[开发]')
    const parts = segmentMarkdownForTranslation(source)
    expect(parts.filter((p) => p.isTranslatable).map((p) => p.sourceText)).toEqual([
      '== 驱动',
      ':::details 开发',
    ])
    const panel = parts.find((p) => p.sourceText === '== 驱动')
    expect(isSafeTranslationCandidate(panel, 'Driver')).toBe(false)
    expect(isSafeTranslationCandidate(panel, '== Driver')).toBe(true)
    for (const { sourceText } of parts.filter((p) => p.isTranslatable)) {
      const template = createTranslationTextTemplate(sourceText)
      expect(template.assemble(template.texts)).toEqual(sourceText)
      expect(template.texts.join('')).not.toMatch(/:::|==|graph LR/)
    }
  })
  it('emits a mixed page without invoking any browser worker', async () => {
    const { html } = await renderMarkdown(mixedFixture)
    expect(html.match(/data-diagram=/g)).toHaveLength(6)
    expect(html).not.toContain('markdown-workers')
  })
  it('bounds hostile object trees before they reach a layout library', () => {
    for (const input of [
      JSON.parse('{"__proto__":{}}'),
      { constructor: 1 },
      [Infinity],
      new Array(16000).fill(0),
      JSON.parse(`${'['.repeat(30)}0${']'.repeat(30)}`),
    ]) {
      expect(() => guardTree(input, () => {})).toThrow('invalid_diagram')
    }
  })
})

it('supports an explicit fold override even when both options are present', async () => {
  const { html } = await renderMarkdown(fence('cpp fold no-fold', 'int value;\n'.repeat(90)))
  expect(html).toContain('data-fold="no"')
})
