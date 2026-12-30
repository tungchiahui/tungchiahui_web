import type { Root } from 'hast'
import { SKIP, visit } from 'unist-util-visit'
import { diagramFormat } from '@/diagrams/formats'

export const codeLanguageAliases = new Map(
  Object.entries({
    'c++': 'cpp',
    cxx: 'cpp',
    py: 'python',
    sh: 'bash',
    shell: 'bash',
    zsh: 'bash',
    urdf: 'xml',
    xacro: 'xml',
    yml: 'yaml',
    ymal: 'yaml',
    docker: 'dockerfile',
    js: 'javascript',
    md: 'markdown',
    tex: 'latex',
    arm: 'asm',
    'arm-asm': 'asm',
    assembly: 'asm',
    msg: 'text',
    srv: 'text',
    action: 'text',
    'ros2-msg': 'text',
    'ros2-srv': 'text',
    'ros2-action': 'text',
    test: 'text',
    plain: 'text',
  }),
)
// Bound expansion before Shiki allocates arrays for line ranges.
function highlights(meta: string) {
  const spec = /(?:^|\s)\{([\d,-]{1,160})\}(?=\s|$)/.exec(meta)?.[1]
  if (!spec) return ''
  let count = 0
  for (const range of spec.split(',')) {
    if (!/^\d{1,5}(-\d{1,5})?$/.test(range)) return ''
    const [start = 0, end = start] = range.split('-').map(Number)
    count += end - start + 1
    if (start < 1 || end < start || count > 1000) return ''
  }
  return `{${spec}}`
}
export function rehypeCode() {
  return (tree: Root) => {
    visit(tree, 'element', (node, index, parent) => {
      if (node.tagName !== 'pre' || !parent || index === undefined) return
      const code = node.children[0]
      if (code?.type !== 'element' || code.tagName !== 'code') return
      const cls = code.properties.className
      const language = Array.isArray(cls)
        ? String(cls[0] ?? '')
            .replace(/^language-/, '')
            .toLowerCase()
        : ''
      const meta = typeof code.data?.meta === 'string' ? code.data.meta.slice(0, 512) : ''
      const title = /(?:^|\s)(?:title|filename)="([^"\r\n]{1,120})"/.exec(meta)
      const flags = title ? meta.replace(title[0], ' ') : meta
      const format = diagramFormat(language)
      const numbers = /(?:^|\s)line-numbers(?:[=:](\d{1,6}))?(?=\s|$)/.exec(flags)
      if (code.data) code.data.meta = highlights(flags)
      const source = code.children[0]
      const size = source?.type === 'text' ? source.value.length : 0
      if (format || size > 100000) {
        // Preserve diagram bytes and avoid tokenising large inputs.
        code.properties.className = []
      } else if (language)
        code.properties.className = [`language-${codeLanguageAliases.get(language) ?? language}`]
      parent.children[index] = {
        type: 'element',
        tagName: 'div',
        properties: {
          className: ['md-fence'],
          dataLanguage: language || undefined,
          dataTitle: title?.[1],
          dataDiagram: format && !/(?:^|\s)source-only(?=\s|$)/.test(flags) ? format : undefined,
          dataLines: numbers ? Number(numbers[1] ?? 1) : undefined,
          dataFold: /(?:^|\s)no-fold(?=\s|$)/.test(flags)
            ? 'no'
            : /(?:^|\s)fold(?=\s|$)/.test(flags)
              ? 'yes'
              : undefined,
        },
        children: [node],
      }
      return SKIP
    })
  }
}
