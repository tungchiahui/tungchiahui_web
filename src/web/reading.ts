import { readingSchema } from '@/content/reading'
import { isProjectPreview } from '@/projects/contracts'
import type { PublicDocumentSummary as Doc } from '@/server/public-content'
import { documentDate } from './content-compatibility'

export function readingMetadata(doc: Doc) {
  return readingSchema.parse(doc.rawFrontmatter.reading ?? {})
}

export function needsReview(date: string | undefined, now = new Date()) {
  if (!date) return false
  const threshold = new Date(now)
  threshold.setUTCFullYear(now.getUTCFullYear() - 1)
  return date < threshold.toISOString().slice(0, 10)
}

export function timelineDate(doc: Doc) {
  const period = doc.rawFrontmatter.projectPeriod
  return typeof period === 'string' ? period.slice(0, 7) : documentDate(doc)
}

export function discoverable(doc: Doc) {
  return doc.rawFrontmatter.visibility !== 'private' && !isProjectPreview(doc.rawFrontmatter)
}

// Match complete technology names, including common Chinese titles without spaces.
const keywords =
  /(?<![a-z0-9])(?:ROS[12]?|STM32|ESP32|FreeRTOS|Linux|Ubuntu|OpenCV|Python|C\+\+|Qt[56]?|Nav2|Docker|SLAM|RoboMaster|Flutter|CAN|PID|Markdown|Next\.js)(?![a-z0-9])|机器人|导航|世界模型|嵌入式|深度学习|传感器|体脂秤/giu

export function topics(doc: Doc) {
  const meta = readingMetadata(doc)
  const text = [
    doc.canonicalTitle ?? doc.title,
    doc.summary,
    doc.wikiGroupTitle,
    doc.sourcePath.split('/')[2],
  ].join(' ')
  const project = doc.rawFrontmatter.project
  const tags =
    project && typeof project === 'object' && !Array.isArray(project) && Array.isArray(project.tags)
      ? project.tags.filter((tag): tag is string => typeof tag === 'string')
      : []
  return new Map(
    [...(meta.topics ?? []), ...tags, ...(text.match(keywords) ?? [])].map((label) => [
      label.toLowerCase(),
      label,
    ]),
  )
}

export function relatedDocuments(current: Doc, documents: readonly Doc[]) {
  const labels = topics(current)
  const routes = new Set(readingMetadata(current).related)
  return documents
    .filter((doc) => doc.id !== current.id && discoverable(doc))
    .map((doc) => {
      const shared = Array.from(topics(doc).keys())
        .filter((key) => labels.has(key))
        .map((key) => labels.get(key) ?? key)
      const reference = routes.has(doc.routePath)
      const backlink = readingMetadata(doc).related?.includes(current.routePath) ?? false
      const score = Number(reference || backlink) * 100 + shared.length
      return { doc, reference, backlink, score, shared }
    })
    .filter((item) => item.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        Number(a.doc.contentType === current.contentType) -
          Number(b.doc.contentType === current.contentType) ||
        (timelineDate(b.doc) ?? '').localeCompare(timelineDate(a.doc) ?? '') ||
        a.doc.routePath.localeCompare(b.doc.routePath),
    )
}
