'use client'

import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react'

import {
  type ListTrafficQuery,
  type ListTrafficResponse,
  listTrafficResponseSchema,
  type PublicTrafficResponse,
  publicTrafficResponseSchema,
} from '@/analytics/public-traffic'

import { requestWikiCounts } from './wiki-traffic-batch'
export function TrafficMetrics({
  labels,
  paths,
  variant = 'compact',
}: Readonly<{
  labels: Readonly<{
    averageTime: string
    bounceRate: string
    pageviews: string
    unavailable: string
    visits: string
  }>
  paths: readonly string[]
  variant?: 'compact' | 'detail'
}>) {
  const { targetRef, metrics } = useTraffic(JSON.stringify({ paths }), publicTrafficResponseSchema)
  const Container = variant === 'detail' ? 'div' : 'span'
  return (
    <Container
      className={variant === 'detail' ? 'min-h-4' : 'inline-block min-h-4 min-w-px'}
      ref={(element) => {
        targetRef.current = element
      }}
      data-traffic-slot
    >
      {renderMetrics(metrics, labels, variant)}
    </Container>
  )
}

function renderMetrics(
  metrics: PublicTrafficResponse | 'unavailable' | undefined,
  labels: Parameters<typeof TrafficMetrics>[0]['labels'],
  variant: 'compact' | 'detail',
) {
  if (metrics === undefined) return null
  if (metrics === 'unavailable')
    return <span className="text-muted-foreground text-xs">{labels.unavailable}</span>
  if (metrics.pageviews === 0 && metrics.visits === 0)
    return <span aria-hidden className="hidden" data-traffic-empty />
  if (variant === 'compact') {
    return (
      <span className="text-muted-foreground text-xs">
        {labels.pageviews}: {metrics.pageviews} · {labels.visits}: {metrics.visits}
      </span>
    )
  }
  return (
    <dl
      className="mt-6 grid max-w-2xl grid-cols-2 overflow-hidden rounded-xl border bg-border sm:grid-cols-4"
      data-traffic-metrics
    >
      <div className="bg-background px-4 py-3">
        <dt className="text-muted-foreground text-xs">{labels.pageviews}</dt>
        <dd className="mt-1 font-semibold text-base tabular-nums">{metrics.pageviews}</dd>
      </div>
      <div className="border-l bg-background px-4 py-3">
        <dt className="text-muted-foreground text-xs">{labels.visits}</dt>
        <dd className="mt-1 font-semibold text-base tabular-nums">{metrics.visits}</dd>
      </div>
      <div className="border-t bg-background px-4 py-3 sm:border-t-0 sm:border-l">
        <dt className="text-muted-foreground text-xs">{labels.bounceRate}</dt>
        <dd className="mt-1 font-semibold text-base tabular-nums">
          {Math.round(metrics.bounceRate * 100)}%
        </dd>
      </div>
      <div className="border-t border-l bg-background px-4 py-3 sm:border-t-0">
        <dt className="text-muted-foreground text-xs">{labels.averageTime}</dt>
        <dd className="mt-1 font-semibold text-base tabular-nums">
          {Math.round(metrics.averageVisitSeconds)}s
        </dd>
      </div>
    </dl>
  )
}

function useTraffic<T>(
  body: string,
  schema: { parse: (input: unknown) => T },
  publicWiki?: string,
) {
  const targetRef = useRef<HTMLElement | null>(null)
  const [metrics, setMetrics] = useState<T | 'unavailable'>()
  useEffect(() => {
    const controller = new AbortController()
    setMetrics(undefined)
    const load = () =>
      (publicWiki
        ? requestWikiCounts(publicWiki, controller.signal)
        : fetch('/api/traffic', {
            body,
            headers: { 'content-type': 'application/json' },
            method: 'POST',
            signal: controller.signal,
          }).then(async (response) => {
            if (!response.ok) throw new Error('unavailable')
            return response.json() as Promise<unknown>
          })
      )
        .then((result) => {
          const metrics = schema.parse(result)
          if (!controller.signal.aborted) setMetrics(metrics)
        })
        .catch((error: unknown) => {
          if (
            !controller.signal.aborted &&
            !(error instanceof DOMException && error.name === 'AbortError')
          )
            setMetrics('unavailable')
        })
    const target = targetRef.current
    // Below-the-fold cards should not contend with article navigation.
    const observer =
      target && typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver((entries) => {
            if (entries.some((entry) => entry.isIntersecting)) {
              observer?.disconnect()
              void load()
            }
          })
        : undefined
    if (observer && target) observer.observe(target)
    else
      queueMicrotask(() => {
        if (!controller.signal.aborted) void load()
      })
    return () => {
      observer?.disconnect()
      controller.abort()
    }
  }, [body, schema, publicWiki])

  return { targetRef, metrics }
}

type ListTrafficContext = {
  labels: Parameters<typeof TrafficMetrics>[0]['labels']
  targetRef: RefObject<HTMLElement | null>
  metrics: ListTrafficResponse | 'unavailable' | undefined
}
const ListContext = createContext<ListTrafficContext | null>(null)

export function ListTraffic({
  children,
  query,
  labels,
  home = false,
}: Readonly<{
  home?: boolean
  children: ReactNode
  query: ListTrafficQuery
  labels: ListTrafficContext['labels']
}>) {
  const { targetRef, metrics } = useTraffic(
    JSON.stringify(query),
    listTrafficResponseSchema,
    'wiki' in query && !query.includePrivate ? query.wiki : undefined,
  )
  return (
    <ListContext.Provider value={{ labels, targetRef, metrics }}>
      {'blog' in query && metrics === 'unavailable' ? (
        <p className="mt-3 text-muted-foreground text-xs">{labels.unavailable}</p>
      ) : null}
      {'blog' in query ? (
        <ol
          className={home ? 'home-latest-items' : 'blog-journal-grid'}
          ref={(element) => {
            targetRef.current = element
          }}
        >
          {children}
        </ol>
      ) : (
        children
      )}
    </ListContext.Provider>
  )
}

// Only the summary observes visibility. Each chapter consumes the same result.
export function ListCounts({ id }: { id?: string }) {
  const context = useContext(ListContext)
  if (!context) return null
  const { metrics, labels, targetRef } = context
  const counts =
    metrics && metrics !== 'unavailable' ? (id ? metrics.entries[id] : metrics.total) : undefined
  if (id && !counts) return null
  return (
    <span
      ref={id ? undefined : targetRef}
      className="inline-block min-h-4 min-w-px text-muted-foreground text-xs tabular-nums"
      data-traffic-slot
    >
      {metrics === 'unavailable' ? (
        labels.unavailable
      ) : counts && (counts.pageviews || counts.visits) ? (
        <>
          {labels.pageviews}: {counts.pageviews} · {labels.visits}: {counts.visits}
        </>
      ) : null}
    </span>
  )
}
