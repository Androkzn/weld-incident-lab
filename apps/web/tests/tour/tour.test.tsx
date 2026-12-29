import { Role, ROUTES } from '@weld/contracts'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw/http'
import { StrictMode } from 'react'
import { Provider } from 'react-redux'
import { MemoryRouter, useNavigate, type NavigateFunction } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStore } from '../../src/app/store.ts'
import { TOURS, YOUR_TURN } from '../../src/tour/scripts.ts'
import { Tour } from '../../src/tour/Tour.tsx'
import { tourAdvanced, tourEnded, tourStarted } from '../../src/tour/tourSlice.ts'
import { ROLE_LABEL } from '../../src/ui/vocabulary.ts'
import { renderApp, seedSession, server, setUpMockApi } from '../shell/harness.tsx'

/*
 * The tour over a page that has everything the scripts name. Whether the real pages have it is the
 * business of marks.test.tsx, and where things are drawn that of place.test.ts and the browser tests.
 */

const RECORD = 'record-decision'
const EXPORT = 'export'
const MARKS = [
  ...new Set([...Role.options.flatMap((role) => TOURS[role].map(({ mark }) => mark)), RECORD, EXPORT]),
]

const pressesOf = (role: Role) => TOURS[role].filter(({ press }) => press).map(({ mark }) => mark)
const textOf = (mark: string) => TOURS.qa.find((stop) => stop.mark === mark)?.text ?? ''

type PageProps = {
  marks: string[]
  onPress: (mark: string) => void
  onRouter: (go: NavigateFunction) => void
}

function Page({ marks, onPress, onRouter }: PageProps) {
  onRouter(useNavigate())
  return (
    <main>
      {marks.map((mark) => (
        <button key={mark} type="button" data-tour={mark} onClick={() => onPress(mark)}>
          {mark}
        </button>
      ))}
    </main>
  )
}

/** Starts the tour of a role. Strict mode runs every effect twice, which must not press twice. */
function open(role: Role, marks = MARKS) {
  const pressed: string[] = []
  const store = createStore()
  let navigate: NavigateFunction | undefined
  const tree = (present: string[]) => (
    <StrictMode>
      <Provider store={store}>
        <MemoryRouter initialEntries={['/before', '/now']}>
          <Tour />
          <Page
            marks={present}
            onPress={(mark) => pressed.push(mark)}
            onRouter={(go) => {
              navigate = go
            }}
          />
        </MemoryRouter>
      </Provider>
    </StrictMode>
  )
  const view = render(tree(marks))
  act(() => void store.dispatch(tourStarted(role)))
  return {
    pressed,
    stop: () => store.getState().tour.running?.stop,
    /** The page changes under the tour. */
    show: (present: string[]) => view.rerender(tree(present)),
    goBack: () => act(() => void navigate?.(-1)),
    container: view.container,
  }
}

/** In small steps, so that React draws in between, as it does in a browser. */
function pass(ms: number): void {
  for (let passed = 0; passed < ms; passed += 50) act(() => void vi.advanceTimersByTime(50))
}

function passUntil(isThere: () => boolean): void {
  for (let passed = 0; !isThere(); passed += 50) {
    if (passed > 60_000) throw new Error('It did not happen within a minute.')
    pass(50)
  }
}

const controls = () => screen.getByRole('region', { name: /^Tour: / })
const next = () => fireEvent.click(within(controls()).getByRole('button', { name: 'Next' }))
const isYourTurn = () => screen.queryByRole('heading', { name: 'Your turn' }) !== null
const says = (mark: string) => () => screen.queryByText(textOf(mark)) !== null
/** What a press on something does in a browser, in this order. */
function press(element: HTMLElement): void {
  fireEvent.pointerDown(element)
  fireEvent.click(element)
}

function prefersLessMotion(): void {
  const matchMedia = window.matchMedia.bind(window)
  vi.spyOn(window, 'matchMedia').mockImplementation((query) =>
    Object.assign(matchMedia(query), { matches: query === '(prefers-reduced-motion: reduce)' }),
  )
}

describe('the tour', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    // jsdom has no layout. Here everything that is on the page is on the screen.
    const box = document.body.getBoundingClientRect()
    vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue(Object.assign([box], { item: () => box }))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    sessionStorage.clear()
  })

  it.each(Role.options)(
    'AC15.2 the tour of %s goes on by itself, says every text and presses each element of its script once',
    (role) => {
      const { pressed } = open(role)
      const said: string[] = []
      passUntil(() => {
        const words = document.querySelector('[aria-live] p')?.textContent
        if (words && said.at(-1) !== words) said.push(words)
        return isYourTurn()
      })
      expect(said).toEqual(TOURS[role].map(({ text }) => text))
      expect(pressed).toEqual(pressesOf(role))
      expect(screen.getByText(YOUR_TURN[role])).toBeInTheDocument()
    },
  )

  it('AC15.2 presses the element that is there now, when the list has reloaded', () => {
    const { pressed, show } = open('qa')
    passUntil(says('weld-link'))
    const before = screen.getByRole('button', { name: 'weld-link' })
    show(MARKS.filter((mark) => mark !== 'weld-link'))
    show(MARKS)
    expect(before).not.toBeInTheDocument()
    passUntil(says('weld-summary'))
    expect(pressed).toEqual(['weld-link'])
  })

  it('AC15.2 passes over an optional stop whose element is missing', () => {
    const { pressed } = open(
      'qa',
      MARKS.filter((mark) => !['infrared', 'play'].includes(mark)),
    )
    passUntil(says('zoom'))
    passUntil(() => !says('zoom')())
    pass(1000)
    expect(screen.getByText(textOf('decide-inspect'))).toBeInTheDocument()
    passUntil(isYourTurn)
    expect(pressed).toEqual(['weld-link', 'zoom', 'decide-inspect'])
  })

  it('AC15.2 waits for a page that is slow to come, and ends quietly when it does not', () => {
    const { stop, show } = open('qa', [])
    pass(9000)
    expect(stop()).toBe(0)
    show(MARKS)
    pass(100)
    expect(screen.getByText(textOf('patterns'))).toBeInTheDocument()

    show([])
    // The two stops after it are optional, so the tour waits at the one after them.
    passUntil(() => stop() === 3)
    pass(9000)
    expect(stop()).toBe(3)
    pass(1500)
    expect(stop()).toBeUndefined()
    expect(screen.queryByRole('region')).not.toBeInTheDocument()
  })

  it('AC15.2 fades the light out where it is when a press has led to another page', () => {
    const { show, container } = open('qa')
    passUntil(says('weld-link'))
    const light = container.querySelector<HTMLElement>('[data-shown][aria-hidden]')
    expect(light).toHaveAttribute('data-shown', 'true')
    const place = light?.style.transform
    show([])
    pass(50)
    expect(light).toHaveAttribute('data-shown', 'false')
    expect(light?.style.transform).toBe(place)
  })

  it.each(Role.options)('AC15.2 "Next" alone leads through the tour of %s, however fast', (role) => {
    const { pressed } = open(role)
    pass(700)
    while (!isYourTurn()) {
      next()
      // Again at once, before the next element has been looked for.
      if (!isYourTurn()) next()
      pass(50)
    }
    expect(pressed).toEqual(pressesOf(role))
  })

  it('AC15.2 "Next" pressed twice quickly presses the element once', () => {
    const { pressed, stop } = open('qa')
    passUntil(says('weld-link'))
    next()
    next()
    expect(pressed).toEqual(['weld-link'])
    pass(100)
    expect(pressed).toEqual(['weld-link'])
    expect(stop()).toBeGreaterThan(2)
  })

  it('AC15.2 "Next" after the tour has pressed does not press again', () => {
    const { pressed } = open('qa')
    passUntil(() => pressed.length === 1)
    next()
    pass(100)
    expect(pressed).toEqual(['weld-link'])
    expect(screen.getByText(textOf('weld-summary'))).toBeInTheDocument()
  })

  it('AC15.2 stands still while the visitor is in another tab', () => {
    const { stop } = open('qa')
    passUntil(says('patterns'))
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    pass(20_000)
    expect(stop()).toBe(0)
    // Back again, they have the whole time to read the words.
    hidden.mockReturnValue(false)
    pass(2000)
    expect(stop()).toBe(0)
    passUntil(() => stop() === 1)
  })

  const weld = () => screen.getByRole('button', { name: 'weld-row-of-the-visitor' })
  it.each<[string, (tour: ReturnType<typeof open>) => void]>([
    ['"Skip tour"', () => press(screen.getByRole('button', { name: 'Skip tour' }))],
    ['Escape', () => fireEvent.keyDown(document.body, { key: 'Escape' })],
    ['a press on the page', () => press(weld())],
    ['Enter on a control of the page', () => fireEvent.keyDown(weld(), { key: 'Enter' })],
    ['Back of the browser', ({ goBack }) => goBack()],
  ])('AC15.3 %s ends the tour and leaves nothing of it behind', (name, leave) => {
    const added = vi.spyOn(document, 'addEventListener')
    const removed = vi.spyOn(document, 'removeEventListener')
    const timersBefore = vi.getTimerCount()
    const tour = open('qa', [...MARKS, 'weld-row-of-the-visitor'])
    passUntil(says('weld-link'))
    expect(vi.getTimerCount()).toBeGreaterThan(timersBefore)

    leave(tour)
    expect(tour.stop()).toBeUndefined()
    expect(tour.container.children).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(timersBefore)
    const ofTour = ([type]: unknown[]) => type === 'pointerdown' || type === 'keydown'
    expect(added.mock.calls.filter(ofTour).length).toBeGreaterThan(0)
    expect(removed.mock.calls.filter(ofTour)).toEqual(added.mock.calls.filter(ofTour))

    // The press of the visitor did its work. The one the tour was about to make does not come any more.
    pass(10_000)
    expect(tour.pressed).toEqual(name === 'a press on the page' ? ['weld-row-of-the-visitor'] : [])
  })

  it('AC15.3 a press on the controls does not end the tour', () => {
    const { stop } = open('qa')
    passUntil(says('patterns'))
    press(screen.getByText(ROLE_LABEL.qa, { selector: 'strong' }))
    fireEvent.keyDown(within(controls()).getByRole('button', { name: 'Next' }), { key: 'Enter' })
    expect(stop()).toBe(0)
  })

  it.each(Role.options)('AC15.4 the tour of %s neither records a decision nor exports a file', (role) => {
    expect(pressesOf(role)).not.toContain(RECORD)
    expect(pressesOf(role)).not.toContain(EXPORT)
    const { pressed } = open(role)
    // The visitor goes on in the middle of some stops, and lets others pass.
    for (let turn = 0; !isYourTurn(); turn += 1) {
      pass(turn % 2 ? 5000 : 900)
      if (!isYourTurn()) next()
    }
    expect(pressed).not.toContain(RECORD)
    expect(pressed).not.toContain(EXPORT)
  })

  it('AC15.5 with less motion the tour waits for "Next", which presses', () => {
    prefersLessMotion()
    const { pressed, stop } = open('qa')
    pass(60_000)
    expect(stop()).toBe(0)
    for (let stops = 0; stops < 3; stops += 1) {
      next()
      pass(60_000)
    }
    expect(screen.getByText(textOf('weld-link'))).toBeInTheDocument()
    expect(pressed).toEqual([])
    next()
    expect(pressed).toEqual(['weld-link'])
    pass(60_000)
    expect(stop()).toBe(4)
  })

  it('AC15.5 with less motion the pointer and the words are there without a glide', () => {
    prefersLessMotion()
    open('qa')
    pass(700)
    expect(document.querySelector('[aria-live]')).toHaveAttribute('data-shown', 'true')
  })

  it('says each text politely and once, and takes no focus when it starts', () => {
    open('qa')
    passUntil(says('patterns'))
    expect(controls()).toHaveAccessibleName('Tour: Quality engineer')
    const [words, ...others] = screen.getAllByText(textOf('patterns'))
    expect(others).toEqual([])
    expect(words?.parentElement).toHaveAttribute('aria-live', 'polite')
    expect(document.body).toHaveFocus()
    // Its controls come before the page in the order of the Tab key.
    const order = controls().compareDocumentPosition(screen.getByRole('main'))
    expect(order).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('keeps the focus in the controls when the last card takes their place, and only then', () => {
    open('manager')
    passUntil(isYourTurn)
    expect(document.body).toHaveFocus()

    fireEvent.click(screen.getByRole('button', { name: 'Explore on my own' }))
    open('manager')
    pass(700)
    within(controls()).getByRole('button', { name: 'Next' }).focus()
    while (!isYourTurn()) {
      next()
      pass(50)
    }
    expect(screen.getByRole('button', { name: 'Explore on my own' })).toHaveFocus()
  })
})

describe("the visitor's turn", () => {
  const api = setUpMockApi()

  /** The app at the end of the quality engineer's tour. */
  function openLastCard() {
    seedSession('qa', 'harbour')
    const app = renderApp('/queue')
    act(() => {
      app.store.dispatch(tourStarted('qa'))
      for (const _stop of TOURS.qa) app.store.dispatch(tourAdvanced())
    })
    return { ...app, user: userEvent.setup(), running: () => app.store.getState().tour.running }
  }

  /** The button for the tour of another role, as soon as it can be pressed. */
  async function other(name: string) {
    const button = screen.getByRole('button', { name })
    await waitFor(() => expect(button).toHaveAttribute('aria-disabled', 'false'))
    return button
  }

  it('AC15.3 "Explore on my own" ends the tour on the page it has led to', async () => {
    const { user, running, router } = openLastCard()
    const { url } = router
    await user.click(screen.getByRole('button', { name: 'Explore on my own' }))
    expect(running()).toBeNull()
    expect(screen.queryByRole('region', { name: /^Tour/ })).not.toBeInTheDocument()
    expect(router.url).toBe(url)
  })

  it('AC15.2 the tour of another role begins on their page, in the same shop, although it was seen', async () => {
    const { user, running, router, store } = openLastCard()
    const others = within(controls()).getAllByRole('button', { name: /tour$/ })
    expect(others.map((button) => button.getAttribute('aria-label'))).toEqual([
      "Production manager's tour",
      "Auditor's tour",
    ])
    await user.click(await other("Auditor's tour"))
    await waitFor(() => expect(running()).toEqual({ role: 'auditor', stop: 0 }))
    await waitFor(() => expect(router.url).toBe('/queue?review=reviewed'))
    expect(store.getState().session.session?.user).toMatchObject({
      role: 'auditor',
      tenant: { slug: 'harbour' },
    })
    expect(controls()).toHaveAccessibleName('Tour: Auditor')
    act(() => void store.dispatch(tourEnded()))
  })

  it('AC15.2 one "Next" too many, where another role is now, does not sign the visitor in as them', async () => {
    const { user, running } = openLastCard()
    await user.click(screen.getByRole('button', { name: "Auditor's tour" }))
    await other("Auditor's tour")
    expect(running()).toEqual({ role: 'qa', stop: TOURS.qa.length })
    expect(api.requests.filter(({ url }) => url.endsWith(ROUTES.demoSession))).toEqual([])
  })

  it('says why the other person could not be signed in, and stays', async () => {
    const failure = { error: { code: 'unavailable', message: 'It did not work.', requestId: 'r1' } }
    server.use(http.post(`*${ROUTES.demoSession}`, () => HttpResponse.json(failure, { status: 503 })))
    const { user, running } = openLastCard()
    await user.click(await other("Auditor's tour"))
    expect(await within(controls()).findByRole('alert')).toHaveTextContent('It did not work. (request r1)')
    expect(running()).toEqual({ role: 'qa', stop: TOURS.qa.length })
    expect(screen.getByRole('button', { name: "Auditor's tour" })).toHaveFocus()
  })
})
