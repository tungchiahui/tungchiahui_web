import { render, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import { LockedBlogEntry } from '@/components/blog-index'
import { LockedWikiDocument } from '@/components/locked-wiki-document'
import type { LockedArticleIndexEntry } from '@/server/public-content'

const context = { locale: 'en-us', prefixed: true } as const
const hint = 'Sign in to view'
const entry: LockedArticleIndexEntry = {
  title: 'Private page title',
  canonicalTitle: 'Private page title',
  date: '2026-01-01',
  wikiGroup: null,
  wikiIndex: false,
  chapterOrder: null,
}

it('renders a homepage Blog heading, date and visible lock label without a private link', () => {
  const view = render(
    <ul>
      <LockedBlogEntry context={context} entry={entry} heading="h3" hint={hint} />
    </ul>,
  )
  const card = within(view.getByRole('listitem'))
  expect(card.getByRole('heading', { level: 3 })).toHaveTextContent(entry.title)
  expect(card.getByText(hint)).toBeVisible()
  expect(card.getByText(entry.date ?? '')).toHaveAttribute('datetime', entry.date)
  expect(card.queryByRole('link')).not.toBeInTheDocument()
})

it('renders a locked Wiki homepage card with an expandable outline and no private links', () => {
  const view = render(
    <LockedWikiDocument
      context={context}
      entries={[
        { ...entry, wikiIndex: true },
        { ...entry, title: 'Private chapter title', chapterOrder: '0100' },
      ]}
      publicGroup={undefined}
      labels={{
        hint,
        expand: 'Expand',
        collapse: 'Collapse',
        overview: 'Overview',
        chapterCount: String,
      }}
      variant="home"
    />,
  )
  const card = view.container.querySelector('details')
  expect(card).toHaveAttribute('data-wiki-document', 'home')
  expect(card?.querySelector('summary')).toHaveTextContent(hint)
  expect(card?.querySelectorAll('.wiki-locked-chapter')).toHaveLength(2)
  expect(card?.querySelector('a')).toBeNull()
})
