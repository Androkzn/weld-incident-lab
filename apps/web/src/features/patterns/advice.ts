import type { ClosePattern, Finding, Pattern, Playbook, PlaybookEntry } from '@weld/contracts'
import { formatCount } from '../../ui/format.ts'
import { PARAMETER_LABEL } from '../../ui/vocabulary.ts'
import type { QueueFilters } from '../review-queue/contract.ts'

/*
 * What a person can do about a pattern. The text is the playbook of the shop (D15), chosen by what the welds
 * share and what was found: the figures say where, the playbook says what to try.
 */
export type Advice = {
  look: string
  steps: string[]
  /** What a person might write when it is fixed. An example to edit. */
  example: string
}

export type AdviceSubject = Pick<PlaybookEntry, 'dimension' | 'status'> & {
  findings: readonly Finding[]
  /** What `{name}` stands for: the cell, the version, the procedure with its revision, or the batch. */
  name: string
}

/** More than this and nobody reads them. */
const MAX_STEPS = 6

const isParameter = (finding: string): finding is keyof typeof PARAMETER_LABEL => finding in PARAMETER_LABEL

/** What `{signals}` stands for: what was found, in words. */
export function signalsIn(findings: readonly Finding[]): string {
  const signals = findings.filter(isParameter).map((finding) => PARAMETER_LABEL[finding].toLowerCase())
  if (signals.length === 0) return 'how readings are sent'
  if (signals.length === 1) return signals.join('')
  return `${signals.slice(0, -1).join(', ')} and ${signals.at(-1)}`
}

/** Puts the name and the signals into a text of the playbook. Anything else in braces stays as written. */
export function fillIn(text: string, { name, signals }: { name: string; signals: string }): string {
  return text.replace(/\{(name|signals)\}/g, (_match, key: string) => (key === 'name' ? name : signals))
}

/** The text for this kind of trouble (AC19.1). Null while the playbook is not known. */
export function adviceFor(subject: AdviceSubject, playbook: Playbook | undefined): Advice | null {
  const entries = (playbook?.entries ?? []).filter(
    ({ dimension, status }) => dimension === subject.dimension && status === subject.status,
  )
  const general = entries.find(({ finding }) => finding === null)
  if (!general) return null
  // D15: what belongs to a finding comes first, because it is the more precise check.
  const own = subject.findings.flatMap(
    (found) => entries.find(({ finding }) => finding === found)?.steps ?? [],
  )
  const steps = [...new Set([...own, ...general.steps])].slice(0, MAX_STEPS)
  const values = { name: subject.name, signals: signalsIn(subject.findings) }
  return {
    look: fillIn(general.look ?? '', values),
    steps: steps.map((step) => fillIn(step, values)),
    example: fillIn(general.example ?? '', values),
  }
}

type Factor = Pattern['factor']

// One answer for each dimension. None of these has a default, so a further dimension does not compile until it
// is named in every one of them.

/** The bare name, as it stands inside a sentence. */
function shortNameOf(factor: Factor): string {
  switch (factor.dimension) {
    case 'cell':
      return factor.cell.name
    case 'software':
      return factor.version
    case 'procedure':
      return `${factor.procedure.code} rev ${factor.procedure.revision}`
    case 'wire':
      return factor.batch
  }
}

/** What stands before the bare name in a title. The code of a procedure says by itself what it is. */
const TITLE_PREFIX: Record<Factor['dimension'], string> = {
  cell: 'Cell ',
  software: 'Software ',
  procedure: '',
  wire: 'Wire batch ',
}

/** What the cells of a pattern share. Null for a cell, which shares nothing with others. */
const SHARED: Record<Factor['dimension'], string | null> = {
  cell: null,
  software: 'one software version',
  procedure: 'one procedure',
  wire: 'one wire batch',
}

export const subjectOf = (pattern: Pattern): AdviceSubject => ({
  dimension: pattern.factor.dimension,
  status: pattern.status,
  findings: pattern.findings,
  name: shortNameOf(pattern.factor),
})

export const nameOf = ({ factor }: Pick<Pattern, 'factor'>): string =>
  `${TITLE_PREFIX[factor.dimension]}${shortNameOf(factor)}`

/** How many different cells are behind it, said first because it decides where to look. */
export const sharedBy = ({ factor, cells }: Pattern): string => {
  const affected = cells.filter((cell) => cell.flagged > 0).length
  const shared = SHARED[factor.dimension]
  if (shared === null) return 'One cell'
  return affected === 1 ? `One cell, ${shared}` : `${formatCount(affected)} cells, ${shared}`
}

function factorFilter(factor: Factor): QueueFilters {
  switch (factor.dimension) {
    case 'cell':
      return { cellId: factor.cell.id }
    case 'software':
      return { software: factor.version }
    case 'procedure':
      return { wpsId: factor.procedure.id }
    case 'wire':
      return { wire: factor.batch }
  }
}

/** Exactly the welds a pattern counts (AC0.3). */
export const filtersOf = ({ status, factor, findings }: Pattern): QueueFilters => ({
  status: [status],
  finding: findings,
  ...factorFilter(factor),
})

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
  switch (factor.dimension) {
    case 'cell':
      return { dimension: 'cell', value: factor.cell.id }
    case 'software':
      return { dimension: 'software', value: factor.version }
    case 'procedure':
      return { dimension: 'procedure', value: factor.procedure.id }
    case 'wire':
      return { dimension: 'wire', value: factor.batch }
  }
}
