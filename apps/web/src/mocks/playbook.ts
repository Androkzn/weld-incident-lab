import type { PlaybookEntry } from '@weld/contracts'

type General = Pick<PlaybookEntry, 'dimension' | 'status' | 'steps'> & { look: string; example: string }

const general = (entry: General): PlaybookEntry => ({ ...entry, finding: null, edited: null })

const forFinding = (
  status: PlaybookEntry['status'],
  finding: PlaybookEntry['finding'],
  step: string,
): PlaybookEntry => ({
  dimension: 'cell',
  status,
  finding,
  look: null,
  steps: [step],
  example: null,
  edited: null,
})

/** A short playbook that has every kind of entry. The texts of the product come from its database (D15). */
export const standardPlaybook = (shop: string): PlaybookEntry[] => [
  general({
    dimension: 'cell',
    status: 'out_of_window',
    look:
      shop === 'harbour'
        ? 'The cell and the pipe fit-up. Other cells do not show it.'
        : 'The cell itself. Other cells do not show it.',
    steps: [
      'Weld one test piece and compare its signals with those of another cell.',
      'Inspect flagged welds, the most severe first. They show whether the others need it.',
    ],
    example: 'Contact tip replaced. Test piece welded, all signals inside the limits.',
  }),
  forFinding('out_of_window', 'current', 'Check the contact tip of {name} and its distance to the work.'),
  forFinding('out_of_window', 'voltage', 'Check the ground connection and the power cables of {name}.'),
  general({
    dimension: 'cell',
    status: 'not_verifiable',
    look: 'The way the data takes from this cell, not the welds. Nothing says that they were outside.',
    steps: ['Where readings are lost for good, decide which welds to inspect.'],
    example: 'Network cable replaced, local buffer checked. Readings arrive complete again.',
  }),
  forFinding(
    'not_verifiable',
    'telemetry_gap',
    'Check the network link and the local buffer of {name}, then send the missing readings again.',
  ),
  general({
    dimension: 'software',
    status: 'out_of_window',
    look: 'The software and its settings, before any single cell.',
    steps: [
      'Compare the settings of {name} with the version before it, starting with {signals}.',
      'Weld one test piece on the same cell with each version.',
      'Do not install {name} on more cells until this is clear.',
    ],
    example: 'Went back to the version before on all cells. Test pieces welded and compared.',
  }),
  general({
    dimension: 'software',
    status: 'not_verifiable',
    look: 'How {name} records and sends its readings, before any single cell.',
    steps: ['Compare how {name} and the version before it send readings.'],
    example: 'Went back to the version before on all cells. Readings arrive complete again.',
  }),
  general({
    dimension: 'procedure',
    status: 'out_of_window',
    look: 'The settings or the limits of this procedure. It stands out across cells.',
    steps: ['Ask the welding engineer to compare the limits of {name} with the approved document.'],
    example: 'Settings brought in line with the approved document on all cells.',
  }),
  general({
    dimension: 'procedure',
    status: 'not_verifiable',
    look: 'The limits stored for this procedure. They may be incomplete.',
    steps: ['Compare the stored limits of {name} with the approved document.'],
    example: 'Missing limits added as a new revision.',
  }),
  // Only for welds out of window: wire is not compared for readings that did not arrive (D13).
  general({
    dimension: 'wire',
    status: 'out_of_window',
    look: 'The wire, before any robot. Cells that do not share a part show the same trouble.',
    steps: [
      'Set {name} aside on every cell until this is clear.',
      'Weld one test piece on the same cell with {name} and with another batch.',
    ],
    example: 'Batch taken off all cells. Test pieces welded with a new batch.',
  }),
]
