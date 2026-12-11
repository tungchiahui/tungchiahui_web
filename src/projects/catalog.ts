import type { PublicDocument, PublicDocumentSummary } from '../server/public-content'
import { projectMetadataSchema, projectPeriodSchema } from './contracts'

export function projectMetadata(document: Pick<PublicDocument, 'rawFrontmatter'>) {
  return projectMetadataSchema.parse(document.rawFrontmatter.project ?? {})
}

export function projectPeriod(document: Pick<PublicDocument, 'rawFrontmatter'>) {
  const period = projectPeriodSchema.safeParse(document.rawFrontmatter.projectPeriod)
  return period.success ? period.data : undefined
}

function compareProjectOrder(a: PublicDocumentSummary, b: PublicDocumentSummary) {
  const left = projectMetadata(a)
  const right = projectMetadata(b)
  return (
    Number(right.featured) - Number(left.featured) ||
    left.order - right.order ||
    (b.sourceUpdatedAt?.getTime() ?? 0) - (a.sourceUpdatedAt?.getTime() ?? 0) ||
    a.routePath.localeCompare(b.routePath, 'en')
  )
}

export function orderedProjects<Document extends PublicDocumentSummary>(
  documents: readonly Document[],
) {
  return documents
    .filter((document) => document.contentType === 'project')
    .toSorted(
      (a, b) =>
        (projectPeriod(b) ?? '').slice(0, 7).localeCompare((projectPeriod(a) ?? '').slice(0, 7)) ||
        compareProjectOrder(a, b),
    )
}

export function featuredProjects<Document extends PublicDocumentSummary>(
  documents: readonly Document[],
) {
  return documents
    .filter((document) => document.contentType === 'project' && projectMetadata(document).featured)
    .toSorted(compareProjectOrder)
    .slice(0, 4)
}
