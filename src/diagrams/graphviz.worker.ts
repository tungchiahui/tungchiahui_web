import { instance } from '@viz-js/viz'
import { check, serve } from './worker'

const viz = instance()
serve(async ({ source, dark }) => {
  check(source.length <= 24000 && (source.match(/->|--|;|\n|\[/g)?.length ?? 0) <= 500)
  // Use only the embedded dot engine. Exclude resource attributes and HTML labels.
  check(
    !/(?:image(?:path)?|shapefile|fontpath|stylesheet|href|url|target|background|_draw_)["'\s]*=|<|(?:https?|javascript|file|data):/i.test(
      source,
    ),
  )
  const color = dark ? '#e2e8f0' : '#1e293b'
  const common = { fontname: 'sans-serif', fontcolor: color, color }
  return (await viz).renderString(source, {
    format: 'svg',
    engine: 'dot',
    graphAttributes: { ...common, bgcolor: 'transparent' },
    nodeAttributes: common,
    edgeAttributes: common,
  })
})
