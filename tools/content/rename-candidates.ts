import { execFileSync } from 'node:child_process'
import { z } from 'zod'
import { contentSourcePathSchema } from '../../src/content/contracts'
import { legacyContentAliases } from '../../src/content/legacy-aliases'
import { blogRoute, parseFrontmatter, wikiRoute } from '../../src/content/markdown'

const [root, before, after] = z
  .tuple([
    z.string().min(1),
    z.string().regex(/^[a-f0-9]{7,40}$/u),
    z.string().regex(/^[a-f0-9]{7,40}$/u),
  ])
  .parse(process.argv.slice(2))

function git(...args: string[]) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
}

function route(commit: string, path: string) {
  return path.startsWith('content/wiki/')
    ? wikiRoute(path)
    : blogRoute(path, parseFrontmatter(git('show', `${commit}:${path}`)).path)
}

const roots = ['content/posts', 'content/wiki']
const current = new Set<string>()
for (const path of git('ls-tree', '-rz', '--name-only', after, '--', ...roots).split('\0')) {
  if (!contentSourcePathSchema.safeParse(path).success) continue
  const target = route(after, path)
  if (current.has(target)) throw new Error(`Duplicate route in target snapshot: ${target}`)
  current.add(target)
}

const fields = git(
  'diff',
  '-z',
  '--name-status',
  '--find-renames',
  '--diff-filter=R',
  before,
  after,
  '--',
  ...roots,
).split('\0')
const candidates = []
const sources = new Set<string>()
const targets = new Set<string>()
for (let i = 0; i < fields.length - 1; i += 3) {
  const [status, from, to] = z
    .tuple([z.string().regex(/^R\d{3}$/u), z.string(), z.string()])
    .parse(fields.slice(i, i + 3))
  if (
    !contentSourcePathSchema.safeParse(from).success ||
    !contentSourcePathSchema.safeParse(to).success
  )
    continue
  const aliasPath = route(before, from)
  const canonicalRoute = route(after, to)
  if (aliasPath === canonicalRoute) continue
  const known = legacyContentAliases.find((entry) => entry.aliasPath === aliasPath)
  if (
    current.has(aliasPath) ||
    !current.has(canonicalRoute) ||
    (known && known.canonicalRoute !== canonicalRoute) ||
    legacyContentAliases.some((entry) => entry.aliasPath === canonicalRoute) ||
    sources.has(aliasPath) ||
    targets.has(canonicalRoute)
  ) {
    throw new Error(`Conflicting rename: ${from} -> ${to}`)
  }
  sources.add(aliasPath)
  targets.add(canonicalRoute)
  candidates.push({ status, aliasPath, canonicalRoute })
}
console.log(JSON.stringify(candidates, null, 2))
