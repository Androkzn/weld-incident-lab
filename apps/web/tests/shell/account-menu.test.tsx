import { ROUTES } from '@weld/contracts'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw/http'
import { describe, expect, it, vi } from 'vitest'
import { mockUid } from '../../src/mocks/dataset.ts'
import { SESSION_KEY } from '../../src/session/storage.ts'
import { renderApp, seedSession, server, setUpMockApi } from './harness.tsx'

vi.mock('../../src/features/overview/index.tsx', () => import('./fakeViews.tsx'))
vi.mock('../../src/features/review-queue/index.tsx', () => import('./fakeViews.tsx'))
vi.mock('../../src/features/weld-detail/index.tsx', () => import('./fakeViews.tsx'))

const mockApi = setUpMockApi()

const trigger = () => screen.getByRole('button', { name: /^Viewing as/ })
const group = (name: string) => within(screen.getByRole('group', { name }))
const failWith = (status: number, code: string) => () =>
  HttpResponse.json({ error: { code, message: 'It did not work.', requestId: 'r1' } }, { status })

/** The app at `address`, with the menu open and its choices loaded. */
async function openMenu(address: string) {
  const user = userEvent.setup()
  const app = renderApp(address)
  await user.click(trigger())
  await screen.findByRole('group', { name: 'View as' })
  return { ...app, user }
}

describe('the account menu', () => {
  it('AC13.3 names the role and the shop, and marks both among the choices', async () => {
    seedSession('auditor', 'harbour')
    await openMenu('/overview')
    expect(trigger()).toHaveAccessibleName(/^Viewing as Auditor, harbour/)
    expect(trigger()).toHaveAttribute('aria-expanded', 'true')
    expect(group('View as').getAllByRole('button')).toHaveLength(3)
    expect(group('View as').getByRole('button', { current: true })).toHaveTextContent('Auditor')
    expect(group('Shop').getByRole('button', { current: true })).toHaveTextContent('Harbour Pipe Works')
  })

  it('AC13.3 changes the role, opens the page of the new one and gives its rights', async () => {
    seedSession('qa')
    const { router, user } = await openMenu(`/welds/${mockUid(1, 0)}`)
    expect(await screen.findByTestId('canReview')).toHaveTextContent('true')

    mockApi.requests = []
    await user.click(group('View as').getByRole('button', { name: /^Production manager/ }))

    await waitFor(() => expect(router.url).toBe('/overview'))
    expect(trigger()).toHaveAccessibleName(/^Viewing as Production manager/)
    expect(sessionStorage.getItem(SESSION_KEY)).toContain('mock.northline.manager')
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
    expect(trigger()).toHaveFocus()

    // The weld of before, in the new role: read again, and without the right to decide.
    act(() => void router.navigate?.(-1))
    expect(await screen.findByTestId('canReview')).toHaveTextContent('false')
    const reads = mockApi.requests.filter((request) => request.url.includes('/v1/welds/'))
    expect(reads.length).toBeGreaterThan(0)
    for (const read of reads) expect(read.headers.get('authorization')).toContain('manager')
  })

  it.each([
    ['Quality engineer', '/queue?status=out_of_window%2Cnot_verifiable&review=unreviewed', 'manager'],
    ['Auditor', '/queue?review=reviewed', 'qa'],
  ] as const)('AC13.3 opens the page of %s from any page', async (role, address, before) => {
    seedSession(before)
    const { router, user } = await openMenu('/queue?cellId=1')
    await user.click(group('View as').getByRole('button', { name: new RegExp(`^${role}`) }))
    await waitFor(() => expect(router.url).toBe(address))
    expect(trigger()).toHaveAccessibleName(new RegExp(`^Viewing as ${role}`))
  })

  it('AC13.3 changes the shop, starts at the start page and shows nothing of the last shop', async () => {
    seedSession('qa')
    const { router, user } = await openMenu('/queue')
    // On its way through the empty address the page has no list at all, and so no rows either.
    const rows = () => screen.queryByTestId('uids')?.textContent ?? ''
    await waitFor(() => expect(rows()).not.toBe(''))
    const [startPage, lastRows] = [router.url, rows()]

    let answer = () => {}
    const held = new Promise<void>((resolve) => (answer = resolve))
    // Resolves to nothing, so the usual handler answers once it is let go.
    server.use(http.get(`*${ROUTES.welds}`, () => held))
    await user.click(group('Shop').getByRole('button', { name: /^Harbour Pipe Works/ }))

    await waitFor(() => expect(trigger()).toHaveAccessibleName(/Harbour Pipe Works/))
    expect(rows()).toBe('')
    answer()
    await waitFor(() => expect(rows()).not.toBe(''))
    expect(rows()).not.toBe(lastRows)
    expect(router.url).toBe(startPage)
  })

  it('AC13.3 leaves a weld of the last shop when the shop changes', async () => {
    seedSession('manager')
    const { router, user } = await openMenu(`/welds/${mockUid(1, 0)}`)
    await user.click(group('Shop').getByRole('button', { name: /^Harbour Pipe Works/ }))
    await waitFor(() => expect(router.url).toBe('/overview'))
  })

  it('AC13.3 only closes when the current role is chosen', async () => {
    seedSession('qa')
    const { user } = await openMenu('/overview')
    await user.click(group('View as').getByRole('button', { name: /^Quality engineer/ }))
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
    expect(mockApi.requests.filter((request) => request.method === 'POST')).toHaveLength(0)
  })

  it('AC13.3 closes on Escape and gives the focus back', async () => {
    seedSession('qa')
    const { user } = await openMenu('/overview')
    await user.tab()
    expect(group('View as').getByRole('button', { name: /^Quality engineer/ })).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
    expect(trigger()).toHaveFocus()
    expect(trigger()).toHaveAttribute('aria-expanded', 'false')
  })

  it('AC13.3 closes when the user clicks elsewhere or tabs out of it', async () => {
    seedSession('qa')
    const { user } = await openMenu('/overview')
    await user.click(screen.getByRole('main'))
    expect(screen.queryByRole('group')).not.toBeInTheDocument()

    await user.click(trigger())
    screen.getByRole('button', { name: 'Sign out' }).focus()
    await user.tab()
    expect(screen.getByRole('link', { name: 'Overview' })).toHaveFocus()
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
  })

  it('AC13.3 says why a change failed and keeps the session', async () => {
    seedSession('qa')
    server.use(http.post(`*${ROUTES.demoSession}`, failWith(503, 'unavailable')))
    const { user } = await openMenu('/overview')
    await user.click(group('View as').getByRole('button', { name: /^Auditor/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('It did not work. (request r1)')
    expect(sessionStorage.getItem(SESSION_KEY)).toContain('mock.northline.qa')
    expect(group('View as').getByRole('button', { name: /^Auditor/ })).toHaveFocus()
  })

  it('AC13.3 offers only sign-out where there is no demo sign-in', async () => {
    seedSession('qa')
    server.use(http.get(`*${ROUTES.demoOptions}`, failWith(404, 'not_found')))
    const user = userEvent.setup()
    renderApp('/overview')
    await screen.findByTestId('counted')
    await user.click(trigger())
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument()
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
  })
})

it('a first sign-in keeps the public data that is already there', async () => {
  const user = userEvent.setup()
  renderApp('/')
  const button = screen.getByRole('button', { name: 'Sign in as Production manager' })
  await waitFor(() => expect(button).toBeEnabled())
  await user.click(button)
  await user.click(await screen.findByRole('button', { name: /^Viewing as/ }))
  expect(await screen.findByRole('group', { name: 'View as' })).toBeInTheDocument()
  expect(mockApi.requests.filter((request) => request.url.endsWith(ROUTES.demoOptions))).toHaveLength(1)
})
