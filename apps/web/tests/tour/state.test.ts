import { Role, Session } from '@weld/contracts'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createStore } from '../../src/app/store.ts'
import { sessionEnded, signedIn } from '../../src/session/sessionSlice.ts'
import { TOURS, YOUR_TURN } from '../../src/tour/scripts.ts'
import { hasSkippedTour, SKIPPED_KEY } from '../../src/tour/skipped.ts'
import { tourAdvanced, tourSkipped, tourStarted } from '../../src/tour/tourSlice.ts'

const STOPS = Role.options.flatMap((role) => TOURS[role])

/** All components of a folder of `src`, as one text. */
function read(folder: string): string {
  const path = join(import.meta.dirname, '../../src', folder)
  return readdirSync(path, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.tsx'))
    .map((file) => readFileSync(join(path, file), 'utf8'))
    .join('\n')
}

/**
 * The ways a page writes a mark: "trend", {nearest ? 'zoom' : undefined} and {`period-${value}`}, the
 * last also with a condition. A component with more than one place on a page takes it as `mark`.
 */
const MARK =
  /\b(?:data-tour|mark)=(?:"([^"]+)"|\{[^{}]*'([^']+)' : undefined\s*\}|\{[^{}`]*`([^`]+)`(?: : undefined)?\s*\})/g

const written = [...(read('features') + read('layout')).matchAll(MARK)].map(
  ([, plain, conditional, template]) => plain ?? conditional ?? template ?? '',
)

/** Where the page puts a value into the mark, any value fits. */
const isWritten = (mark: string): boolean =>
  written.some((form) => new RegExp(`^${form.replace(/\$\{.+?\}/g, '.+')}$`).test(mark))

describe('the scripts of the tours', () => {
  it('AC15.4 no script presses "record-decision" or "export"', () => {
    const pressed = STOPS.filter(({ press }) => press).map(({ mark }) => mark)
    expect(pressed).not.toContain('record-decision')
    expect(pressed).not.toContain('export')
  })

  it('AC15.2 every mark a script names is in the source of a page', () => {
    const named = new Set(STOPS.flatMap(({ mark, show = mark }) => [mark, show]))
    const unknown = [...named].filter((mark) => !isWritten(mark))
    expect(unknown, 'marks that nothing in src/features or src/layout has as data-tour').toEqual([])
  })

  it('AC15.2 every text is short, plain, and true for every shop and record', () => {
    const texts = [...STOPS.map(({ text }) => text), ...Object.values(YOUR_TURN)]
    expect(texts.filter((text) => text.length > 70)).toEqual([])
    expect(texts.filter((text) => !/[.?]$/.test(text))).toEqual([])
    // A figure would depend on the data. The period does not: it is a setting of the page.
    expect(texts.filter((text) => /\d/.test(text.replace('90 days', '')))).toEqual([])
    expect(texts.filter((text) => /demo|prototype/i.test(text))).toEqual([])
  })
})

describe('the state of a tour', () => {
  afterEach(() => sessionStorage.clear())

  const session = Session.parse({
    accessToken: 'token',
    expiresAt: '2026-12-29T00:00:00.000Z',
    user: { name: 'A. Person', role: 'qa', tenant: { slug: 'north', name: 'North', timeZone: 'UTC' } },
  })

  it('AC15.1 a tour that was skipped is remembered in this tab, for its role alone', () => {
    const store = createStore()
    const seen = () => Role.options.filter((role) => hasSkippedTour(role))
    expect(seen()).toEqual([])
    store.dispatch(tourStarted('manager'))
    expect(seen()).toEqual([])
    store.dispatch(tourSkipped('auditor'))
    expect(seen()).toEqual(['auditor'])
    store.dispatch(tourSkipped('qa'))
    expect(seen()).toEqual(['qa', 'auditor'])
    expect(sessionStorage.getItem(SKIPPED_KEY)).toBe('auditor,qa')
  })

  it.each(Role.options)("counts the stops of %s to one past the last, the visitor's turn", (role) => {
    const store = createStore()
    const running = () => store.getState().tour.running
    store.dispatch(tourStarted(role))
    for (const stop of TOURS[role].keys()) {
      expect(running()).toEqual({ role, stop })
      store.dispatch(tourAdvanced())
    }
    expect(running()).toEqual({ role, stop: TOURS[role].length })
  })

  it.each([signedIn(session), sessionEnded('signed_out')])('$type ends a running tour', (action) => {
    const store = createStore()
    store.dispatch(tourStarted('qa'))
    store.dispatch(action)
    expect(store.getState().tour.running).toBeNull()
  })
})
