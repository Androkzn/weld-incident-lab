import type { Role } from '@weld/contracts'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mockUid } from '../../src/mocks/dataset.ts'
import { SKIPPED_KEY } from '../../src/tour/skipped.ts'
import { tourSkipped } from '../../src/tour/tourSlice.ts'
import { renderApp, seedSession, setUpMockApi } from './harness.tsx'

vi.mock('../../src/features/overview/index.tsx', () => import('./fakeViews.tsx'))
vi.mock('../../src/features/review-queue/index.tsx', () => import('./fakeViews.tsx'))
vi.mock('../../src/features/weld-detail/index.tsx', () => import('./fakeViews.tsx'))

setUpMockApi()

// A visitor who has not had any tour yet.
beforeEach(() => sessionStorage.removeItem(SKIPPED_KEY))

const QUEUE = '/queue?status=out_of_window%2Cnot_verifiable&review=unreviewed'

/** The app, with what these tests ask of its store: which tour is running, and an end to it. */
function open(address: string) {
  const { store, router } = renderApp(address)
  const user = userEvent.setup()
  return {
    router,
    user,
    running: () => store.getState().tour.running,
    skipTour: (role: Role) => act(() => void store.dispatch(tourSkipped(role))),
    /** Presses a way in on the first page, which is closed until the shops are known. */
    enter: async (name: string) => {
      const way = await screen.findByRole('button', { name })
      await waitFor(() => expect(way).toBeEnabled())
      await user.click(way)
    },
    /** Presses a choice in the account menu. */
    choose: async (group: string, name: RegExp) => {
      await user.click(screen.getByRole('button', { name: /^Viewing as/ }))
      const choices = within(await screen.findByRole('group', { name: group }))
      await user.click(choices.getByRole('button', { name }))
    },
  }
}

const tourButton = () => screen.getByRole('button', { name: 'Take the tour' })

describe('the start of a tour', () => {
  it.each([
    ['Quality engineer', 'qa', QUEUE],
    ['Production manager', 'manager', '/overview'],
    ['Auditor', 'auditor', '/queue?review=reviewed'],
  ])(
    'AC15.1 choosing %s on the first page opens their page and starts their tour',
    async (name, role, page) => {
      const { router, running, enter } = open('/')
      await enter(`Sign in as ${name}`)
      await waitFor(() => expect(router.url).toBe(page))
      expect(running()).toEqual({ role, stop: 0 })
    },
  )

  it('AC15.1 starts again for the same role until it is skipped, each role on its own', async () => {
    const { router, user, running, enter, skipTour } = open('/')
    await enter('Sign in as Production manager')
    await waitFor(() => expect(running()).not.toBeNull())

    await user.click(screen.getByRole('link', { name: 'Weld Review' }))
    await enter('Sign in as Production manager')
    await waitFor(() => expect(running()).toEqual({ role: 'manager', stop: 0 }))
    skipTour('manager')

    await user.click(screen.getByRole('link', { name: 'Weld Review' }))
    await enter('Sign in as Production manager')
    await waitFor(() => expect(router.url).toBe('/overview'))
    expect(running()).toBeNull()

    await user.click(screen.getByRole('link', { name: 'Weld Review' }))
    await enter('Sign in as Auditor')
    await waitFor(() => expect(running()).toEqual({ role: 'auditor', stop: 0 }))
  })

  it('AC15.1 a visitor who chose a weld gets the weld, and the tour when they choose a role', async () => {
    const { router, user, running, enter } = open('/')
    await enter('Open this weld')
    expect(await screen.findByTestId('weld')).toHaveTextContent('W-990001')
    expect(running()).toBeNull()

    await user.click(screen.getByRole('link', { name: 'Weld Review' }))
    await enter('Sign in as Quality engineer')
    await waitFor(() => expect(router.url).toBe(QUEUE))
    expect(running()).toEqual({ role: 'qa', stop: 0 })
  })

  it('AC15.1 a visitor who asked for a page gets that page and no tour', async () => {
    const address = `/welds/${mockUid(1, 0)}?review=reviewed`
    const { router, running, enter } = open(address)
    expect(router.url).toBe('/')
    await enter('Sign in as Auditor')
    expect(await screen.findByTestId('weld')).toBeInTheDocument()
    expect(router.url).toBe(address)
    expect(running()).toBeNull()
  })

  it('AC15.1 another role chosen in the header starts its tour, until it is skipped', async () => {
    seedSession('qa')
    const { router, running, skipTour, choose } = open('/queue')
    await choose('View as', /^Production manager/)
    await waitFor(() => expect(router.url).toBe('/overview'))
    expect(running()).toEqual({ role: 'manager', stop: 0 })
    skipTour('manager')

    await choose('View as', /^Quality engineer/)
    await waitFor(() => expect(router.url).toBe(QUEUE))
    expect(running()).toEqual({ role: 'qa', stop: 0 })
    skipTour('qa')

    await choose('View as', /^Production manager/)
    await waitFor(() => expect(router.url).toBe('/overview'))
    expect(running()).toBeNull()
  })

  it('AC15.1 another shop starts no tour, not even for a role that has had none', async () => {
    seedSession('qa')
    const { running, choose } = open('/overview')
    await choose('Shop', /^Harbour Pipe Works/)
    await waitFor(() => expect(screen.getByRole('banner')).toHaveTextContent('Harbour Pipe Works'))
    expect(running()).toBeNull()
    expect(sessionStorage.getItem(SKIPPED_KEY)).toBeNull()
  })
})

describe('the tour button in the header', () => {
  it('AC15.1 starts the tour of the role again, from its page and its first stop, at any time', async () => {
    seedSession('manager')
    sessionStorage.setItem(SKIPPED_KEY, 'manager')
    const { router, user, running, skipTour } = open(`/welds/${mockUid(1, 0)}`)
    for (const time of ['first', 'second']) {
      await user.click(tourButton())
      await waitFor(() => expect(router.url, `the ${time} time`).toBe('/overview'))
      expect(running(), `the ${time} time`).toEqual({ role: 'manager', stop: 0 })
      // The running tour has its own way out.
      expect(tourButton()).toBeDisabled()
      skipTour('manager')
      expect(tourButton()).toBeEnabled()
    }
  })

  it('AC15.1 is for someone who has chosen a role', () => {
    open('/')
    expect(screen.queryByRole('button', { name: 'Take the tour' })).not.toBeInTheDocument()
  })
})
