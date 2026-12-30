import type { ClosePattern, Pattern } from '@weld/contracts'
import { formatCount } from '../../ui/format.ts'
import { PARAMETER_LABEL } from '../../ui/vocabulary.ts'
import type { QueueFilters } from '../review-queue/contract.ts'

/*
 * What a person can do about a pattern. Fixed text chosen by what the welds share and what was found: the
 * figures say where, these lines say what to try. They are checks to make, never a diagnosis, and a welding
 * engineer has to confirm them for a real shop (spec section 6).
 */
export type Advice = {
  look: string
  steps: string[]
  /** What a person might write when it is fixed. An example to edit. */
  example: string
}

const isParameter = (finding: string): finding is keyof typeof PARAMETER_LABEL => finding in PARAMETER_LABEL

export const nameOf = ({ factor }: Pick<Pattern, 'factor'>): string => {
  if (factor.dimension === 'software') return `Software ${factor.version}`
  if (factor.dimension === 'cell') return `Cell ${factor.cell.name}`
  return `${factor.procedure.code} rev ${factor.procedure.revision}`
}

/** How many different cells are behind it, said first because it decides where to look. */
export const sharedBy = ({ factor, cells }: Pattern): string => {
  const affected = cells.filter((cell) => cell.flagged > 0).length
  if (factor.dimension === 'cell') return 'One cell'
  const shared = factor.dimension === 'software' ? 'one software version' : 'one procedure'
  return affected === 1 ? `One cell, ${shared}` : `${formatCount(affected)} cells, ${shared}`
}

function forSoftware(version: string, pattern: Pattern): Advice {
  const signals = pattern.findings
    .filter(isParameter)
    .map((finding) => PARAMETER_LABEL[finding].toLowerCase())
  const subject =
    signals.length > 0 ? `starting with ${signals.join(' and ')}` : 'starting with how data is sent'
  return {
    look: 'The software and its settings, before any single cell. A worn part would show on one cell, not on several.',
    steps: [
      `Compare the settings of ${version} with the version before it, ${subject}.`,
      'Weld one test piece on the same cell with each version.',
      `Do not install ${version} on more cells until this is clear.`,
    ],
    example: 'Went back to the version before on all cells. Test pieces welded and compared.',
  }
}

function forCell(name: string, { status, findings }: Pattern): Advice {
  if (status === 'not_verifiable') {
    return {
      look: 'The way the data takes from this cell, not the welds. The readings are missing, not outside.',
      steps: [
        `Check the network link and the local buffer of ${name}.`,
        'Send the missing readings again: the welds are then checked again by themselves.',
        'Where readings are lost for good, decide which welds to inspect.',
      ],
      example: 'Network cable replaced, local buffer checked. Readings arrive complete again.',
    }
  }
  return {
    look:
      findings.length > 1
        ? 'The cell itself. Several signals leave their limits here, and other cells do not show it.'
        : 'The cell itself. Other cells do not show it.',
    steps: [
      `Check contact tip, wire feed and ground connection of ${name}.`,
      'Weld one test piece and compare its signals with those of another cell.',
      'Inspect the most severe welds first. They show whether the others need it.',
    ],
    example: 'Contact tip replaced. Test piece welded, all signals inside the limits.',
  }
}

function forProcedure(name: string, { status }: Pattern): Advice {
  if (status === 'not_verifiable') {
    return {
      look: 'The limits stored for this procedure. They may be incomplete.',
      steps: [
        `Compare the stored limits of ${name} with the approved document.`,
        'Add what is missing as a new revision.',
      ],
      example: 'Missing limits added as a new revision.',
    }
  }
  return {
    look: 'The settings or the limits of this procedure. It stands out across cells.',
    steps: [
      `Ask the welding engineer to compare the limits of ${name} with the approved document.`,
      'Compare the settings of the cells that weld it.',
      'Inspect the most severe welds first.',
    ],
    example: 'Settings brought in line with the approved document on all cells.',
  }
}

export function adviceFor(pattern: Pattern): Advice {
  const { factor } = pattern
  if (factor.dimension === 'software') return forSoftware(factor.version, pattern)
  if (factor.dimension === 'cell') return forCell(factor.cell.name, pattern)
  return forProcedure(nameOf(pattern), pattern)
}

/** Exactly the welds a pattern counts (AC0.3). */
export function filtersOf({ status, factor, findings }: Pattern): QueueFilters {
  const filters: QueueFilters = { status: [status], finding: findings }
  if (factor.dimension === 'software') filters.software = factor.version
  if (factor.dimension === 'cell') filters.cellId = factor.cell.id
  if (factor.dimension === 'procedure') filters.wpsId = factor.procedure.id
  return filters
}

const DAY_MS = 86_400_000

/**
 * Such welds in a week if nothing changes, and what they would be at the rate of the others. The past rate
 * carried on, not a forecast. Null without a period, because then there is no rate per week.
 */
export function perWeek(
  { flagged, welds, otherFlagged, otherWelds }: Pattern,
  { from, to }: { from: string | null; to: string | null },
): { expected: number; ordinary: number } | null {
  if (!from || !to || otherWelds === 0) return null
  const weeks = (Date.parse(to) - Date.parse(from)) / (7 * DAY_MS)
  if (!(weeks > 0)) return null
  return {
    expected: Math.round(flagged / weeks),
    ordinary: Math.round((welds * otherFlagged) / otherWelds / weeks),
  }
}

/** What the server needs to close a pattern. */
export function factorValueOf({ factor }: Pattern): ClosePattern['factor'] {
  if (factor.dimension === 'software') return { dimension: 'software', value: factor.version }
  if (factor.dimension === 'cell') return { dimension: 'cell', value: factor.cell.id }
  return { dimension: 'procedure', value: factor.procedure.id }
}
