import { Role, ROUTES } from '@weld/contracts'
import { configure, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { matchPath } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { mockUid, RULE_VERSION } from '../../src/mocks/dataset.ts'
import { filtersFromSearchParams } from '../../src/queue/filtersCodec.ts'
import { LANDING } from '../../src/session/landing.ts'
import { TOURS } from '../../src/tour/scripts.ts'
import { DECISION_LABEL, EVIDENCE_STATE_LABEL, REASON_LABEL, ROLE_LABEL } from '../../src/ui/vocabulary.ts'
import { renderApp, seedSession, setUpMockApi } from '../shell/harness.tsx'

/*
 * A script names elements of pages that change without it. Here each script is followed by hand over
 * the real pages, without the pointer: every stop has to be there, and to be what its text speaks of.
 */

configure({
  // A mark is found the way a test id is. The first element that has it counts.
  testIdAttribute: 'data-tour',
  // These are whole pages with all their welds: on a busy machine one takes longer than the usual second.
  asyncUtilTimeout: 5000,
})

// jsdom has no media engine. A browser tells the page when the clip has started.
HTMLMediaElement.prototype.play = function () {
  this.dispatchEvent(new Event('play'))
  return Promise.resolve()
}

const api = setUpMockApi()

const anyOf = (words: string[]) => new RegExp(words.join('|'))
const REASON = anyOf(['Longest excursion', ...Object.values(REASON_LABEL)])
const DECISION = anyOf(Object.values(DECISION_LABEL))

type Claims = Record<string, (element: HTMLElement, url: string) => void | Promise<void>>

/** Where the tour only points: what the element has to be for the text to be true. */
const POINTED_AT: Claims = {
  patterns: (section) => {
    expect(section).toHaveTextContent('What the flagged welds have in common')
    expect(section).toHaveTextContent(/share one|Nothing stands out/)
  },
  'pattern-close': (button) => expect(button).toHaveAccessibleName('Cause fixed'),
  'pattern-steps': (steps) => {
    expect(steps).toHaveTextContent('Where to look first')
    expect(steps).toHaveTextContent('What to do next')
  },

  // The review queue
  'awaiting-review': (count) => {
    expect(count).toHaveAccessibleName(/^Awaiting review [\d,]+$/)
    // The list below holds these welds and no others.
    expect(count).toHaveAttribute('aria-pressed', 'true')
  },
  'why-listed': () => {
    const reasons = screen.getAllByTestId('why-listed')
    expect(reasons).toHaveLength(screen.getAllByTestId('weld-row').length)
    for (const reason of reasons) expect(reason).toHaveTextContent(REASON)
  },
  'review-state': (state) => {
    expect(state).toHaveTextContent(DECISION)
    expect(state).toHaveTextContent(/by \S/)
  },

  // The overview
  // Over a longer period the chart shows weeks.
  trend: (chart) => expect(chart).toHaveAccessibleName('Rate by day'),
  // The small line in the bars is explained above them.
  'by-cell-rate': () => {
    expect(screen.getByTestId('by-cell')).toHaveTextContent('The upright mark is the rate of all welds')
  },
  // Both lists are in the light, and the same measure is read in each.
  'by-procedure-rate': (rate) => {
    expect(screen.getByRole('region', { name: 'By procedure' })).toContainElement(rate)
    expect(rate).toHaveAccessibleName(/, out of window: /)
    expect(screen.getByTestId('rankings')).toContainElement(screen.getByRole('region', { name: 'By cell' }))
  },

  // A weld
  'weld-summary': (summary) => expect(summary).toHaveTextContent(/ for [\d.]+ m?s .+, limit \d/),
  'weld-facts': (facts) => {
    const names = [...facts.querySelectorAll('dt')].map((name) => name.textContent)
    expect(names).toEqual(expect.arrayContaining(['Joint', 'Procedure', 'Operator']))
    expect(facts).toHaveTextContent(/revision \d/)
  },
  rule: (rule) => expect(rule).toHaveTextContent(`Rule ${RULE_VERSION}: excursions count from`),
  history: (decisions) => {
    for (const revision of within(decisions).getAllByRole('listitem')) {
      expect(revision).toHaveTextContent(DECISION)
      expect(revision).toHaveTextContent(/Revision \d+ .+ · .+ · \d{4}-\d\d-\d\d \d\d:\d\d/)
    }
  },
  evidence: (checklist) => {
    const [first] = within(checklist).getAllByRole('listitem')
    expect(first).not.toHaveTextContent(EVIDENCE_STATE_LABEL.present)
  },
  export: (button) => {
    expect(button).toHaveAccessibleName('Export evidence package')
    expect(button).toBeEnabled()
  },
}

/** Where the tour presses: what has to have happened on the page. */
const PRESSED: Claims = {
  'weld-link': async (link) => {
    expect(await screen.findByRole('heading', { name: `Weld ${link.textContent}` })).toBeInTheDocument()
  },
  'period-90d': async () => {
    expect(screen.getByRole('radio', { name: '90 days' })).toBeChecked()
    const chart = within(screen.getByTestId('trend'))
    await waitFor(() => expect(chart.getAllByRole('link')).toHaveLength(90))
  },
  'by-cell-rate': async (link, url) => {
    const welds = await screen.findAllByTestId('weld-row')
    expect(link).toHaveTextContent(`(${welds.length} of `)
    const { status, cellId } = filtersFromSearchParams(new URLSearchParams(url.split('?')[1]))
    expect(status).toEqual(['out_of_window'])
    expect(cellId).toBeDefined()
  },
  zoom: async () => {
    const wholeWeld = screen.getByRole('button', { name: 'Whole weld' })
    await waitFor(() => expect(wholeWeld).toBeEnabled())
  },
  infrared: (button) => expect(button).toHaveAccessibleName('Normal view'),
  play: (button) => {
    expect(button).toHaveAccessibleName('Pause')
    // It starts shortly before the excursion, where the zoom begins, and not at the start of the weld.
    expect(screen.getByLabelText<HTMLVideoElement>('Weld-pool clip').currentTime).toBeGreaterThan(0)
  },
  'decide-inspect': () => expect(screen.getByRole('radio', { name: 'Inspect' })).toBeChecked(),
}

/** Follows the script of a role from the page it starts on. Returns the stops that were not there. */
async function follow(role: Role): Promise<string[]> {
  const user = userEvent.setup()
  seedSession(role)
  const { router } = renderApp(LANDING[role])
  const passedOver: string[] = []
  for (const { mark, show = mark, press, optional } of TOURS[role]) {
    // The stop before has waited for its page, so what is optional is there by now or not at all.
    const [element] = optional ? screen.queryAllByTestId(mark) : await screen.findAllByTestId(mark)
    if (!element) {
      passedOver.push(mark)
      continue
    }
    expect(screen.getAllByTestId(show)[0], `"${show}" has to hold "${mark}"`).toContainElement(element)
    if (press) await user.click(element)
    const claim = (press ? PRESSED : POINTED_AT)[mark]
    if (!claim) throw new Error(`Say in ${press ? 'PRESSED' : 'POINTED_AT'} what makes "${mark}" true.`)
    await claim(element, router.url)
  }
  return passedOver
}

/** AC15.4: a tour neither records a decision nor asks for a file. */
function expectNothingSent() {
  const sent = api.requests.map((request) => new URL(request.url).pathname)
  const forbidden = [ROUTES.reviews, ROUTES.evidencePackage]
  expect(sent.filter((path) => forbidden.some((route) => matchPath(route, path)))).toEqual([])
}

describe('the scripts of the tours', { timeout: 20_000 }, () => {
  it.each(Role.options.map((role) => [ROLE_LABEL[role].toLowerCase(), role] as const))(
    "AC15.2 every stop of the %s's tour is on the page it speaks of",
    async (_name, role) => {
      await follow(role)
      expectNothingSent()
    },
  )

  it("AC15.2 a record with a clip has every optional stop of the quality engineer's tour", async () => {
    const first = api.dataset.get('northline')?.welds.get(mockUid(1, 0))
    if (!first) throw new Error('missing fixture')
    first.detail = {
      ...first.detail,
      hasVideo: true,
      video: { url: '/media/showcase-pool.mp4', offsetMs: 0 },
    }
    // No fault of the mock data gathers anywhere, so there is no card to point at.
    expect(await follow('qa')).toEqual(['pattern-steps', 'pattern-close'])
    // One more press would record the decision. It is left to the visitor.
    expect(screen.getByRole('button', { name: 'Record decision' })).toBeEnabled()
    expectNothingSent()
  })
})
