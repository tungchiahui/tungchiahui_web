import mermaid from 'mermaid'
import { check, serve } from './worker'

let lastTheme: boolean | undefined
serve(async ({ source, id, dark }) => {
  check(source.length <= 24000 && source.split('\n').length <= 350)
  check(
    /^\s*(?:graph|flowchart|sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|gantt|mindmap|gitGraph|pie|timeline)\b/i.test(
      source,
    ),
  )
  check(
    !/%%\s*\{|^\s*---|\b(?:click|href|callback|image|img|url\s*\()\b|(?:https?|javascript|data|file):|<\/?[a-z][^>]*>/im.test(
      source,
    ),
  )
  check((source.match(/--|==|->|=>|;/g)?.length ?? 0) < 600)
  if (lastTheme !== dark) {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: dark ? 'dark' : 'default',
      deterministic: true,
      linkSchemes: [],
      output: { cssVariables: false },
      limits: {
        maxSourceLength: 24000,
        maxEdges: 300,
        maxNodes: 350,
        maxDepth: 12,
        maxOutputLength: 2000000,
        maxLayoutWork: 50000,
      },
    })
    lastTheme = dark
  }
  return (await mermaid.render(id, source)).svg
})
