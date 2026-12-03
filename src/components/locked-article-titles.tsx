import { Lock } from 'lucide-react'

export function LockedArticleTitles({
  titles,
  heading,
  hint,
}: {
  titles: readonly string[]
  heading: string
  hint: string
}) {
  if (!titles.length) return null

  return (
    <section aria-label={heading} className="my-5 rounded-xl border bg-card px-4 py-3 sm:px-5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="font-semibold text-sm">{heading}</h2>
        <p className="text-muted-foreground text-xs">{hint}</p>
      </div>
      <ul className="mt-2 divide-y border-t">
        {titles.map((title) => (
          <li key={title} className="flex items-start gap-2.5 py-2 leading-5 text-sm">
            <Lock aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 wrap-anywhere">{title}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
