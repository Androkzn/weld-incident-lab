import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { currentTab } from '../../src/layout/currentTab.ts'
import { mockUid } from '../../src/mocks/dataset.ts'
import { renderApp, seedSession, setUpMockApi } from './harness.tsx'

vi.mock('../../src/features/overview/index.tsx', () => import('./fakeViews.tsx'))
vi.mock('../../src/features/review-queue/index.tsx', () => import('./fakeViews.tsx'))
vi.mock('../../src/features/weld-detail/index.tsx', () => import('./fakeViews.tsx'))

setUpMockApi()

/** Every tab that is marked, with its aria-current. */
const marked = () =>
  within(screen.getByRole('navigation', { name: 'Main' }))
    .getAllByRole('link')
    .filter((tab) => tab.hasAttribute('aria-current'))
    .map((tab) => [tab.textContent, tab.getAttribute('aria-current')])

describe('the tab of an address', () => {
  const weld = `/welds/${mockUid(1, 0)}`

  it.each([
    ['/overview', '', 'manager', 'page'],
    ['/overview/', '?period=90d', 'manager', 'page'],
    ['/queue', '', 'qa', 'page'],
    ['/queue', '?status=out_of_window&review=unreviewed', 'qa', 'page'],
    ['/queue', '?view=all', 'qa', 'page'],
    ['/queue', '?review=mistyped', 'qa', 'page'],
    ['/queue', '?review=reviewed', 'auditor', 'page'],
    ['/queue', '?cellId=1&review=reviewed', 'auditor', 'page'],
    [weld, '', 'qa', true],
    [weld, '?review=unreviewed', 'qa', true],
    [weld, '?cellId=1&review=reviewed', 'auditor', true],
  ])('AC13.6 %s%s belongs to the tab of %s', (pathname, search, role, mark) => {
    expect(currentTab(pathname, search)).toEqual({ role, mark })
  })

  it.each(['/', '/nothing-here', '/welds'])('AC13.6 %s belongs to none', (pathname) => {
    expect(currentTab(pathname, '?review=reviewed')).toBeNull()
  })
})

describe('the tabs in the header', () => {
  it('AC13.6 are the same for every role, in the same order', () => {
    seedSession('manager')
    renderApp('/')
    const tabs = within(screen.getByRole('navigation', { name: 'Main' })).getAllByRole('link')
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      'Overview',
      'Review queue',
      'Decided welds',
      'Playbook',
    ])
    expect(marked()).toEqual([])
  })

  it('AC19.2 the playbook has a tab of its own', async () => {
    seedSession('auditor')
    renderApp('/playbook')
    expect(await screen.findByRole('heading', { level: 1, name: 'Playbook' })).toBeInTheDocument()
    expect(marked()).toEqual([['Playbook', 'page']])
  })

  it.each([
    ['Review queue', 'Back to the review queue'],
    ['Decided welds', 'Back to the decided welds'],
  ])('AC13.6 "%s" stays marked on a weld opened from it, and the way back says so', async (tab, back) => {
    const user = userEvent.setup()
    seedSession('auditor')
    const { router } = renderApp('/overview')
    expect(marked()).toEqual([['Overview', 'page']])

    await user.click(screen.getByRole('link', { name: tab }))
    const firstWeld = await screen.findByRole('link', { name: 'open first' })
    expect(marked()).toEqual([[tab, 'page']])
    const list = router.url

    await user.click(firstWeld)
    expect(await screen.findByTestId('weld')).toBeInTheDocument()
    expect(marked()).toEqual([[tab, 'true']])

    await user.click(screen.getByRole('link', { name: back }))
    expect(router.url).toBe(list)
    expect(marked()).toEqual([[tab, 'page']])
  })
})
