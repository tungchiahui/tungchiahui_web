import { describe, expect, it } from 'vitest'
import { engines } from '@/components/markdown/engine'
import { safeDrawing } from '@/components/markdown/svg'
import { maxDiagramLength } from '@/diagrams/formats'

const svg = (children: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80">${children}</svg>`
describe('untrusted diagram output', () => {
  it('discards active content, external references and CSS fetches before export', () => {
    const { xml } = safeDrawing(
      svg(`
      <script>alert(1)</script>
      <style>@import 'https://example.org/style';</style>
      <foreignObject><body xmlns="http://www.w3.org/1999/xhtml">external</body></foreignObject>
      <image href="https://example.org/a"/>
      <use href="https://example.org/icon#foo"/>
      <use href="#local"/>
      <rect style="fill:url(https://example.org/paint)" onclick="alert(1)"/>
      <text>保留内容</text>`),
      'wavedrom',
      false,
    )
    expect(xml).not.toMatch(/script|on(LOAD|click)|foreignObject|example\.org|@import|alert\(/i)
    expect(xml).toContain('保留内容')
    expect(xml).toContain('#local')
  })
  it('rejects malformed, oversized and entity-bearing SVG', () => {
    for (const source of [
      '<html/>',
      svg('<g>'),
      svg('').replace('120', '24000'),
      `<!ENTITY x "y">${svg('')}`,
    ]) {
      expect(() => safeDrawing(source, 'graphviz', true)).toThrow()
    }
  })
  it('does not create a worker for unknown or oversized input', () => {
    const render = engines(new AbortController().signal)
    for (const [format, source] of [
      ['constructor', 'x'],
      ['vega', ' '.repeat(maxDiagramLength + 1)],
    ] as const)
      expect(() => render(format, { source, id: 'chart1', dark: false }, () => false)).toThrow(
        'diagram_limit',
      )
  })
})
