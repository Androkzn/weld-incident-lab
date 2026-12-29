import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw/http'
import { describe, expect, it, vi } from 'vitest'
import { formatDateTime } from '../../src/ui/format.ts'
import { LAST_INGESTED_AT } from '../../src/mocks/dataset.ts'
import { renderApp, seedSession, server, setUpMockApi } from './harness.tsx'

vi.mock('../../src/features/overview/index.tsx', () => import('./fakeViews.tsx'))
vi.mock('../../src/features/review-queue/index.tsx', () => import('./fakeViews.tsx'))
vi.mock('../../src/features/weld-detail/index.tsx', () => import('./fakeViews.tsx'))

const api = setUpMockApi()

const count = () => screen.getByTestId('count').textContent
const filters = (): unknown => JSON.parse(screen.getByTestId('filters').textContent ?? '')
const ready = (rows: string) => waitFor(() => expect(count()).toBe(rows))

const queries = (path: string) =>
  api.requests.map((request) => new URL(request.url)).filter((url) => url.pathname === path)

describe('review queue page', () => {
  it('AC1.2 reads the filters from the URL and sends them to the list and the counts', async () => {
    seedSession('qa')
    renderApp('/queue?status=out_of_window,not_verifiable&from=2026-12-20T00:00:00Z&cellId=1&wpsId=oops')
    await waitFor(() => expect(screen.getByTestId('phase')).toHaveTextContent('ready'))

    expect(filters()).toEqual({
      status: ['out_of_window', 'not_verifiable'],
      cellId: 1,
      from: '2026-12-20T00:00:00Z',
    })
    expect(queries('/v1/welds')[0]?.searchParams.get('status')).toBe('out_of_window,not_verifiable')
    await waitFor(() => expect(queries('/v1/totals')).toHaveLength(1))
    expect(queries('/v1/totals')[0]?.search).toBe('?from=2026-12-20T00%3A00%3A00Z')
  })

  it('AC1.6 the list does not wait for the counts, and never asks for the whole overview', async () => {
    seedSession('qa')
    server.use(http.get('*/v1/totals', () => new Promise<never>(() => undefined)))
    renderApp('/queue?view=all')
    await ready('50')
    expect(screen.getByTestId('phase')).toHaveTextContent('ready')
    expect(screen.getByTestId('awaiting')).toHaveTextContent('loading')
    expect(queries('/v1/summary')).toEqual([])
  })

  it('AC8.3 a busy service is named as busy, the list stays, and trying again brings the counts', async () => {
    const user = userEvent.setup()
    seedSession('qa')
    const busy = {
      error: {
        code: 'overloaded',
        message: 'The service is busy. Try again in a moment.',
        requestId: 'req-7',
      },
    }
    server.use(
      http.get(
        '*/v1/totals',
        () => HttpResponse.json(busy, { status: 503, headers: { 'retry-after': '2' } }),
        { once: true },
      ),
    )
    renderApp('/queue?view=all')
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The service is busy. Try again in a moment. (request req-7)',
    )
    await ready('50')
    expect(screen.getByTestId('awaiting')).toHaveTextContent('not available')

    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.getByTestId('awaiting')).toHaveTextContent(/^\d+$/))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('AC1.2 changing, back, forward and reload give the view the URL names', async () => {
    const user = userEvent.setup()
    seedSession('qa')
    const first = renderApp('/queue?view=all')
    await ready('50')

    await user.click(screen.getByRole('button', { name: 'filter' }))
    expect(first.router.url).toBe('/queue?status=out_of_window&hasVideo=false')
    await waitFor(() => expect(filters()).toEqual({ status: ['out_of_window'], hasVideo: false }))
    await waitFor(() => expect(screen.getByTestId('phase')).toHaveTextContent('ready'))
    const filtered = screen.getByTestId('uids').textContent

    await act(async () => first.router.navigate?.(-1))
    expect(filters()).toEqual({})
    await act(async () => first.router.navigate?.(1))
    expect(filters()).toEqual({ status: ['out_of_window'], hasVideo: false })

    const address = first.router.url
    first.unmount()
    renderApp(address)
    await waitFor(() => expect(screen.getByTestId('uids').textContent).toBe(filtered))
  })

  it('AC1.3 pages accumulate through the cursor and reset when the filters change', async () => {
    const user = userEvent.setup()
    seedSession('manager')
    const { router } = renderApp('/queue?view=all')
    await ready('50')

    await user.click(screen.getByRole('button', { name: 'load more' }))
    await ready('100')
    await user.click(screen.getByRole('button', { name: 'load more' }))
    await ready('120')
    expect(screen.getByTestId('hasMore')).toHaveTextContent('false')
    const uids = (screen.getByTestId('uids').textContent ?? '').split(' ')
    expect(new Set(uids).size).toBe(120)

    await user.click(screen.getByRole('button', { name: 'filter' }))
    await waitFor(() => expect(screen.getByTestId('phase')).toHaveTextContent('ready'))
    await user.click(screen.getByRole('button', { name: 'clear' }))
    expect(router.url).toBe('/queue?view=all')
    await ready('50')
  })

  it('AC1.5 the navigation opens the flagged welds awaiting review, and Back leaves them', async () => {
    const user = userEvent.setup()
    seedSession('qa')
    const { router } = renderApp('/overview')
    await user.click(screen.getByRole('link', { name: 'Review queue' }))
    await waitFor(() => expect(screen.getByTestId('phase')).toHaveTextContent('ready'))

    expect(router.url).toBe('/queue?status=out_of_window%2Cnot_verifiable&review=unreviewed')
    expect(filters()).toEqual({ status: ['out_of_window', 'not_verifiable'], review: 'unreviewed' })
    // The unfiltered list is never asked for on the way.
    expect(queries('/v1/welds').map((url) => url.searchParams.get('review'))).toEqual(['unreviewed'])
    await act(async () => router.navigate?.(-1))
    expect(router.url).toBe('/overview')
  })

  it('AC1.2 clearing the filters shows everything and says so in the URL', async () => {
    const user = userEvent.setup()
    seedSession('qa')
    const { router } = renderApp('/queue')
    await waitFor(() => expect(screen.getByTestId('phase')).toHaveTextContent('ready'))
    await user.click(screen.getByRole('button', { name: 'clear' }))

    expect(router.url).toBe('/queue?view=all')
    expect(filters()).toEqual({})
    await ready('50')
  })

  it('AC1.2 finds a weld by its exact number', async () => {
    seedSession('qa')
    renderApp('/queue?find=W-990001')
    await ready('1')
    expect(filters()).toEqual({ find: 'W-990001' })
    expect(queries('/v1/welds')[0]?.search).toBe('?find=W-990001')
  })

  it('AC11.2 shows when data was last received', async () => {
    seedSession('qa')
    renderApp('/queue')
    expect(
      await screen.findByText(`Data last received ${formatDateTime(LAST_INGESTED_AT, 'America/Vancouver')}`),
    ).toBeInTheDocument()
  })

  it('AC10.1 a response that does not match the contract is reported, not rendered', async () => {
    seedSession('qa')
    server.use(http.get('*/v1/welds', () => HttpResponse.json({ items: [{ uid: 5 }], nextCursor: null })))
    renderApp('/queue')
    await waitFor(() => expect(screen.getByTestId('phase')).toHaveTextContent('error'))
    expect(screen.getByRole('alert')).toHaveTextContent('contract_mismatch')
    expect(count()).toBe('0')
  })

  it('AC11.1 a server error shows its message and request id', async () => {
    seedSession('qa')
    server.use(
      http.get('*/v1/welds', () =>
        HttpResponse.json(
          { error: { code: 'internal', message: 'The database is away.', requestId: 'req-42' } },
          { status: 503 },
        ),
      ),
    )
    renderApp('/queue')
    expect(await screen.findByRole('alert')).toHaveTextContent('The database is away. (request req-42)')
  })

  it('AC1.2 the way back from a weld keeps the filters', async () => {
    const user = userEvent.setup()
    seedSession('qa')
    const { router } = renderApp('/queue?review=unreviewed')
    await user.click(await screen.findByRole('link', { name: 'open first' }))
    expect(router.url).toMatch(/^\/welds\/[0-9a-f-]+\?review=unreviewed$/)
    await user.click(await screen.findByRole('link', { name: 'Back to the review queue' }))
    expect(router.url).toBe('/queue?review=unreviewed')
  })
})
