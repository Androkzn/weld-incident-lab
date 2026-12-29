import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw/http'
import { describe, expect, it, vi } from 'vitest'
import { mockUid } from '../../src/mocks/dataset.ts'
import { SESSION_KEY } from '../../src/session/storage.ts'
import { SYNTHETIC_NOTICE } from '../../src/ui/vocabulary.ts'
import { renderApp, seedSession, server, setUpMockApi } from './harness.tsx'

vi.mock('../../src/features/overview/index.tsx', () => import('./fakeViews.tsx'))
vi.mock('../../src/features/review-queue/index.tsx', () => import('./fakeViews.tsx'))
vi.mock('../../src/features/weld-detail/index.tsx', () => import('./fakeViews.tsx'))

setUpMockApi()

describe('sign-in and the guard', () => {
  it('sends a visitor to the first page and brings them back to the address they asked for', async () => {
    const user = userEvent.setup()
    const address = `/welds/${mockUid(1, 0)}?status=out_of_window`
    const { router } = renderApp(address)

    expect(router.url).toBe('/')
    expect(within(screen.getByRole('contentinfo')).getByText(SYNTHETIC_NOTICE)).toBeInTheDocument()
    const button = screen.getByRole('button', { name: 'Sign in as Quality engineer' })
    await waitFor(() => expect(button).toBeEnabled())
    await user.click(button)

    expect(await screen.findByTestId('weld')).toBeInTheDocument()
    expect(router.url).toBe(address)
    expect(sessionStorage.getItem(SESSION_KEY)).toContain('mock.northline.qa')
  })

  it('signs in to the chosen shop', async () => {
    const user = userEvent.setup()
    renderApp('/')
    await user.click(await screen.findByRole('radio', { name: /Harbour Pipe Works/ }))
    await user.click(screen.getByRole('button', { name: 'Sign in as Production manager' }))
    await waitFor(() => expect(screen.getByTestId('counted')).toHaveTextContent('8'))
    expect(screen.getByRole('banner')).toHaveTextContent('Harbour Pipe Works')
  })

  it('preselects the shop with the showcase records', async () => {
    renderApp('/')
    expect(await screen.findByRole('radio', { name: /Northline Fabrication/ })).toBeChecked()
  })

  it.each([
    ['Quality engineer', '/queue?status=out_of_window%2Cnot_verifiable&review=unreviewed', 'Review queue'],
    ['Production manager', '/overview', 'Overview'],
    ['Auditor', '/queue?review=reviewed', 'Decided welds'],
  ])('AC13.6 %s starts on a tab of their own, the only one that is marked', async (role, address, tab) => {
    const user = userEvent.setup()
    const { router } = renderApp('/')
    const button = screen.getByRole('button', { name: `Sign in as ${role}` })
    await waitFor(() => expect(button).toBeEnabled())
    await user.click(button)
    await waitFor(() => expect(router.url).toBe(address))
    expect(screen.getByRole('link', { current: 'page' })).toHaveAccessibleName(tab)
  })

  it('the former sign-in address leads to the first page', async () => {
    const { router } = renderApp('/sign-in')
    await waitFor(() => expect(router.url).toBe('/'))
  })

  it('the product name leads to the first page without ending the session', async () => {
    const user = userEvent.setup()
    seedSession('manager')
    const { router } = renderApp('/overview')
    await user.click(screen.getByRole('link', { name: 'Weld Review' }))
    await waitFor(() => expect(router.url).toBe('/'))
    await user.click(screen.getByRole('link', { name: 'Overview' }))
    expect(await screen.findByTestId('counted')).toBeInTheDocument()
  })

  it('sign out clears the session and does not return to the page left', async () => {
    const user = userEvent.setup()
    seedSession('qa')
    const { router } = renderApp(`/welds/${mockUid(1, 0)}`)
    await user.click(screen.getByRole('button', { name: /^Viewing as Quality engineer/ }))
    await user.click(screen.getByRole('button', { name: 'Sign out' }))
    await waitFor(() => expect(router.url).toBe('/'))
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull()
    const button = await screen.findByRole('button', { name: 'Sign in as Production manager' })
    await waitFor(() => expect(button).toBeEnabled())
    await user.click(button)
    await waitFor(() => expect(router.url).toBe('/overview'))
  })

  it('AC6.1 a 401 from any request ends the session', async () => {
    seedSession('qa')
    server.use(
      http.get('*/v1/welds', () =>
        HttpResponse.json(
          { error: { code: 'unauthorized', message: 'no', requestId: 'r1' } },
          { status: 401 },
        ),
      ),
    )
    const { router } = renderApp('/queue')
    await waitFor(() => expect(router.url).toBe('/'))
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull()
    expect(screen.getByText(/Your session ended/)).toBeInTheDocument()
  })

  it('AC6.1 an expired stored token is discarded', () => {
    sessionStorage.setItem(
      SESSION_KEY,
      JSON.stringify({
        accessToken: 'mock.northline.qa.1',
        expiresAt: '2020-01-01T00:00:00Z',
        user: { name: 'x', role: 'qa', tenant: { slug: 'northline', name: 'n', timeZone: 'UTC' } },
      }),
    )
    const { router } = renderApp('/overview')
    expect(router.url).toBe('/')
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull()
  })

  it('shows a not-found page for an unknown address', () => {
    renderApp('/nothing-here')
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
  })
})
