import { FilterOptions, Totals, WeldListItem } from '@weld/contracts'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { ReviewQueueView, type ReviewQueueViewProps } from '../../src/features/review-queue/index.tsx'
import { TimeZoneContext } from '../../src/ui/time-zone.ts'
import { STATUS_MEANING, WINDOW_MEANING } from '../../src/ui/vocabulary.ts'

const cell = { id: 1, name: 'Cell A', site: 'North', sourceClass: 'adaptive_robot' }
const otherCell = { id: 2, name: 'Cell B', site: 'North', sourceClass: 'pipe_cobot' }
const procedure = { id: 7, code: 'WPS-12', revision: 3, process: 'GMAW' }

function weld(number: number, overrides: Partial<WeldListItem> = {}): WeldListItem {
  return WeldListItem.parse({
    uid: `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`,
    weldNo: `W-${number}`,
    startedAt: '2026-12-28T14:05:00Z',
    durationMs: 42_000,
    cell,
    procedure,
    job: 'J1',
    part: 'P1',
    joint: 'T1',
    pass: 1,
    status: 'in_window',
    scope: 'full',
    flagged: [],
    notVerifiable: [],
    longestExcursionMs: 0,
    maxOutsidePct: 0,
    worstDeviationPct: null,
    severity: null,
    hasVideo: false,
    rawAvailable: true,
    revisedAfterLateData: false,
    review: null,
    ...overrides,
  })
}

const totals = Totals.parse({
  totals: { out_of_window: 12, not_verifiable: 5, in_window: 300 },
  awaitingReview: 9,
})

const filterOptions = FilterOptions.parse({
  cells: [cell, otherCell],
  procedures: [procedure],
  range: { from: null, to: null },
  softwareVersions: ['4.2.1', '4.3.0'],
  wireBatches: ['WB-7741', 'WB-7702'],
  lastIngestedAt: '2026-12-28T15:00:00Z',
})

type Overrides = Partial<ReviewQueueViewProps> & { timeZone?: string }

function show({ timeZone = 'UTC', ...overrides }: Overrides = {}) {
  const props: ReviewQueueViewProps = {
    items: [weld(1)],
    phase: 'ready',
    onRetry: vi.fn(),
    hasMore: false,
    loadingMore: false,
    onLoadMore: vi.fn(),
    filters: {},
    onFiltersChange: vi.fn(),
    filterOptions,
    totals,
    weldHref: (uid) => `/welds/${uid}`,
    ...overrides,
  }
  render(
    <MemoryRouter>
      <TimeZoneContext value={timeZone}>
        <Routes>
          <Route path="/" element={<ReviewQueueView {...props} />} />
          <Route path="/welds/:uid" element={<p>Weld detail page</p>} />
        </Routes>
      </TimeZoneContext>
    </MemoryRouter>,
  )
  return props
}

const bodyRows = () =>
  within(screen.getByRole('table', { name: 'Welds in review order' }))
    .getAllByRole('row')
    .slice(1)
const filterForm = () => within(screen.getByRole('group', { name: 'Filters' }))
const countLine = () => within(screen.getByRole('group', { name: 'Counts' }))
const openMore = () => userEvent.click(filterForm().getByRole('button', { name: 'More filters' }))

describe('review queue table', () => {
  it('AC1.1 rows appear in the order given', () => {
    show({ items: [weld(3), weld(1, { status: 'out_of_window', flagged: ['current'] }), weld(2)] })
    expect(bodyRows().map((row) => within(row).getByRole('link').textContent)).toEqual(['W-3', 'W-1', 'W-2'])
  })

  it('AC1.4 every status states its reason in words', () => {
    show({
      items: [
        weld(1, {
          status: 'out_of_window',
          flagged: ['current', 'voltage'],
          longestExcursionMs: 2200,
          worstDeviationPct: 75,
          severity: 'high',
          maxOutsidePct: 9,
          revisedAfterLateData: true,
        }),
        weld(2, {
          status: 'not_verifiable',
          notVerifiable: [{ parameter: 'wire_feed_speed', reason: 'telemetry_gap' }],
          scope: 'partial',
          rawAvailable: false,
        }),
        weld(3, {
          review: {
            decision: 'accept',
            reviewer: 'R. Osei',
            createdAt: '2026-12-28T16:00:00Z',
            outdated: false,
          },
        }),
      ],
    })
    const [out, unverified, inside] = bodyRows().map((row) => within(row))
    expect(out?.getByText('Out of window')).toBeInTheDocument()
    expect(out?.getByText('Current, Voltage')).toBeInTheDocument()
    expect(out?.getByText('Longest excursion 2.2 s')).toBeInTheDocument()
    // AC1.8: in words, and only where something was measured outside.
    expect(out?.getByText('High severity')).toBeInTheDocument()
    expect(unverified?.queryByText(/severity/)).toBeNull()
    expect(out?.getByText('Furthest reading 75 % of the window width past the limit')).toBeInTheDocument()
    expect(out?.getByText('Revised after late data')).toBeInTheDocument()
    expect(out?.getByText('Awaiting review')).toBeInTheDocument()
    expect(unverified?.getByText('Wire feed speed: Telemetry gap')).toBeInTheDocument()
    expect(unverified?.getByText('Partial check')).toBeInTheDocument()
    expect(unverified?.getByText('Raw telemetry expired')).toBeInTheDocument()
    expect(inside?.getByText('No excursion found')).toBeInTheDocument()
    expect(inside?.getByText('Accept record')).toBeInTheDocument()
    expect(inside?.getByText('by R. Osei')).toBeInTheDocument()
    expect(inside?.queryByText('Awaiting review')).not.toBeInTheDocument()
  })

  it('AC12.1 Tab reaches every row link and Enter opens it', async () => {
    const user = userEvent.setup()
    show({ items: [weld(1), weld(2)] })
    const links = bodyRows().map((row) => within(row).getByRole('link'))
    for (let step = 0; step < 60 && document.activeElement !== links[0]; step += 1) await user.tab()
    expect(links[0]).toHaveFocus()
    await user.tab()
    expect(links[1]).toHaveFocus()
    expect(links[1]).toHaveAttribute('href', '/welds/00000000-0000-4000-8000-000000000002')
    await user.keyboard('{Enter}')
    expect(screen.getByText('Weld detail page')).toBeInTheDocument()
  })

  it('AC12.1 every filter control is reachable with Tab', async () => {
    const user = userEvent.setup()
    show()
    await openMore()
    document.body.focus()
    const form = filterForm()
    const controls = [
      ...form.getAllByRole('checkbox'),
      ...[
        'Find weld or job number',
        'Cell',
        'Procedure',
        'Wire batch',
        'From date',
        'To date',
        'Review state',
        'Has video',
      ].map((name) => form.getByLabelText(name)),
      form.getByRole('button', { name: 'More filters' }),
      form.getByRole('button', { name: 'Clear filters' }),
    ]
    const reached = new Set<Element | null>()
    for (let step = 0; step < 60; step += 1) {
      await user.tab()
      reached.add(document.activeElement)
    }
    for (const control of controls) expect(reached).toContain(control)
  })
})

describe('filter bar', () => {
  const base = { cellId: 1, review: 'unreviewed' } as const

  it.each([
    ['Cell', '2', { ...base, cellId: 2 }],
    ['Cell', '', { review: 'unreviewed' }],
    ['Procedure', '7', { ...base, wpsId: 7 }],
    ['Wire batch', 'WB-7741', { ...base, wire: 'WB-7741' }],
    ['From date', '2026-12-01', { ...base, from: '2026-12-01T00:00:00.000Z' }],
    ['To date', '2026-12-02', { ...base, to: '2026-12-02T23:59:59.999Z' }],
    ['Review state', 'reviewed', { cellId: 1, review: 'reviewed' }],
    ['Review state', '', { cellId: 1 }],
    ['Has video', 'true', { ...base, hasVideo: true }],
    ['Has video', 'false', { ...base, hasVideo: false }],
  ])('AC1.2 %s set to "%s" gives the complete next filters', (label, value, expected) => {
    const props = show({ filters: base })
    fireEvent.change(filterForm().getByLabelText(label), { target: { value } })
    expect(props.onFiltersChange).toHaveBeenCalledExactlyOnceWith(expected)
  })

  it('AC1.2 several statuses can be on at once', async () => {
    const props = show({ filters: { cellId: 1, status: ['not_verifiable'] } })
    await userEvent.click(filterForm().getByRole('checkbox', { name: 'Out of window' }))
    expect(props.onFiltersChange).toHaveBeenCalledWith({
      cellId: 1,
      status: ['out_of_window', 'not_verifiable'],
    })
  })

  it('AC1.2 turning the last status off removes the status filter', async () => {
    const props = show({ filters: { status: ['in_window'] } })
    await userEvent.click(filterForm().getByRole('checkbox', { name: 'In window' }))
    expect(props.onFiltersChange).toHaveBeenCalledWith({})
  })

  it('AC1.2 Clear filters empties them', async () => {
    const props = show({ filters: { cellId: 1, hasVideo: true, from: '2026-12-01T00:00:00.000Z' } })
    expect(filterForm().getByLabelText('From date')).toHaveValue('2026-12-01')
    await userEvent.click(filterForm().getByRole('button', { name: 'Clear filters' }))
    expect(props.onFiltersChange).toHaveBeenCalledWith({})
  })
})

describe('more filters and find', () => {
  it('keeps the less used filters closed until asked', async () => {
    show()
    expect(filterForm().getByLabelText('Procedure')).not.toBeVisible()
    await openMore()
    expect(filterForm().getByLabelText('Procedure')).toBeVisible()
  })

  it('opens by itself when one of them is set', () => {
    show({ filters: { hasVideo: true } })
    expect(filterForm().getByLabelText('Has video')).toBeVisible()
  })

  it('AC1.2 offers the wire batches in the order given, the most recently used first', async () => {
    show()
    await openMore()
    const options = within(filterForm().getByLabelText('Wire batch')).getAllByRole('option')
    expect(options.map((option) => option.textContent)).toEqual(['All batches', 'WB-7741', 'WB-7702'])
  })

  it('AC16.3 shows the wire batch of a link even when the list does not hold it', async () => {
    const props = show({ filters: { wire: 'WB-1001' } })
    const batch = filterForm().getByLabelText('Wire batch')
    expect(batch).toBeVisible()
    expect(batch).toHaveDisplayValue('Selected: WB-1001')
    fireEvent.change(batch, { target: { value: '' } })
    expect(props.onFiltersChange).toHaveBeenLastCalledWith({})
  })

  it('AC1.2 "No procedure linked" replaces a chosen procedure', async () => {
    const props = show({ filters: { wpsId: 7 } })
    await userEvent.selectOptions(filterForm().getByLabelText(/procedure/i), 'No procedure linked')
    expect(props.onFiltersChange).toHaveBeenLastCalledWith({ procedureLinked: false })
  })

  it('AC1.2 filters by check scope', async () => {
    const props = show({ filters: { scope: 'full' } })
    await userEvent.selectOptions(filterForm().getByLabelText('Check scope'), '')
    expect(props.onFiltersChange).toHaveBeenLastCalledWith({})
  })

  it('AC1.2 find applies the exact number on Enter only, across all welds', async () => {
    const user = userEvent.setup()
    const props = show({ filters: { cellId: 1 } })
    const box = filterForm().getByLabelText('Find weld or job number')
    await user.type(box, ' W-7 ')
    expect(props.onFiltersChange).not.toHaveBeenCalled()
    await user.keyboard('{Enter}')
    expect(props.onFiltersChange).toHaveBeenCalledExactlyOnceWith({ find: 'W-7' })
  })

  it('AC1.2 dates start and end where the day does in the shop time zone', async () => {
    const props = show({ timeZone: 'America/Los_Angeles' })
    await openMore()
    fireEvent.change(filterForm().getByLabelText('From date'), { target: { value: '2026-12-01' } })
    expect(props.onFiltersChange).toHaveBeenCalledWith({ from: '2026-12-01T08:00:00.000Z' })
  })
})

describe('count line', () => {
  it('shows each count as a shortcut', async () => {
    const props = show({ filters: { cellId: 1 } })
    expect(countLine().getByRole('button', { name: /^Awaiting review\s*9$/ })).toBeInTheDocument()
    expect(countLine().getByRole('button', { name: /^Not verifiable\s*5$/ })).toBeInTheDocument()
    expect(countLine().getByRole('button', { name: /^In window\s*300$/ })).toBeInTheDocument()
    await userEvent.click(countLine().getByRole('button', { name: /^Out of window\s*12$/ }))
    expect(props.onFiltersChange).toHaveBeenCalledWith({ cellId: 1, status: ['out_of_window'] })
  })

  it('AC12.2 explains the statuses where their counts are', () => {
    show()
    expect(screen.getByText(WINDOW_MEANING)).toBeInTheDocument()
    expect(countLine().getByRole('button', { name: 'Not verifiable 5' })).toHaveAccessibleDescription(
      STATUS_MEANING.not_verifiable,
    )
  })

  it('AC1.5 awaiting review is flagged welds without a decision', async () => {
    const props = show()
    await userEvent.click(countLine().getByRole('button', { name: /Awaiting review/ }))
    expect(props.onFiltersChange).toHaveBeenCalledWith({
      status: ['out_of_window', 'not_verifiable'],
      review: 'unreviewed',
    })
  })

  it('AC1.5 says that the opening list is narrowed, and offers all welds when it is empty', async () => {
    const props = show({
      items: [],
      filters: { status: ['out_of_window', 'not_verifiable'], review: 'unreviewed' },
    })
    expect(
      screen.getByText('Showing flagged welds without a decision on their current evaluation.'),
    ).toBeInTheDocument()
    expect(screen.getByText('No flagged weld is waiting for a decision.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Show all welds' }))
    expect(props.onFiltersChange).toHaveBeenCalledWith({})
  })
})

describe('what the counts cover', () => {
  const note = () => countLine().queryByText(/^These counts are for the whole shop\./)

  it('says so when the list is narrower than the counts', () => {
    show({ filters: { status: ['out_of_window'], cellId: 1 } })
    expect(note()).toBeInTheDocument()
  })

  it('says nothing when both cover the same welds', () => {
    show({ filters: { status: ['out_of_window'], from: '2026-12-01T00:00:00.000Z' } })
    expect(note()).not.toBeInTheDocument()
  })
})

describe('the other end of the queue', () => {
  const heading = () => screen.getByRole('heading', { level: 1 })
  const introduction = () => screen.queryByText(/^Welds with a decision on their current evaluation\./)

  it.each([{ review: 'reviewed' }, { review: 'reviewed', cellId: 1 }] as const)(
    'AC13.6 calls the list "Decided welds" when it is one: %j',
    (filters) => {
      show({ filters })
      expect(heading()).toHaveTextContent('Decided welds')
      expect(introduction()).toBeInTheDocument()
      // AC12.2: the statuses are on this page too.
      expect(screen.getByText(WINDOW_MEANING)).toBeInTheDocument()
    },
  )

  it('AC13.6 calls it "Review queue" with any other filter', () => {
    show({ filters: { review: 'unreviewed' } })
    expect(heading()).toHaveTextContent('Review queue')
    expect(introduction()).not.toBeInTheDocument()
  })
})

describe('wording', () => {
  it('AC2.11 a weld flagged only by share says how often, not a zero excursion', () => {
    show({ items: [weld(1, { status: 'out_of_window', flagged: ['current'], maxOutsidePct: 12 })] })
    expect(bodyRows()[0]).toHaveTextContent('Current outside its window 12 % of the time, in short bursts')
    expect(bodyRows()[0]).not.toHaveTextContent('Longest excursion')
  })

  it('AC4.5 an outdated decision asks for a new one and keeps the old one as context', () => {
    const review = {
      decision: 'accept',
      reviewer: 'R. Osei',
      createdAt: '2026-12-28T16:00:00Z',
      outdated: true,
    } as const
    show({ items: [weld(1, { status: 'not_verifiable', review })] })
    const row = within(bodyRows()[0] ?? document.body)
    expect(row.getByText('Decided before new data: needs a new decision')).toBeInTheDocument()
    expect(row.getByText('Earlier: Accept record by R. Osei')).toBeInTheDocument()
  })
})

describe('states and paging', () => {
  it('AC1.6 the list is there while the counts are on their way, and when they never arrive', () => {
    show({ totals: undefined })
    expect(bodyRows()).toHaveLength(1)
    expect(screen.getByText('Loading counts…')).toBeInTheDocument()
    cleanup()
    show({ totals: null })
    expect(bodyRows()).toHaveLength(1)
    expect(screen.getByText('Counts are not available.')).toBeInTheDocument()
  })

  it('shows skeleton rows while loading', () => {
    show({ phase: 'loading', items: [], totals: undefined, filterOptions: undefined })
    expect(screen.getByText('Loading welds')).toBeInTheDocument()
    expect(screen.queryByRole('table', { name: 'Welds in review order' })).not.toBeInTheDocument()
  })

  it('shows the error with a retry button', async () => {
    const props = show({ phase: 'error', errorMessage: 'The server did not answer.', items: [] })
    expect(screen.getByRole('alert')).toHaveTextContent('The server did not answer.')
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(props.onRetry).toHaveBeenCalledOnce()
  })

  it('says when no welds match and offers to clear the filters', async () => {
    const props = show({ items: [], filters: { cellId: 2 } })
    const message = screen.getByText('No welds match these filters.')
    const state = within(message.closest('div') ?? document.body)
    await userEvent.click(state.getByRole('button', { name: 'Clear filters' }))
    expect(props.onFiltersChange).toHaveBeenCalledWith({})
  })

  it('loads more on request and shows the count', async () => {
    const props = show({ items: [weld(1), weld(2)], hasMore: true })
    expect(screen.getByText('Showing 2 welds, more available')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(props.onLoadMore).toHaveBeenCalledOnce()
  })

  it('cannot ask twice while more are loading', () => {
    show({ hasMore: true, loadingMore: true })
    expect(screen.getByRole('button', { name: 'Loading more…' })).toBeDisabled()
  })
})
