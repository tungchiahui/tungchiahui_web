import { Lock } from 'lucide-react'

export function LockedArticleMark({
  hint,
  showLabel = false,
}: {
  hint: string
  showLabel?: boolean
}) {
  return (
    <span className={showLabel ? 'locked-article-badge' : undefined} title={hint}>
      <Lock aria-hidden size={14} strokeWidth={1.7} />
      <span className={showLabel ? undefined : 'sr-only'}>{hint}</span>
    </span>
  )
}

export function LockedArticleHeading({
  title,
  hint,
  heading: Heading = 'h2',
}: {
  title: string
  hint: string
  heading?: 'h2' | 'h3'
}) {
  return (
    <div className="locked-article-heading">
      <Heading>{title}</Heading> <LockedArticleMark hint={hint} showLabel />
    </div>
  )
}
