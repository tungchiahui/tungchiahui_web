// Plain data only. This is shared by the server, browser and build entry points.
export const formats = {
  mermaid: ['mermaid'],
  graphviz: ['dot', 'graphviz'],
  wavedrom: ['wavedrom'],
  vega: ['vega-lite', 'vegalite'],
} as const
export type DiagramFormat = keyof typeof formats
export function diagramFormat(language: string) {
  return (Object.keys(formats) as DiagramFormat[]).find((key) =>
    formats[key].some((name) => name === language),
  )
}
export const maxDiagramLength = 64 * 1024
