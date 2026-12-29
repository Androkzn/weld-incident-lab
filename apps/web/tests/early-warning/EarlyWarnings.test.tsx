import type { EarlyWarning, EarlyWarnings as Report } from '@weld/contracts'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { EarlyWarnings } from '../../src/features/early-warning/index.tsx'
import { queuePath } from '../../src/queue/filtersCodec.ts'
import { TimeZoneContext } from '../../src/ui/time-zone.ts'
import { makeReport, makeWarning, PLAYBOOK } from './fixtures.ts'

function show(report: Report | null | undefined, timeZone = 'UTC') {
  return render(
    <TimeZoneContext value={timeZone}>
      <MemoryRouter>
        <EarlyWarnings report={report} playbook={PLAYBOOK} queueHref={queuePath} />
      </MemoryRouter>
    </TimeZoneContext>,
  )
}

const showDaysLeft = (daysLeft: EarlyWarning['daysLeft']) =>
  show(makeReport({ warnings: [makeWarning({ daysLeft })] }))

describe('early warnings', () => {
  it('AC18.2 names cell, signal and limit, the margins, the days left and what to check', () => {
    show(makeReport())
    const card = screen.getByRole('article', { name: 'Cell C-01: current moves towards its lower limit' })
    expect(card).toHaveTextContent('Seen in welds that are still in window')
    expect(card).toHaveTextContent(
      'Nine in ten welds kept 30 % of the window as margin two weeks ago, now 12 %.',
    )
    expect(card).toHaveTextContent('At this pace it is used up in 9 to 13 days.')
    expect(card).toHaveTextContent('A trend carried on, not a promise.')
    const steps = within(card).getAllByRole('listitem')
    expect(steps[0]).toHaveTextContent('Check the contact tip of C-01 and its distance to the work.')
  })

  it.each([
    [{ from: 0, to: 0 }, 'used up now.'],
    [{ from: 1, to: 1 }, 'used up in 1 day.'],
    [{ from: 9, to: 9 }, 'used up in 9 days.'],
    [{ from: 0, to: 1 }, 'used up within 1 day.'],
    [{ from: 0, to: 3 }, 'used up within 3 days.'],
    [{ from: 25, to: 60 }, 'used up in 25 days or more.'],
  ])('AC18.2 the days left %o read "%s"', (daysLeft, words) => {
    showDaysLeft(daysLeft)
    expect(screen.getByText(/At this pace/)).toHaveTextContent(words)
  })

  it('AC18.2 the chart says in words what it draws', () => {
    show(makeReport())
    const chart = screen.getByRole('img', { name: /Margin of current to the lower limit in cell C-01/ })
    expect(chart).toHaveAccessibleName(/falls from 30 % to 12 % of the window on 2026-12-28/)
    expect(chart).toHaveAccessibleName(/reaches the limit between 2027-01-06 and 2027-01-10/)
    expect(chart).toHaveTextContent('Newest weld, Dec 28')
    expect(chart).toHaveTextContent('Jan 6 to 10')
  })

  it('AC18.2 the chart gives no last date where the rule looks no further', () => {
    showDaysLeft({ from: 25, to: 60 })
    const chart = screen.getByRole('img', { name: /reaches the limit on 2027-01-22 or later/ })
    expect(chart).toHaveTextContent('Jan 22 or later')
  })

  it('AC18.2 the daily margins are there as a table, the newest day first', async () => {
    show(makeReport())
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    await userEvent.click(screen.getByText('Show as a table'))
    const rows = within(await screen.findByRole('table')).getAllByRole('row')
    expect(rows).toHaveLength(29)
    expect(rows[1]).toHaveTextContent('2026-12-28')
  })

  it('AC18.2 shows what was done before', () => {
    const { cell } = makeWarning()
    const fix = {
      factor: { dimension: 'cell' as const, cell },
      note: 'Contact tip replaced.',
      closedBy: 'Quinn',
      closedAt: '2026-10-02T09:00:00.000Z',
    }
    show(makeReport({ warnings: [makeWarning({ fixedBefore: [fix] })] }))
    expect(screen.getByRole('region', { name: 'Fixed before' })).toHaveTextContent('Contact tip replaced.')
  })

  it('AC18.2 says so when no signal is moving, and how many were looked at', () => {
    const { container } = show(makeReport({ warnings: [] }))
    expect(
      screen.getByText('No signal is moving towards a limit. 14 signals looked at, last 14 days.'),
    ).toBeVisible()
    expect(container.querySelector('[data-tour]')).toBeNull()
  })

  it('AC18.2 does not call it calm when there are too few welds to tell', () => {
    show(makeReport({ newest: null, signals: 0, welds: 0, warnings: [] }))
    expect(screen.getByText('Not enough welds in the last 14 days to tell.')).toBeVisible()
    expect(screen.queryByText(/No signal is moving/)).not.toBeInTheDocument()
  })

  it('AC18.2 loading and a failed request each say so in one line', () => {
    const { unmount } = show(undefined)
    expect(screen.getByRole('status')).toHaveTextContent(/Looking for signals/)
    unmount()
    show(null)
    expect(screen.getByText('The early warning is not available right now.')).toBeVisible()
  })

  it('AC18.3 opens the cell and the 14 calendar days of the shop that the rule reads', () => {
    // Not Vancouver: whether its clocks still change depends on the age of the time zone data.
    show(makeReport(), 'America/Los_Angeles')
    const link = screen.getByRole('link', { name: 'Open the welds of C-01' })
    const query = new URLSearchParams(link.getAttribute('href')?.split('?')[1])
    // The newest weld is on the 27th there, so the first of 14 days is the 14th, from midnight.
    expect(Object.fromEntries(query)).toEqual({
      cellId: '1',
      from: '2026-12-14T08:00:00.000Z',
      to: '2026-12-28T02:30:00.000Z',
    })
  })
})
