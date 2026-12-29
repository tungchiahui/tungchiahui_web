'use client'

import dynamic from 'next/dynamic'

// Isolate the editor's OpenCC dictionaries and the health charts from public readers.
export const TechTracker = dynamic(() =>
  import('./tech-tracker').then((module) => module.TechTracker),
)
export const WeightTracker = dynamic(() =>
  import('./weight-tracker').then((module) => module.WeightTracker),
)
