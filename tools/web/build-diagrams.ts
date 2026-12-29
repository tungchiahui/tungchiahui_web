import { readdir, readFile, unlink } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { build, transform } from 'esbuild'
import { formats } from '../../src/diagrams/formats'

// Self-hosted module workers. Split Mermaid's optional grammars without involving
// the page's webpack runtime or putting worker code in a public client chunk.
// Only the pure JSON renderer. The package entry also includes its WaveJS evaluator.
const wave = createRequire(createRequire(import.meta.url).resolve('wavedrom'))
const outdir = 'public/markdown-workers'
const result = await build({
  metafile: true,
  plugins: [
    {
      name: 'disable-runtime-compilation',
      setup(builder) {
        // Inline values need neither CSV row compilers nor Vega's default
        // expression compiler. Disable Zod JIT too.
        builder.onLoad(
          {
            filter:
              /[/\\](?:vega-runtime|d3-dsv|zod)[/\\].*[/\\](?:vega-runtime|d3-dsv|compile|doc|util)\.m?js$/,
          },
          async ({ path }) => {
            const code = await readFile(path, 'utf8')
            const result = await transform(code, {
              define: { Function: 'undefined' },
              target: 'es2022',
            })
            return { contents: result.code }
          },
        )
      },
    },
  ],
  alias: {
    // Use the native parser instead of JSON5's legacy browser polyfills.
    json5: createRequire(import.meta.url).resolve('json5'),
    'wavedrom-render-any': join(
      dirname(createRequire(import.meta.url).resolve('wavedrom')),
      'render-any.js',
    ),
    'wavedrom-stringify': wave.resolve('onml/stringify.js'),
  },
  entryPoints: Object.fromEntries(
    Object.keys(formats).map((name) => [name, `src/diagrams/${name}.worker.ts`]),
  ),
  outdir,
  platform: 'browser',
  target: 'es2022',
  format: 'esm',
  bundle: true,
  splitting: true,
  minify: true,
  legalComments: 'eof',
  chunkNames: 'lib-[hash]',
  outExtension: { '.js': '.mjs' },
})

for (const file of await readdir(outdir)) {
  if (
    /^lib-[A-Z0-9]+\.mjs$/.test(file) &&
    !Object.hasOwn(result.metafile.outputs, outdir + '/' + file)
  )
    await unlink(join(outdir, file))
}
