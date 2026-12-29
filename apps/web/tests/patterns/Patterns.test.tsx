import { Pattern, PatternReport, Playbook } from '@weld/contracts'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import {
  adviceFor,
  factorValueOf,
  filtersOf,
  perWeek,
  type AdviceSubject,
} from '../../src/features/patterns/advice.ts'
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
  compared: { welds: 10_977, cells: 7, versions: 1, procedures: 3, batches: 26 },
  newest: '2026-12-28T00:00:00Z',
  patterns: [
    {
      status: 'not_verifiable',
      factor: { dimension: 'cell', cell: cell(7, 'S-02', 'sensor_package') },
      returned: null,
      fixedBefore: [],
      findings: ['telemetry_gap', 'insufficient_coverage'],
      flagged: 252,
      welds: 1575,
      otherFlagged: 233,
      otherWelds: 9402,
      severity: null,
      cells: [{ cell: cell(7, 'S-02', 'sensor_package'), flagged: 252, welds: 1575 }],
    },
    {
      status: 'out_of_window',
      factor: { dimension: 'software', version: '4.3.0' },
      returned: null,
      fixedBefore: [],
      findings: ['wire_feed_speed'],
      flagged: 29,
      welds: 778,
      otherFlagged: 103,
      otherWelds: 10_199,
      severity: { high: 8, medium: 14, low: 7 },
      cells: [
        { cell: cell(1, 'R-01'), flagged: 12, welds: 278 },
        { cell: cell(2, 'R-02'), flagged: 12, welds: 251 },
        { cell: cell(3, 'R-03'), flagged: 5, welds: 249 },
      ],
    },
  ],
})

const wire = Pattern.parse({
  status: 'out_of_window',
  factor: { dimension: 'wire', batch: 'WB-7741' },
  returned: null,
  fixedBefore: [],
  findings: ['current'],
  flagged: 58,
  welds: 702,
  otherFlagged: 71,
  otherWelds: 10_275,
  severity: { high: 30, medium: 20, low: 8 },
  cells: [
    { cell: cell(1, 'R-01'), flagged: 24, welds: 240 },
    { cell: cell(4, 'C-01'), flagged: 19, welds: 231 },
    { cell: cell(2, 'R-02'), flagged: 15, welds: 231 },
  ],
})
const withWire = { ...report, patterns: [...report.patterns, wire] }

const entry = (dimension: string, status: string, steps: string[], finding: string | null = null) => ({
  dimension,
  status,
  finding,
  look: finding ? null : `Look at {name}, before any single cell.`,
  steps,
  example: finding ? null : `{name} repaired.`,
  edited: null,
})

const playbook = Playbook.parse({
  entries: [
    entry('cell', 'not_verifiable', ['Decide which welds to inspect.']),
    entry('cell', 'not_verifiable', ['Check the sensor of {name}.'], 'insufficient_coverage'),
    entry('cell', 'not_verifiable', ['Check the network link of {name}.'], 'telemetry_gap'),
    entry('cell', 'out_of_window', ['Weld a test piece.']),
    entry('software', 'out_of_window', [
      'Compare the settings, starting with {signals}.',
      'Do not install {name} on more cells.',
    ]),
    entry('wire', 'out_of_window', ['Set {name} aside.', 'Send the supplier the figures for {signals}.']),
  ],
})

function show(overrides: Partial<PatternsProps> = {}) {
  render(
    <MemoryRouter>
      <Patterns
        report={report}
        playbook={playbook}
        period="the last 30 days"
        queueHref={queuePath}
        {...overrides}
      />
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

  it('AC16.10 shows priority and severity, and says how each is counted when asked', () => {
    show()
    const first = card('Cell S-02')
    expect(first.getByText('Check first')).toBeInTheDocument()
    expect(first.getByText('Unknown')).toBeInTheDocument()
    const software = card('Software 4.3.0')
    expect(software.getByText('Medium')).toBeInTheDocument()
    expect(software.getByText('8 of 29 high')).toBeInTheDocument()

    expect(software.getByText('21 extra welds')).toBeInTheDocument()

    const button = software.getByRole('button', { name: 'How priority is counted' })
    fireEvent.click(button)
    // 778 welds at 103 of 10,199.
    expect(software.getByRole('note')).toHaveTextContent('it would be about 8, so 21 more than usual')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(software.queryByRole('note')).toBeNull()
    fireEvent.click(software.getByRole('button', { name: 'How severity is counted' }))
    expect(software.getByRole('note')).toHaveTextContent('8 high, 14 medium, 7 low')
    fireEvent.pointerDown(document.body)
    expect(software.queryByRole('note')).toBeNull()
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
    expect(link.getByText('Check the network link of S-02.')).toBeInTheDocument()
  })

  it('AC16.5 carries the past rate on for a week, and only when the period has a length', () => {
    show()
    expect(card('Software 4.3.0').getByText(/If nothing changes:/).parentElement).toHaveTextContent(
      'If nothing changes: expect about 7 more flagged welds each week. Normal would be about 2.',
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

  it('AC16.1 AC16.5 names a wire batch that several cells share', () => {
    show({ report: withWire })
    const batch = card('Wire batch WB-7741')
    expect(batch.getByText('3 cells, one wire batch')).toBeInTheDocument()
    expect(batch.getByText('C-01: 19')).toBeInTheDocument()
    expect(batch.getByText('Look at WB-7741, before any single cell.')).toBeInTheDocument()
    expect(batch.getByText('Send the supplier the figures for current.')).toBeInTheDocument()
  })

  it('AC16.3 opens exactly the welds of a wire batch', () => {
    show({ report: withWire })
    const link = card('Wire batch WB-7741').getByRole('link', { name: 'Open these 58 welds' })
    const [, search] = (link.getAttribute('href') ?? '').split('?')
    const filters = { status: ['out_of_window'], wire: 'WB-7741', finding: ['current'] }
    expect(filtersOf(wire)).toEqual(filters)
    expect(filtersFromSearchParams(new URLSearchParams(search))).toEqual(filters)
  })

  it('AC17.1 closes a wire batch by its number', () => {
    expect(factorValueOf(wire)).toEqual({ dimension: 'wire', value: 'WB-7741' })
  })

  it('AC16.4 calls it a lead, never a cause', () => {
    show()
    expect(screen.getByText(/A lead, not a proven cause\./)).toBeInTheDocument()
  })

  it('AC16.4 says when nothing stands out, while it compares, and when it cannot', () => {
    show({ report: { ...report, patterns: [], covered: 0 } })
    expect(screen.getByText(/Nothing stands out among the 1,046 flagged welds/)).toHaveTextContent(
      'no cell, procedure, software version or wire batch is behind an unusual share of them.',
    )
    show({ report: undefined })
    expect(screen.getByRole('status')).toHaveTextContent(
      'Comparing cells, procedures, software versions and wire batches…',
    )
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
    expect(onClose).toHaveBeenCalledExactlyOnceWith(report.patterns[0], 'S-02 repaired.')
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

describe('advice from the playbook', () => {
  const subject: AdviceSubject = {
    dimension: 'cell',
    status: 'not_verifiable',
    findings: ['telemetry_gap', 'insufficient_coverage'],
    name: 'S-02',
  }

  it('AC19.1 puts the steps of what was found first, in its order, and fills in the name', () => {
    expect(adviceFor(subject, playbook)).toEqual({
      look: 'Look at S-02, before any single cell.',
      steps: [
        'Check the network link of S-02.',
        'Check the sensor of S-02.',
        'Decide which welds to inspect.',
      ],
      example: 'S-02 repaired.',
    })
  })

  it.each([
    [['current', 'voltage', 'travel_speed'], 'current, voltage and travel speed'],
    [['current', 'voltage'], 'current and voltage'],
    [['wire_feed_speed'], 'wire feed speed'],
    [['telemetry_gap'], 'how readings are sent'],
  ] as const)('AC19.1 names the signals of %j', (findings, words) => {
    const software = { dimension: 'software', status: 'out_of_window', findings, name: '4.3.0' } as const
    expect(adviceFor(software, playbook)?.steps[0]).toBe(`Compare the settings, starting with ${words}.`)
  })

  it('AC19.1 shows six steps at most, and nothing while the playbook is unknown', () => {
    const steps = ['1', '2', '3', '4', '5', '6']
    const long = Playbook.parse({
      entries: [
        entry('cell', 'not_verifiable', steps),
        entry('cell', 'not_verifiable', ['First.'], 'telemetry_gap'),
      ],
    })
    expect(adviceFor(subject, long)?.steps).toEqual(['First.', '1', '2', '3', '4', '5'])
    expect(adviceFor(subject, undefined)).toBeNull()
    expect(adviceFor({ ...subject, dimension: 'procedure' }, playbook)).toBeNull()
  })

  it('AC19.1 a card links to the playbook, and stays useful without it', () => {
    show()
    expect(card('Cell S-02').getByRole('link', { name: "From this shop's playbook" })).toHaveAttribute(
      'href',
      '/playbook',
    )
    cleanup()
    show({ playbook: undefined })
    expect(card('Cell S-02').queryByText(/playbook/)).not.toBeInTheDocument()
    cleanup()
    show({ playbook: null, onClose: vi.fn() })
    const group = card('Cell S-02')
    expect(group.getByText('The playbook of this shop has no text to show right now.')).toBeVisible()
    expect(group.getByRole('link', { name: 'Open these 252 welds' })).toBeVisible()
    expect(group.getByRole('button', { name: 'Cause fixed' })).toBeVisible()
  })

  it('AC19.4 shows what was fixed before elsewhere, with who and when', () => {
    const [first] = report.patterns
    if (!first) throw new Error('missing fixture')
    const fix = {
      factor: {
        dimension: 'cell' as const,
        cell: { ...cell(3, 'R-03'), sourceClass: 'adaptive_robot' as const },
      },
      note: 'New network switch.',
      closedBy: 'M. Quality',
      closedAt: '2026-12-20T10:00:00Z',
    }
    show({ report: { ...report, patterns: [{ ...first, fixedBefore: [fix] }] } })
    const past = card('Cell S-02').getByRole('region', { name: 'Fixed before' })
    expect(past).toHaveTextContent('Cell R-03: New network switch.')
    expect(past).toHaveTextContent('M. Quality · 2026-12-20')
    cleanup()
    show()
    expect(screen.queryByRole('region', { name: 'Fixed before' })).not.toBeInTheDocument()
  })

  it('AC19.5 says how much was counted for this page', () => {
    show()
    expect(screen.getByText(/^Counted for this page just now/)).toHaveTextContent(
      'Counted for this page just now: 10,977 welds, 7 cells, 1 software version, 3 procedures and 26 wire batches, each compared with all other welds.',
    )
    cleanup()
    show({ report: { ...report, compared: { ...report.compared, procedures: 1, batches: 1 } } })
    expect(screen.getByText(/^Counted for this page just now/)).toHaveTextContent(
      '1 procedure and 1 wire batch, each compared',
    )
  })
})
