import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw/http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EXAMPLE, phaseAt } from '../../src/features/welcome/example.ts'
import { formatCount } from '../../src/ui/format.ts'
import { renderApp, seedSession, server, setUpMockApi } from '../shell/harness.tsx'

vi.mock('../../src/features/overview/index.tsx', () => import('../shell/fakeViews.tsx'))
vi.mock('../../src/features/review-queue/index.tsx', () => import('../shell/fakeViews.tsx'))

const api = setUpMockApi()
afterEach(() => vi.restoreAllMocks())

const figures = () => screen.getByLabelText('The data in figures')

describe('AC13.1 the first page', () => {
  it('AC13.1 says what the product is for and how much data the demo holds, without a session', async () => {
    renderApp('/')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Which robot welds need a person?')

    const welds = [...api.dataset.values()].reduce((sum, tenant) => sum + tenant.welds.size, 0)
    expect(await within(figures()).findByText(formatCount(welds))).toBeInTheDocument()
    expect(api.requests.every((request) => !request.headers.has('authorization'))).toBe(true)
  })

  it('AC13.1 lets a visitor in when the counts cannot be read', async () => {
    server.use(http.get('*/v1/demo-dataset', () => HttpResponse.json({}, { status: 500 })))
    const user = userEvent.setup()
    const { router } = renderApp('/')
    await user.click(await screen.findByRole('radio', { name: /Harbour Pipe Works/ }))
    expect(within(figures()).getAllByText('…')).toHaveLength(3)

    await user.click(screen.getByRole('button', { name: 'Sign in as Production manager' }))
    await waitFor(() => expect(router.url).toBe('/overview'))
    expect(screen.getByRole('banner')).toHaveTextContent('Harbour Pipe Works')
  })

  it('AC15.1 says before a role is chosen that a tour follows, and that it can be skipped', () => {
    renderApp('/')
    const roles = within(screen.getByRole('region', { name: 'Step in as one of three people' }))
    expect(roles.getByText(/30-second tour\. Skip it whenever you like\./)).toBeInTheDocument()
  })

  it('AC13.1 stays open to someone who is signed in', async () => {
    const user = userEvent.setup()
    const { router } = renderApp('/')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sign in as Auditor' })).toBeEnabled())
    await user.click(screen.getByRole('button', { name: 'Sign in as Auditor' }))
    await waitFor(() => expect(router.url).not.toBe('/'))

    await user.click(screen.getByRole('link', { name: 'Weld Review' }))
    expect(router.url).toBe('/')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Which robot welds need a person?')
  })
})

describe('finding the way around', () => {
  const sectionLinks = () =>
    within(screen.getByRole('navigation', { name: 'On this page' })).getAllByRole('link')
  const target = (link: HTMLElement) => document.getElementById(link.getAttribute('href')?.slice(1) ?? '')

  it('links to the sections of the page, in the order in which they stand', () => {
    renderApp('/')
    const linked = sectionLinks().map(target)
    // The roles are on the first screen, and the details belong to the architecture above them.
    const unlinked = ['roles', 'technology']
    const headings = screen
      .getAllByRole('heading', { level: 2 })
      .filter((heading) => !unlinked.includes(heading.id))
    expect(linked).toEqual(headings)
    expect(target(screen.getByRole('link', { name: 'Why we have two shops' }))).toHaveTextContent('Why two')
    expect(target(screen.getByRole('link', { name: 'How I architected it' }))).toHaveTextContent(
      'How I architected it',
    )
  })

  it('leaves the header to the pages of the product once a role is chosen', async () => {
    seedSession('qa')
    renderApp('/')
    expect(await screen.findByRole('link', { name: 'Review queue' })).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'On this page' })).not.toBeInTheDocument()
  })

  it('starts a new page at its top, and leaves the way back to the browser', async () => {
    const scrollTo = vi.spyOn(window, 'scrollTo')
    const user = userEvent.setup()
    const { router } = renderApp('/')
    const open = screen.getByRole('button', { name: 'Open the queue' })
    await waitFor(() => expect(open).toBeEnabled())
    expect(scrollTo).not.toHaveBeenCalled()

    await user.click(open)
    await waitFor(() => expect(router.url).toBe('/queue'))
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 0, behavior: 'instant' })

    act(() => void router.navigate?.(-1))
    await waitFor(() => expect(router.url).toBe('/'))
    expect(scrollTo).toHaveBeenCalledOnce()
  })
})

describe('AC13.2 the moving example', () => {
  const video = () => {
    const element = document.querySelector('video')
    if (!element) throw new Error('The example shows no clip')
    return element
  }

  it('AC13.2 can be paused and played', async () => {
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
    const user = userEvent.setup()
    renderApp('/')
    expect(video()).toHaveAttribute('autoplay')

    fireEvent.playing(video())
    await user.click(screen.getByRole('button', { name: 'Pause the example' }))
    expect(pause).toHaveBeenCalledOnce()

    fireEvent.pause(video())
    await user.click(screen.getByRole('button', { name: 'Play the example' }))
    expect(play).toHaveBeenCalledOnce()
  })

  it('AC13.2 stands still for a visitor who asked for less motion', () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query) => ({ matches: query.includes('reduced-motion'), media: query }) as MediaQueryList,
    )
    renderApp('/')
    expect(video()).not.toHaveAttribute('autoplay')
    expect(screen.getByText('Flagged: 2.2 s below the limit')).toBeInTheDocument()
  })

  it('shows the infrared colours only on request', async () => {
    const user = userEvent.setup()
    renderApp('/')
    const button = screen.getByRole('button', { name: 'Infrared view' })
    expect(video().style.filter).toBe('')
    await user.click(button)
    expect(button).toHaveAccessibleName('Normal view')
    expect(video().style.filter).toContain('#infrared')
    await user.click(button)
    expect(button).toHaveAccessibleName('Infrared view')
    expect(video().style.filter).toBe('')
  })
})

describe('the example signal', () => {
  it('is outside its limits exactly while it is said to be', () => {
    EXAMPLE.current.forEach((value, index) => {
      const outside = value < EXAMPLE.limits.min || value > EXAMPLE.limits.max
      expect(phaseAt(index * EXAMPLE.intervalMs) === 'below', `at ${index * EXAMPLE.intervalMs} ms`).toBe(
        outside,
      )
    })
  })
})
