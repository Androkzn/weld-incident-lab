import { FilterOptions, Summary } from '@weld/contracts'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { OverviewView, type OverviewViewProps } from '../../src/features/overview/index.tsx'
import { toBuckets } from '../../src/features/overview/buckets.ts'
import { findStandout, MIN_WELDS } from '../../src/features/overview/standout.ts'
import { TimeZoneContext } from '../../src/ui/time-zone.ts'

const counts = (out: number, unverified: number, inside: number) => ({
  out_of_window: out,
  not_verifiable: unverified,
  in_window: inside,
})

const cell = (id: number, name: string) => ({ id, name, site: 'Bay 1', sourceClass: 'adaptive_robot' })
const procedure = { id: 7, code: 'WPS-12', revision: 3, process: 'GMAW' }

function summaryOf(overrides: Record<string, unknown> = {}): Summary {
  return Summary.parse({
    from: '2026-12-22T00:00:00.000Z',
    to: '2026-12-28T14:05:00.000Z',
    totals: counts(30, 20, 350),
    awaitingReview: 12,
    partialScope: 40,
    byCell: [
      { cell: cell(1, 'C-01'), counts: counts(5, 10, 185) },
      { cell: cell(2, 'C-02'), counts: counts(25, 10, 165) },
    ],
    byProcedure: [
      { procedure, counts: counts(30, 18, 340) },
      { procedure: null, counts: counts(0, 2, 10) },
    ],
    byDay: [
      { date: '2026-12-22', counts: counts(10, 5, 185) },
      { date: '2026-12-28', counts: counts(20, 15, 165) },
    ],
    ...overrides,
  })
}

const twoCells = (first: ReturnType<typeof counts>, second: ReturnType<typeof counts>) =>
  summaryOf({
    byCell: [
      { cell: cell(1, 'C-01'), counts: first },
      { cell: cell(2, 'C-02'), counts: second },
    ],
    byProcedure: [],
  })

const filterOptions = FilterOptions.parse({
  cells: [],
  procedures: [],
  range: { from: '2026-01-01T00:00:00.000Z', to: '2026-12-28T14:05:00.000Z' },
  lastIngestedAt: null,
})

function show({ timeZone = 'UTC', ...overrides }: Partial<OverviewViewProps> & { timeZone?: string } = {}) {
  const props: OverviewViewProps = {
    phase: 'ready',
    onRetry: vi.fn(),
    period: '7d',
    onPeriodChange: vi.fn(),
    summary: summaryOf(),
    filterOptions,
    queueHref: (filters) => `/queue?f=${encodeURIComponent(JSON.stringify(filters))}`,
    ...overrides,
  }
  render(
    <MemoryRouter>
      <TimeZoneContext value={timeZone}>
        <OverviewView {...props} />
      </TimeZoneContext>
    </MemoryRouter>,
  )
  return props
}

const filtersOf = (link: HTMLElement): unknown =>
  JSON.parse(decodeURIComponent((link.getAttribute('href') ?? '').split('f=')[1] ?? ''))

const link = (name: string | RegExp) => screen.getByRole('link', { name })

describe('rates', () => {
  it('AC0.1 gives rates with counts by cell, procedure and day', async () => {
    show()
    expect(link('C-02, out of window: 12.5 % (25 of 200)')).toBeInTheDocument()
    expect(link('WPS-12 rev 3, not verifiable: 4.6 % (18 of 388)')).toBeInTheDocument()
    expect(link('Out-of-window rate: 7.5 % (30 of 400)')).toBeInTheDocument()
    // AC0.3: welds without a procedure are a list too, not a dead end.
    expect(filtersOf(link(/^No procedure linked, not verifiable/))).toMatchObject({ procedureLinked: false })
    expect(link(/^2026-12-28: Out of window 10 % \(20 of 200\)/)).toBeInTheDocument()
    // Days without welds are part of the period.
    expect(link(/^2026-12-25: no welds/)).toBeInTheDocument()
    await userEvent.click(screen.getByText('Show as a table'))
    const table = await screen.findByRole('table', { name: 'Rate by day' })
    expect(within(table).getAllByRole('row')).toHaveLength(8)
  })

  it('AC0.1 equal rates have equally long bars in both lists', () => {
    show({
      summary: summaryOf({
        byCell: [
          { cell: cell(1, 'C-01'), counts: counts(20, 0, 180) },
          { cell: cell(2, 'C-02'), counts: counts(2, 0, 198) },
        ],
        byProcedure: [
          { procedure, counts: counts(30, 6, 264) },
          { procedure: null, counts: counts(0, 100, 0) },
        ],
      }),
    })
    const bar = (name: RegExp) => link(name).closest('div')?.querySelector('svg > rect:nth-of-type(2)')
    const width = bar(/^C-01, out of window: 10 %/)?.getAttribute('width')
    expect(width).toMatch(/%$/)
    expect(bar(/^WPS-12 rev 3, out of window: 10 %/)?.getAttribute('width')).toBe(width)
    // None of these can be checked, whatever the shop does: a bar would only shorten all the others.
    expect(bar(/^No procedure linked, not verifiable: 100 %/)).toBeNull()
  })

  it('AC12.2 explains the statuses next to their rates', () => {
    show()
    expect(screen.getByRole('list', { name: 'What the statuses mean' })).toHaveTextContent(
      /not a quality verdict/,
    )
  })

  it('AC0.1 offers the four periods', async () => {
    const props = show()
    expect(screen.getByRole('radio', { name: '7 days' })).toBeChecked()
    await userEvent.click(screen.getByRole('radio', { name: 'All time' }))
    expect(props.onPeriodChange).toHaveBeenCalledWith('all')
  })

  it('AC0.1 shows weeks when the period has too many days, and says so', () => {
    const summary = summaryOf({ from: '2025-12-29T00:00:00.000Z' })
    const { unit, buckets } = toBuckets(summary, 'UTC')
    expect(unit).toBe('week')
    expect(buckets.at(-1)).toMatchObject({ first: '2026-12-22', last: '2026-12-28' })
    expect(buckets.reduce((sum, b) => sum + b.counts.out_of_window, 0)).toBe(30)
    show({ summary, period: 'all' })
    expect(screen.getByRole('heading', { name: 'Rate by week' })).toBeInTheDocument()
    expect(screen.getByText(/each point is a week/)).toBeInTheDocument()
  })

  it('AC0.2 says the period ends at the newest record, in the shop time zone', () => {
    show({ timeZone: 'America/Los_Angeles' })
    expect(screen.getByText(/Up to 2026-12-28 06:05, the newest record\./)).toBeInTheDocument()
  })

  it('AC0.3 every figure links to the welds it counts', () => {
    show()
    expect(filtersOf(link('C-02, out of window: 12.5 % (25 of 200)'))).toEqual({
      cellId: 2,
      status: ['out_of_window'],
    })
    expect(filtersOf(link('C-02: 200 welds'))).toEqual({ cellId: 2 })
    expect(filtersOf(link('400 welds in this period'))).toEqual({})
    expect(filtersOf(link('Not-verifiable rate: 5 % (20 of 400)'))).toEqual({ status: ['not_verifiable'] })
    expect(filtersOf(link('Awaiting review: 12 welds'))).toEqual({
      status: ['out_of_window', 'not_verifiable'],
      review: 'unreviewed',
    })
    // A day is bounded by the period: its last instant is the newest record.
    expect(filtersOf(link(/^2026-12-28:/))).toEqual({
      from: '2026-12-28T00:00:00.000Z',
      to: '2026-12-28T14:05:00.000Z',
      status: ['out_of_window', 'not_verifiable'],
    })
  })

  it('AC12.1 the chart is one tab stop with a tooltip, moved with the arrow keys', async () => {
    const user = userEvent.setup()
    show()
    const newest = link(/^2026-12-28:/)
    expect(newest).toHaveAttribute('tabindex', '0')
    expect(link(/^2026-12-27:/)).toHaveAttribute('tabindex', '-1')
    newest.focus()
    expect(await screen.findByRole('tooltip')).toHaveTextContent('200 welds')
    await user.keyboard('{ArrowLeft}')
    expect(link(/^2026-12-27:/)).toHaveFocus()
    expect(screen.getByRole('tooltip')).toHaveTextContent('2026-12-27')
  })
})

describe('standout rule', () => {
  it('names a cell at twice the rate of the others', () => {
    // 8 % against 4 %.
    expect(findStandout(twoCells(counts(8, 0, 192), counts(16, 0, 184)))).toMatchObject({
      kind: 'found',
      group: { name: 'C-02' },
    })
  })

  it('stays silent just below twice the rate', () => {
    expect(findStandout(twoCells(counts(8, 0, 192), counts(15, 0, 185))).kind).toBe('none')
  })

  it('does not call out a cell with too few welds, however high its rate', () => {
    const small = counts(20, 0, MIN_WELDS - 21)
    expect(findStandout(twoCells(counts(8, 0, 192), small)).kind).toBe('too_few')
    expect(findStandout(twoCells(counts(8, 0, 192), counts(20, 0, MIN_WELDS - 20))).kind).toBe('found')
  })

  it('writes the sentence from the numbers', () => {
    show({ summary: twoCells(counts(6, 0, 194), counts(25, 0, 175)) })
    expect(
      screen.getByText(
        (_, node) =>
          node?.tagName === 'P' &&
          node.textContent ===
            'C-02 had 12.5 % of its welds out of window, about four times the rate of the other cells.',
      ),
    ).toBeInTheDocument()
  })

  it('says when nothing stands out and states the minimum', () => {
    show({ summary: twoCells(counts(10, 0, 190), counts(11, 0, 189)) })
    expect(screen.getByText('No cell or procedure stands out on its out-of-window rate.')).toBeInTheDocument()
    expect(screen.getByText(/fewer than 50 welds are not compared/)).toBeInTheDocument()
  })
})

describe('states', () => {
  it('shows loading before the first counts', () => {
    show({ phase: 'loading', summary: undefined })
    expect(screen.getByText('Loading the overview')).toBeInTheDocument()
  })

  it('keeps the previous figures while a new period loads', () => {
    show({ phase: 'loading' })
    expect(screen.getByText('Loading the new period…')).toBeInTheDocument()
    expect(link('Awaiting review: 12 welds')).toBeInTheDocument()
  })

  it('shows the error with a retry button', async () => {
    const props = show({ phase: 'error', errorMessage: 'The server did not answer.' })
    expect(screen.getByRole('alert')).toHaveTextContent('The server did not answer.')
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(props.onRetry).toHaveBeenCalledOnce()
  })

  it('offers all time when the period is empty', async () => {
    const empty = summaryOf({ totals: counts(0, 0, 0), byCell: [], byProcedure: [], byDay: [] })
    const props = show({ summary: empty })
    await userEvent.click(screen.getByRole('button', { name: 'Show all time' }))
    expect(props.onPeriodChange).toHaveBeenCalledWith('all')
  })
})
