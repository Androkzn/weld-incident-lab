import type { EditPlaybook } from '@weld/contracts'

/**
 * The text every shop starts with (D15). General checks, never a diagnosis: a welding engineer has to
 * confirm them for a real shop, and edits them there (spec section 6).
 */
export const STANDARD_PLAYBOOK: readonly EditPlaybook[] = [
  {
    dimension: 'cell',
    status: 'out_of_window',
    finding: null,
    look: 'The cell itself. Other cells do not show it.',
    steps: [
      'Weld one test piece and compare its signals with those of another cell.',
      'Inspect flagged welds, the most severe first. They show whether the others need it.',
    ],
    example: 'Contact tip replaced. Test piece welded, all signals inside the limits.',
  },
  ...(
    [
      ['current', 'Check the contact tip of {name} and its distance to the work.'],
      ['voltage', 'Check the ground connection and the power cables of {name}.'],
      ['wire_feed_speed', 'Check the liner, the drive rolls and the wire spool of {name}.'],
      ['travel_speed', 'Compare the programmed travel speed of {name} with its override.'],
    ] as const
  ).map(([finding, step]) => ({
    dimension: 'cell' as const,
    status: 'out_of_window' as const,
    finding,
    look: null,
    steps: [step],
    example: null,
  })),
  {
    dimension: 'cell',
    status: 'not_verifiable',
    finding: null,
    look: 'The way the data takes from this cell, not the welds. Nothing says that they were outside.',
    steps: ['Where readings are lost for good, decide which welds to inspect.'],
    example: 'Network cable replaced, local buffer checked. Readings arrive complete again.',
  },
  ...(
    [
      ['conflicting_samples', 'Find out why {name} sends two versions of the same moment.'],
      [
        'telemetry_gap',
        'Check the network link and the local buffer of {name}, then send the missing readings again.',
      ],
      ['insufficient_coverage', 'Check whether a sensor of {name} drops out during a weld.'],
      ['no_window_defined', 'Add the missing limits for the states {name} reports.'],
      ['sampling_too_slow', 'Set the sampling of {name} to 5 readings a second or more.'],
      ['samples_after_end', 'Check the clock of {name} and when it closes a record.'],
    ] as const
  ).map(([finding, step]) => ({
    dimension: 'cell' as const,
    status: 'not_verifiable' as const,
    finding,
    look: null,
    steps: [step],
    example: null,
  })),
  {
    dimension: 'software',
    status: 'out_of_window',
    finding: null,
    look: 'The software and its settings, before any single cell. A worn part would show on one cell, not on several.',
    steps: [
      'Compare the settings of {name} with the version before it, starting with {signals}.',
      'Weld one test piece on the same cell with each version.',
      'Do not install {name} on more cells until this is clear.',
    ],
    example: 'Went back to the version before on all cells. Test pieces welded and compared.',
  },
  {
    dimension: 'software',
    status: 'not_verifiable',
    finding: null,
    look: 'How {name} records and sends its readings, before any single cell.',
    steps: [
      'Compare how {name} and the version before it send readings.',
      'Do not install {name} on more cells until this is clear.',
    ],
    example: 'Went back to the version before on all cells. Readings arrive complete again.',
  },
  {
    dimension: 'procedure',
    status: 'out_of_window',
    finding: null,
    look: 'The settings or the limits of this procedure. It stands out across cells.',
    steps: [
      'Ask the welding engineer to compare the limits of {name} with the approved document.',
      'Compare the settings of the cells that weld it, starting with {signals}.',
      'Inspect flagged welds, the most severe first.',
    ],
    example: 'Settings brought in line with the approved document on all cells.',
  },
  {
    dimension: 'procedure',
    status: 'not_verifiable',
    finding: null,
    look: 'The limits stored for this procedure. They may be incomplete.',
    steps: [
      'Compare the stored limits of {name} with the approved document.',
      'Add what is missing as a new revision.',
    ],
    example: 'Missing limits added as a new revision.',
  },
  {
    dimension: 'wire',
    status: 'out_of_window',
    finding: null,
    look: 'The wire, before any robot. Cells that do not share a part show the same trouble.',
    steps: [
      'Set {name} aside on every cell until this is clear.',
      'Weld one test piece on the same cell with {name} and with another batch.',
      'Send the supplier the batch number and the figures for {signals}.',
      'Inspect flagged welds, the most severe first.',
    ],
    example: 'Batch taken off all cells and returned to the supplier. Test pieces welded with a new batch.',
  },
]

/** What Harbour Pipe Works does differently, so that the two shops do not start with the same text (AC19.2). */
const HARBOUR: readonly EditPlaybook[] = [
  {
    dimension: 'cell',
    status: 'out_of_window',
    finding: null,
    look: 'The cell and the pipe fit-up. Other cells do not show it.',
    steps: [
      'Stop {name} for new spools and tell the shift lead.',
      'Weld one test ring and show it to the welding coordinator before {name} goes on.',
      'Inspect flagged welds, the most severe first.',
    ],
    example: 'Contact tip replaced. Test ring welded and shown to the welding coordinator.',
  },
]

const keyOf = ({ dimension, status, finding }: EditPlaybook) => `${dimension} ${status} ${finding}`

export const PLAYBOOKS: Record<string, readonly EditPlaybook[]> = {
  northline: STANDARD_PLAYBOOK,
  harbour: STANDARD_PLAYBOOK.map((entry) => HARBOUR.find((own) => keyOf(own) === keyOf(entry)) ?? entry),
}
