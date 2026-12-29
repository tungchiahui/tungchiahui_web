import * as vega from 'vega'
import { expressionInterpreter } from 'vega-interpreter'
import { compile, type TopLevelSpec } from 'vega-lite'
import { check, guardTree, serve } from './worker'

const deny = async (): Promise<never> => {
  throw new Error('external_data_disabled')
}
const marks = new Set([
  'line',
  'point',
  'circle',
  'square',
  'bar',
  'area',
  'rect',
  'boxplot',
  'tick',
  'rule',
  'text',
  'trail',
])
function validate(input: unknown): asserts input is TopLevelSpec {
  check(input && typeof input === 'object' && !Array.isArray(input))
  let plots = 0,
    rows = 0
  guardTree(input, (key, value) => {
    check(
      !/^(url|href|image|expr|calculate|signal|params|selection|transform|datasets|lookup|sequence|sphere|graticule|repeat|projection|config|usermeta|labelExpr|on|formatType)$/i.test(
        key,
      ),
    )
    if (key === 'data')
      check(
        value &&
          typeof value === 'object' &&
          'values' in value &&
          Array.isArray(value.values) &&
          Object.keys(value).length === 1,
      )
    if (key === 'values' && Array.isArray(value)) rows += value.length
    if (key === 'mark') {
      const type = typeof value === 'object' && value && 'type' in value ? value.type : value
      check(typeof type === 'string' && marks.has(type) && ++plots <= 16)
    }
    if (['width', 'height', 'columns', 'step', 'maxbins', 'tickCount'].includes(key))
      check(
        typeof value === 'number' &&
          value >= 1 &&
          value <= (key === 'width' || key === 'height' ? 2000 : 100),
      )
    if (typeof value === 'string' && key !== '$schema')
      check(value.length <= 500 && !/(?:javascript|https?|file|data):|url\s*\(/i.test(value))
  })
  check(plots > 0 && rows > 0 && rows <= 2500 && plots * rows <= 16000)
}
serve(async ({ source, dark }) => {
  const data: unknown = JSON.parse(source)
  validate(data)
  const color = dark ? '#e2e8f0' : '#1e293b'
  const spec = compile(data, {
    config: {
      background: 'transparent',
      axis: { labelColor: color, titleColor: color, gridColor: dark ? '#334155' : '#e2e8f0' },
      legend: { labelColor: color, titleColor: color },
      title: { color },
      header: { labelColor: color, titleColor: color },
    },
  }).spec
  const loader = vega.loader()
  loader.load = deny
  loader.sanitize = deny
  const view = new vega.View(vega.parse(spec, {}, { ast: true }), {
    renderer: 'none',
    loader,
    expr: expressionInterpreter,
    logLevel: vega.None,
  })
  try {
    return await view.toSVG()
  } finally {
    view.finalize()
  }
})
