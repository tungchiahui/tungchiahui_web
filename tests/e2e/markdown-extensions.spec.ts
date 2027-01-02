import { readFileSync } from 'node:fs'
import { diagramFormat } from '../../src/diagrams/formats'
import { chartExample, mermaidExamples } from '../fixtures/markdown-extensions'
import { expect, test } from './fixtures'

const mixed = '/blog/2026-01-14-w311mi-ax300-qu-dong'
const wiki = '/wiki/2024-10-03-docker-jiao-cheng'
const normal = '/blog/2026-07-21-vscode-ren-wu-lan-qi-dong-codex-cha-jian-da-bu-kai'
test('ordinary pages skip workers and a Mermaid article starts only Mermaid', async ({ page }) => {
  const loaded: string[] = []
  page.on('worker', (worker) => loaded.push(new URL(worker.url()).pathname))
  await page.goto(normal)
  await expect(page.locator('.code-block').first()).toBeVisible()
  expect(loaded).toEqual([])
  await page.goto(wiki)
  await expect(page.locator('.md-surface img')).toBeVisible({ timeout: 15000 })
  expect(loaded).toEqual(['/markdown-workers/mermaid.mjs'])
})
test('mixed Markdown, grouped tabs, controls, theme, mobile and fallback', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto(mixed)
  const code = page.locator('[data-title="main.cpp"]')
  await expect(code.locator('.line.add')).toHaveCount(1)
  await code.locator('.code-copy-button').click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).not.toContain('[!code')
  await code.getByRole('button', { name: '自动换行' }).click()
  await expect(code.locator('pre code')).toHaveCSS('white-space', 'pre-wrap')
  await page.getByRole('tab', { name: 'Humble' }).first().press('ArrowRight')
  await expect(page.getByText('Jazzy documentation')).toBeVisible()
  await expect(page.locator('.md-surface img').first()).toBeVisible({ timeout: 15000 })
  for (const surface of await page.locator('.md-fence[data-diagram]').all())
    await surface.scrollIntoViewIfNeeded()
  await expect(page.locator('.md-viewport:visible')).toHaveCount(5, { timeout: 18000 })
  await expect(page.locator('.md-status:not(:empty)')).toHaveCount(1)
  await expect(page.locator('.md-surface svg title').first()).toBeAttached()
  const diagram = page.locator('[data-diagram=graphviz]').first()
  await diagram.getByRole('button', { name: '查看源码' }).click()
  await expect(diagram.locator('pre')).toContainText('编码器')
  await diagram.getByRole('button', { name: '查看图表' }).click()
  await diagram.locator('.md-surface').click()
  const dialog = page.locator('dialog[open]')
  await dialog.getByRole('button', { name: '放大' }).click()
  await dialog.getByRole('button', { name: '重置视图' }).click()
  for (const name of ['下载SVG', '下载高清PNG']) {
    const download = page.waitForEvent('download')
    await dialog.getByRole('button', { name: '下载', exact: true }).click()
    await page.getByRole('menuitem', { name }).click()
    expect(await (await download).failure()).toBeNull()
  }
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await page.setViewportSize({ width: 390, height: 850 })
  await diagram.scrollIntoViewIfNeeded()
  const before = await diagram.locator('img').getAttribute('src')
  await page.evaluate(() => document.documentElement.classList.add('dark'))
  await expect.poll(() => diagram.locator('img').getAttribute('src')).not.toBe(before)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.setViewportSize({ width: 1280, height: 850 })
  await page.locator('header a[href="/blog"]').first().click()
  await expect(page).toHaveURL(/\/blog$/)
  await expect.poll(() => page.workers().length).toBe(0)
})
test('without JavaScript all panels and original sources remain readable', async ({
  browser,
  baseURL,
}) => {
  const page = await browser.newPage({
    javaScriptEnabled: false,
    baseURL: baseURL ?? 'http://127.0.0.1:3000',
  })
  await page.goto(`/en-us${mixed}`)
  await expect(page.locator('.md-alert-title')).toHaveText('Important')
  await expect(page.locator('.md-panel:visible')).toHaveCount(4)
  await expect(page.locator('[data-diagram=mermaid] pre')).toContainText('flowchart')
  await page.close()
})
test('isolated local engines handle diagram families and reject untrusted input', async ({
  page,
}) => {
  await page.goto('/search')
  const charts = ['line', 'point', 'bar', 'area', 'rect', 'boxplot'].map((type) => ({
    ...chartExample,
    mark: type,
  }))
  const { data, encoding } = chartExample
  const chart = { mark: 'point', encoding }
  const specs = [
    ...charts,
    {
      data,
      mark: 'bar',
      encoding: { x: { field: 'v', type: 'quantitative', bin: true }, y: { aggregate: 'count' } },
    },
    { data, layer: [chart, { ...chart, mark: 'line' }] },
    { data, hconcat: [chart, chart] },
  ]
  const manual = readFileSync('docs/development/markdown-authoring.md', 'utf8')
  const examples = Array.from(manual.matchAll(/^`{3}([\w-]+)\n([\s\S]*?)\n`{3}$/gm)).flatMap(
    ([, lang, source]) => {
      const engine = diagramFormat(lang ?? '')
      return engine && source ? [{ engine, source, valid: true }] : []
    },
  )
  expect(examples.length).toBeGreaterThanOrEqual(23)
  const cases = [
    ...examples,
    {
      engine: 'mermaid',
      source: 'flowchart LR\n a-->b\n click a "javascript:alert(1)"',
      valid: false,
    },
    { engine: 'graphviz', source: 'graph { a [href="file:///etc/hosts"] }', valid: false },
    {
      engine: 'vega',
      source: JSON.stringify({ ...chartExample, transform: [{ filter: '1' }] }),
      valid: false,
    },
    { engine: 'vega', source: JSON.stringify({ ...chartExample, params: [] }), valid: false },
    { engine: 'wavedrom', source: '{reg:[{bits:999}]}', valid: false },
    { engine: 'wavedrom', source: "{signal:[{wave:'p.'}], __proto__:{}}", valid: false },
    ...mermaidExamples.map((source) => ({ engine: 'mermaid', source, valid: true })),
    ...specs.map((spec) => ({ engine: 'vega', source: JSON.stringify(spec), valid: true })),
    { engine: 'graphviz', source: 'graph G { a -- b }', valid: true },
    { engine: 'mermaid', source: '%%{init: {}}%%\ngraph LR\n a-->b', valid: false },
    { engine: 'graphviz', source: 'graph { a [image="https://example.org/x"] }', valid: false },
    { engine: 'wavedrom', source: '{signal: (()=>[])()}', valid: false },
    {
      engine: 'vega',
      source: '{"mark":"bar","data":{"url":"https://example.org/x"}}',
      valid: false,
    },
  ]
  const failures = await page.evaluate(async (inputs) => {
    const workers = new Map<string, Worker>()
    const issues: number[] = []
    for (const [i, { engine, source, valid }] of inputs.entries()) {
      const worker =
        workers.get(engine) ?? new Worker(`/markdown-workers/${engine}.mjs`, { type: 'module' })
      workers.set(engine, worker)
      const ok = await new Promise<boolean>((resolve) => {
        worker.onmessage = (e) => resolve(typeof e.data === 'string' && e.data.includes('<svg'))
        worker.onerror = () => resolve(false)
        worker.postMessage({ id: `chart${i}`, source, dark: i % 2 === 1 })
      })
      if (ok !== valid) issues.push(i)
    }
    for (const worker of workers.values()) worker.terminate()
    return issues
  }, cases)
  expect(failures).toEqual([])
})

test('range copy, persistent wrapping, mobile menus, folding and fullscreen font', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto(mixed)
  const code = page.locator('[data-title="main.cpp"]')
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText())
  const gutter = code.locator('.md-line-number')
  await expect(gutter.first()).toHaveAttribute('data-number', '5')
  await expect(code.locator('.md-small')).toBeHidden()
  await gutter.nth(1).dblclick()
  expect((await clipboard()).trim()).toBe('int n = 1;')
  await gutter.first().click()
  await gutter.nth(2).click({ modifiers: ['Shift'] })
  await code.getByRole('button', { name: '复制选中行' }).click()
  expect((await clipboard()).split('\n')).toHaveLength(3)
  await code.locator('.code-copy-button').click()
  expect(await clipboard()).toContain('}')
  const long = page.locator('[data-title$="controller.cpp"]')
  const numbers = long.locator('.md-line-number')
  await expect(numbers.first()).toHaveAttribute('data-number', '1')
  await expect(numbers.last()).toHaveAttribute('data-number', '86')
  await page.setViewportSize({ width: 360, height: 810 })
  await expect(long.locator('.code-toolbar')).toHaveCSS('height', '44px')
  await long.getByRole('button', { name: '更多操作' }).click()
  await page.getByRole('menuitemcheckbox', { name: '自动换行' }).click()
  await page.reload()
  await expect(long.locator('pre code')).toHaveCSS('white-space', 'pre-wrap')
  await expect(numbers).toHaveCount(86)
  await long.getByRole('button', { name: '更多操作' }).click()
  await page.getByRole('menuitemcheckbox', { name: '显示行号' }).click()
  await expect(numbers).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(long.locator('pre')).toHaveCSS('max-height', '416px')
  await long.locator('.code-copy-button').click()
  expect(await clipboard()).toContain('counter_85')
  await long.getByRole('button', { name: '全屏查看' }).click()
  const dialog = page.locator('.md-preview[open]')
  await expect(dialog.locator('pre')).toHaveCSS('max-height', 'none')
  await dialog.getByRole('button', { name: '更多操作' }).click()
  await page.getByRole('menuitem', { name: '增大字号' }).click()
  await expect(dialog.locator('pre code')).toHaveCSS('font-size', '15px')
  await page.keyboard.press('Escape')
  await long.getByRole('button', { name: /展开全部代码.*86/ }).click()
  await expect(long.getByRole('button', { name: '收起代码' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
