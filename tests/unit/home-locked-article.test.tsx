import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { afterEach, expect, it, vi } from 'vitest'
import { AccountButton } from '@/components/account-button'
import { HomeLockedArticle } from '@/components/home-locked-article'
import messages from '../../messages/en-us.json'

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => router }))

const labels = {
  login: 'Sign in',
  logout: 'Sign out',
  username: 'Username',
  password: 'Password',
  submit: 'Submit',
  cancel: 'Cancel',
  failed: 'Sign-in failed',
  logoutFailed: 'Sign-out failed',
}
const account = { username: 'reader', role: 'user' }
const articlePath = '/wiki/private-page'
const articleTitle = 'A private chapter'

function homePreview() {
  return render(
    <NextIntlClientProvider locale="en-us" messages={messages} timeZone="Asia/Shanghai">
      <AccountButton labels={labels} />
      <HomeLockedArticle
        context={{ locale: 'en-us', prefixed: true }}
        type="wiki"
        title={articleTitle}
        label={articleTitle}
      />
    </NextIntlClientProvider>,
  )
}

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  localStorage.clear()
})

it('opens the shared sign-in dialog then continues to the localized private article', async () => {
  let signedIn = false
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, options?: RequestInit) => {
      if (url === '/api/ops/auth/session') {
        if (options?.method === 'POST') signedIn = true
        return Response.json({ authenticated: signedIn, account: signedIn ? account : null })
      }
      return signedIn
        ? Response.json({ documents: [{ title: articleTitle, routePath: articlePath }] })
        : new Response(null, { status: 404 })
    }),
  )
  const preview = homePreview()
  expect(preview.container.outerHTML).not.toContain(articlePath)
  fireEvent.click(screen.getByRole('button', { name: new RegExp(articleTitle) }))
  const dialog = within(await screen.findByRole('dialog', { name: labels.login }))
  expect(router.push).not.toHaveBeenCalled()
  fireEvent.change(dialog.getByLabelText(labels.username), { target: { value: 'reader' } })
  fireEvent.change(dialog.getByLabelText(labels.password), { target: { value: 'test-password' } })
  fireEvent.click(dialog.getByRole('button', { name: labels.submit }))
  await waitFor(() => expect(router.push).toHaveBeenCalledExactlyOnceWith(`/en-us${articlePath}`))
  expect(router.refresh).not.toHaveBeenCalled()
})

it('lets signed-in readers choose from the index when titles are identical', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/api/ops/auth/session') return Response.json({ authenticated: true, account })
      return Response.json({
        documents: [
          { title: articleTitle, routePath: articlePath },
          { title: articleTitle, routePath: '/wiki/another-private-page' },
        ],
      })
    }),
  )
  homePreview()
  fireEvent.click(screen.getByRole('button', { name: new RegExp(articleTitle) }))
  await waitFor(() => expect(router.push).toHaveBeenCalledExactlyOnceWith('/en-us/wiki'))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})
