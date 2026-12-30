import { PatternReport } from '@weld/contracts'
import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { filtersOf, perWeek } from '../../src/features/patterns/advice.ts'
import { Patterns, type PatternsProps } from '../../src/features/patterns/index.tsx'
import { filtersFromSearchParams, queuePath } from '../../src/queue/filtersCodec.ts'

const cell = (id: number, name: string, sourceClass = 'adaptive_robot') => ({
  id,
  name,
  site: 'Yard',
  sourceClass,
})

const report = PatternReport.parse({
  from: '2026-11-30T00:00:00Z',
  to: '2026-12-28T00:00:00Z',
  flagged: 1046,
  covered: 281,
  closed: [],
  newest: '2026-12-28T00:00:00Z',
  patterns: [
    {
      status: 'not_verifiable',
      factor: { dimension: 'cell', cell: cell(7, 'S-02', 'sensor_package') },
      returned: null,
      findings: ['telemetry_gap', 'insufficient_coverage'],
      flagged: 252,
      welds: 1575,
      otherFlagged: 233,
      otherWelds: 9402,
      cells: [{ cell: cell(7, 'S-02', 'sensor_package'), flagged: 252, welds: 1575 }],
    },
    {
      status: 'out_of_window',
      factor: { dimension: 'software', version: '4.3.0' },
      returned: null,
      findings: ['wire_feed_speed'],
      flagged: 29,
      welds: 778,
      otherFlagged: 103,
      otherWelds: 10_199,
      cells: [
        { cell: cell(1, 'R-01'), flagged: 12, welds: 278 },
        { cell: cell(2, 'R-02'), flagged: 12, welds: 251 },
        { cell: cell(3, 'R-03'), flagged: 5, welds: 249 },
      ],
    },
  ],
})

function show(overrides: Partial<PatternsProps> = {}) {
  render(
    <MemoryRouter>
      <Patterns report={report} period="the last 30 days" queueHref={queuePath} {...overrides} />
    </MemoryRouter>,
  )
}
const card = (name: string) => within(screen.getByRole('article', { name }))

describe('what flagged welds have in common', () => {
  it('AC16.4 says first how much of the work the patterns cover', () => {
    show()
    expect(screen.getByRole('region', { name: 'What the flagged welds have in common' })).toHaveTextContent(
      '281 of the 1,046 flagged welds of the last 30 days share one of 2 things.',
    )
  })

  it('AC16.5 names what different cells share, where to look and what to do', () => {
    show()
    const software = card('Software 4.3.0')
    expect(software.getByText('3 cells, one software version')).toBeInTheDocument()
    expect(software.getByText(/Wire feed speed outside the limits in 29 of 778 welds\./)).toHaveTextContent(
      '3.7 times the rate of all other welds.',
    )
    expect(software.getByText('R-02: 12')).toBeInTheDocument()
    expect(software.getByText(/before any single cell/)).toBeInTheDocument()
    expect(software.getAllByRole('listitem').at(-1)).toHaveTextContent('Do not install 4.3.0 on more cells')
  })

  it('AC16.5 missing data sends a person to the data path and not to the welds', () => {
    show()
    const link = card('Cell S-02')
    expect(link.getByText(/Telemetry gap or low coverage in the record in 252 of 1,575 welds/)).toBeVisible()
    expect(link.getByText('Check the network link and the local buffer of S-02.')).toBeInTheDocument()
  })

  it('AC16.5 carries the past rate on for a week, and only when the period has a length', () => {
    show()
    expect(card('Software 4.3.0').getByText(/If nothing changes:/).parentElement).toHaveTextContent(
      'If nothing changes: about 7 such welds a week. At the rate of the others it would be 2.',
    )
    const [first] = report.patterns
    if (!first) throw new Error('missing fixture')
    expect(perWeek(first, { from: null, to: null })).toBeNull()
  })

  it('AC16.3 opens exactly the welds it counts', () => {
    show()
    const link = card('Software 4.3.0').getByRole('link', { name: 'Open these 29 welds' })
    const address = link.getAttribute('href') ?? ''
    const [, pattern] = report.patterns
    if (!pattern) throw new Error('missing fixture')
    expect(filtersFromSearchParams(new URLSearchParams(address.split('?')[1]))).toEqual(filtersOf(pattern))
    expect(filtersOf(pattern)).toEqual({
      status: ['out_of_window'],
      software: '4.3.0',
      finding: ['wire_feed_speed'],
    })
  })

  it('AC16.4 calls it a lead, never a cause', () => {
    show()
    expect(screen.getByText(/A lead, not a proven cause\./)).toBeInTheDocument()
  })

  it('AC16.4 says when nothing stands out, while it compares, and when it cannot', () => {
    show({ report: { ...report, patterns: [], covered: 0 } })
    expect(screen.getByText(/Nothing stands out among the 1,046 flagged welds/)).toBeInTheDocument()
    show({ report: undefined })
    expect(screen.getByRole('status')).toHaveTextContent('Comparing cells, procedures and software versions…')
    show({ report: null })
    expect(screen.getByText(/The comparison is not available right now/)).toBeInTheDocument()
  })

  it('AC17.1 closes the whole group with a note, and says what that does not do', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn().mockResolvedValue(undefined)
    show({ onClose })
    const group = card('Cell S-02')
    await user.click(group.getByRole('button', { name: 'Cause fixed' }))
    expect(group.getByText(/a repair does not check them/)).toBeInTheDocument()
    expect(group.getByRole('button', { name: 'Close this group' })).toBeDisabled()
    await user.click(group.getByRole('button', { name: /^Use an example/ }))
    await user.click(group.getByRole('button', { name: 'Close this group' }))
    expect(onClose).toHaveBeenCalledExactlyOnceWith(
      report.patterns[0],
      'Network cable replaced, local buffer checked. Readings arrive complete again.',
    )
  })

  it('AC17.1 keeps the note when closing fails, and offers nothing to a role that may not close', async () => {
    const user = userEvent.setup()
    show({ onClose: vi.fn().mockRejectedValue(new Error('The service is busy.')) })
    const group = card('Cell S-02')
    await user.click(group.getByRole('button', { name: 'Cause fixed' }))
    await user.type(group.getByRole('textbox', { name: 'What was fixed?' }), 'New cable')
    await user.click(group.getByRole('button', { name: 'Close this group' }))
    expect(await group.findByRole('alert')).toHaveTextContent('The service is busy.')
    expect(group.getByRole('textbox')).toHaveValue('New cable')
    cleanup()
    show()
    expect(screen.queryByRole('button', { name: 'Cause fixed' })).not.toBeInTheDocument()
  })

  it('AC17.3 lists what was fixed and whether it held', () => {
    const [first, second] = report.patterns
    if (!first || !second) throw new Error('missing fixture')
    const closing = {
      closedBy: 'M. Quality',
      closedAt: '2026-12-28T10:00:00Z',
      weldsSince: 0,
      flaggedSince: 0,
    }
    const cable = {
      ...closing,
      status: first.status,
      factor: first.factor,
      note: 'New cable',
      hasReturned: false,
    }
    const version = {
      ...closing,
      status: second.status,
      factor: second.factor,
      note: 'Settings',
      hasReturned: true,
    }
    const returned = { note: 'Settings', closedBy: 'M. Quality', closedAt: closing.closedAt }
    show({ report: { ...report, patterns: [{ ...second, returned }], closed: [cable, version] } })
    const fixed = within(screen.getByRole('region', { name: 'Fixed causes' })).getAllByRole('listitem')
    expect(fixed[0]).toHaveTextContent('Cell S-02 (not verifiable): New cable')
    expect(fixed[0]).toHaveTextContent('Watching. No weld has come in since.')
    expect(fixed[1]).toHaveTextContent('It came back: see above.')
    expect(card('Software 4.3.0').getByText(/Fixed before by M\. Quality: Settings/)).toBeInTheDocument()
  })
})
