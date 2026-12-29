import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw/http'
import { describe, expect, it, vi } from 'vitest'
import { renderApp, seedSession, server, setUpMockApi } from './harness.tsx'

vi.mock('../../src/features/overview/index.tsx', () => import('./fakeViews.tsx'))
vi.mock('../../src/features/review-queue/index.tsx', () => import('./fakeViews.tsx'))
vi.mock('../../src/features/weld-detail/index.tsx', () => import('./fakeViews.tsx'))

const api = setUpMockApi()

const WELD_PAGE = /^\/welds\/[0-9a-f-]+$/
const filters = async (): Promise<unknown> =>
  JSON.parse((await screen.findByTestId('filters')).textContent ?? '')

describe('the address of a weld number', () => {
  it('AC13.4 leads to the weld and leaves no step in between for Back', async () => {
    seedSession('manager')
    const { router } = renderApp('/overview')
    await act(async () => router.navigate?.('/find/W-990001'))
    expect(await screen.findByTestId('weld')).toHaveTextContent('W-990001')
    expect(router.url).toMatch(WELD_PAGE)

    await act(async () => router.navigate?.(-1))
    expect(router.url).toBe('/overview')
  })

  it('AC13.4 asks a visitor for a role first, then leads to the weld', async () => {
    const user = userEvent.setup()
    const { router } = renderApp('/find/W-990001')
    expect(router.url).toBe('/')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Which robot welds need a person?')

    const auditor = await screen.findByRole('button', { name: 'Sign in as Auditor' })
    await waitFor(() => expect(auditor).toBeEnabled())
    await user.click(auditor)
    expect(await screen.findByTestId('weld')).toHaveTextContent('W-990001')
    expect(router.url).toMatch(WELD_PAGE)
  })

  it('AC13.4 opens the search over all time when no weld has the number', async () => {
    seedSession('qa')
    const { router } = renderApp('/find/W-000000')
    expect(await filters()).toEqual({ find: 'W-000000' })
    expect(router.url).toBe('/queue?find=W-000000')
  })

  it('AC13.4 opens the search for a job, whose welds have numbers of their own', async () => {
    const [first] = api.dataset.get('northline')?.welds.values() ?? []
    const job = first?.detail.job ?? ''
    expect(job).not.toBe('')
    seedSession('qa')
    const { router } = renderApp(`/find/${job}`)
    expect(await filters()).toEqual({ find: job })
    expect(router.url).toBe(`/queue?find=${job}`)
  })

  it('AC11.1 reports a failure and tries again', async () => {
    const user = userEvent.setup()
    seedSession('qa')
    server.use(
      http.get(
        '*/v1/welds',
        () =>
          HttpResponse.json(
            { error: { code: 'internal', message: 'The database is away.', requestId: 'req-7' } },
            { status: 503 },
          ),
        { once: true },
      ),
    )
    const { router } = renderApp('/find/W-990001')
    expect(await screen.findByRole('alert')).toHaveTextContent('The database is away. (request req-7)')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByTestId('weld')).toHaveTextContent('W-990001')
    expect(router.url).toMatch(WELD_PAGE)
  })
})

describe('a gateway that turns requests away', () => {
  /** Answers like the gateway of AWS, which knows nothing of our error form. Returns the count of its answers. */
  function turnAway(status: number, message: string, times: number) {
    const answered = { count: 0 }
    server.use(
      http.get('*/v1/welds', () => {
        if (answered.count === times) return undefined
        answered.count += 1
        return HttpResponse.json({ message }, { status })
      }),
    )
    return answered
  }

  it('AC8.3 the page sends the same request again, and the person notices nothing', async () => {
    const answered = turnAway(503, 'Service Unavailable', 1)
    seedSession('qa')
    renderApp('/find/W-990001')
    expect(await screen.findByTestId('weld', undefined, { timeout: 3000 })).toHaveTextContent('W-990001')
    expect(answered.count).toBe(1)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('AC8.3 the page gives up after four attempts and says so', { timeout: 10_000 }, async () => {
    const answered = turnAway(429, 'Too Many Requests', 10)
    seedSession('qa')
    renderApp('/find/W-990001')
    expect(await screen.findByRole('alert', undefined, { timeout: 8000 })).toHaveTextContent(
      'The server answered with status 429.',
    )
    expect(answered.count).toBe(4)
  })
})
