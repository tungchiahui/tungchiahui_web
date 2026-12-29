import { maxDiagramLength } from './formats'

export type DiagramInput = { source: string; dark: boolean; id: string }
export type Renderer = (input: DiagramInput) => Promise<string> | string
export function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('invalid_diagram')
}
export function guardTree(value: unknown, inspect: (key: string, value: unknown) => void) {
  let remaining = 15000
  function walk(node: unknown, depth: number) {
    check(depth < 24 && --remaining > 0)
    if (typeof node === 'number') check(Number.isFinite(node) && Math.abs(node) <= 1e15)
    if (node === null || typeof node !== 'object') return
    for (const [key, item] of Object.entries(node)) {
      check(!['__proto__', 'constructor', 'prototype'].includes(key))
      inspect(key, item)
      walk(item, depth + 1)
    }
  }
  walk(value, 0)
}
export function serve(render: Renderer) {
  self.onmessage = async ({ data }: MessageEvent<unknown>) => {
    try {
      check(data && typeof data === 'object' && 'source' in data && 'dark' in data && 'id' in data)
      const { source, dark, id } = data
      check(
        typeof source === 'string' &&
          source.length <= maxDiagramLength &&
          typeof dark === 'boolean' &&
          typeof id === 'string' &&
          /^chart\d+$/.test(id),
      )
      const svg = await render({ source, dark, id })
      check(svg.length <= 2_000_000)
      self.postMessage(svg)
    } catch {
      self.postMessage(null)
    }
  }
}
