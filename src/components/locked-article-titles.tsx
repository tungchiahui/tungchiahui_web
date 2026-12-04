import { Lock } from 'lucide-react'

export function LockedArticleMark({ hint }: { hint: string }) {
  return (
    <span title={hint}>
      <Lock aria-hidden size={14} strokeWidth={1.7} />
      <span className="sr-only">{hint}</span>
    </span>
  )
}
