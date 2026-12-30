'use client'

import dynamic from 'next/dynamic'
import { useLocale } from 'next-intl'
import type { DatasetSnapshot, TechPayload } from '@/personal/contracts'

export const MathStyles = dynamic(() => import('./math-styles'))
const StandardTracker = dynamic(() => import('./personal/tech-tracker').then((m) => m.TechTracker))
const RegionalTracker = dynamic(async () => {
  const { localizeRoadmapText } = await import('@/personal/roadmap-language')
  return function Regional({ initial }: { initial: DatasetSnapshot<TechPayload> }) {
    return <StandardTracker initial={initial} translate={localizeRoadmapText} />
  }
})

export function TechTracker({ initial }: { initial: DatasetSnapshot<TechPayload> }) {
  const locale = useLocale()
  const Tracker = locale === 'zh-hk' || locale === 'zh-tw' ? RegionalTracker : StandardTracker
  return <Tracker initial={initial} />
}

export const BookmarkWorkspace = dynamic(() =>
  import('./bookmark-workspace').then((m) => m.BookmarkWorkspace),
)

export const MusicManagement = dynamic(() =>
  import('./music-management').then((m) => m.MusicManagement),
)

export const WeightTracker = dynamic(() =>
  import('./personal/weight-tracker').then((m) => m.WeightTracker),
)

export const StatsDashboard = dynamic(() =>
  import('./stats-dashboard').then((m) => m.StatsDashboard),
)

export const MusicPage = dynamic(() => import('./music-page').then((m) => m.MusicPage))

export const MoreDirectory = dynamic(() => import('./more-directory').then((m) => m.MoreDirectory))
