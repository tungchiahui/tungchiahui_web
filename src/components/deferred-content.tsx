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
