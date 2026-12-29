import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { startOfDay } from '../../src/features/review-queue/dates.ts'
import { periodDates } from '../../src/queue/period.ts'
import { renderApp, seedSession, setUpMockApi } from './harness.tsx'

vi.mock('../../src/features/overview/index.tsx', () => import('./fakeViews.tsx'))
vi.mock('../../src/features/review-queue/index.tsx', () => import('./fakeViews.tsx'))
vi.mock('../../src/features/weld-detail/index.tsx', () => import('./fakeViews.tsx'))

const api = setUpMockApi()

/** The zone of the shop in the mock data. */
const SHOP_ZONE = 'America/Vancouver'

const summaryQueries = () =>
  api.requests
    .map((request) => new URL(request.url))
    .filter((url) => url.pathname === '/v1/summary')
    .map((url) => Object.fromEntries(url.searchParams))

const days = () => (screen.getByTestId('days').textContent ?? '').split(' ')

describe('period dates', () => {
  it('AC0.2 ends at the newest record and starts at midnight in the shop zone', () => {
    // Not Vancouver: British Columbia changed its rules in 2026, and time zone tables differ on it.
    // 05:00 UTC on 28 December is 21:00 on the 27th in Los Angeles, so 7 days start on the 21st there.
    expect(periodDates('7d', '2026-12-28T05:00:00Z', 'America/Los_Angeles')).toEqual({
      from: '2026-12-21T08:00:00.000Z',
      to: '2026-12-28T05:00:00Z',
    })
    expect(periodDates('7d', '2026-12-28T05:00:00Z', 'UTC').from).toBe('2026-12-22T00:00:00.000Z')
  })

  it('AC0.2 follows a clock change inside the period', () => {
    // Summer time there began on 8 March 2026.
    expect(periodDates('7d', '2026-03-10T20:00:00Z', 'America/Los_Angeles').from).toBe(
      '2026-03-04T08:00:00.000Z',
    )
    expect(periodDates('7d', '2026-03-16T20:00:00Z', 'America/Los_Angeles').from).toBe(
      '2026-03-10T07:00:00.000Z',
    )
  })

  it('AC0.2 all time, or no records yet, has no dates', () => {
    expect(periodDates('all', '2026-12-28T05:00:00Z', 'UTC')).toEqual({})
    expect(periodDates('30d', null, 'UTC')).toEqual({})
  })
})

describe('overview page', () => {
  it('AC0.2 defaults to 30 days ending at the newest record, whatever the browser clock says', async () => {
    seedSession('manager')
    renderApp('/overview')
    await waitFor(() => expect(screen.getByTestId('overview-phase')).toHaveTextContent('ready'))
    expect(screen.getByTestId('period')).toHaveTextContent('30d')
    // One request, and never one without dates while the newest record is still unknown.
    expect(summaryQueries()).toEqual([
      { from: startOfDay('2026-11-29', SHOP_ZONE), to: '2026-12-28T11:30:00.000Z' },
    ])
  })

  it('AC0.1 keeps the period in the URL', async () => {
    const user = userEvent.setup()
    seedSession('manager')
    const first = renderApp('/overview')
    await user.click(await screen.findByRole('button', { name: '7 days' }))
    expect(first.router.url).toBe('/overview?period=7d')
    await waitFor(() => expect(days()).toHaveLength(7))
    expect(days()[0]).toBe('2026-12-22')

    first.unmount()
    renderApp('/overview?period=all')
    expect(await screen.findByTestId('period')).toHaveTextContent('all')
    await waitFor(() => expect(screen.getByTestId('counted')).toHaveTextContent('120'))
  })

  it('AC0.3 a figure links to exactly the welds it counts', async () => {
    const user = userEvent.setup()
    seedSession('manager')
    const { router } = renderApp('/overview?period=7d')
    await waitFor(() => expect(screen.getByTestId('overview-phase')).toHaveTextContent('ready'))
    const counted = Number(screen.getByTestId('counted').textContent)
    expect(screen.getByRole('link', { name: 'own dates' })).toHaveAttribute(
      'href',
      '/queue?from=2026-01-01T00%3A00%3A00Z',
    )

    await user.click(screen.getByRole('link', { name: 'every weld' }))
    expect(router.url).toContain(encodeURIComponent(startOfDay('2026-12-22', SHOP_ZONE)))
    expect(router.url).toContain('to=2026-12-28T11')
    await waitFor(() => expect(screen.getByTestId('phase')).toHaveTextContent('ready'))
    while (screen.getByTestId('hasMore').textContent === 'true') {
      const before = screen.getByTestId('count').textContent
      await user.click(screen.getByRole('button', { name: 'load more' }))
      await waitFor(() => expect(screen.getByTestId('count').textContent).not.toBe(before))
    }
    expect(screen.getByTestId('count')).toHaveTextContent(String(counted))
  })

  it('AC0.3 all time without filters links to the whole queue, not to the default view', async () => {
    seedSession('manager')
    renderApp('/overview?period=all')
    await waitFor(() => expect(screen.getByTestId('overview-phase')).toHaveTextContent('ready'))
    expect(screen.getByRole('link', { name: 'every weld' })).toHaveAttribute('href', '/queue?view=all')
  })
})
