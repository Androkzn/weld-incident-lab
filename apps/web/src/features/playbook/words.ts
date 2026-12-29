import type { EditPlaybook, Finding, PlaybookEntry } from '@weld/contracts'
import { PARAMETER_LABEL, REASON_LABEL } from '../../ui/vocabulary.ts'
import { fillIn, signalsIn } from '../patterns/advice.ts'

export type Dimension = PlaybookEntry['dimension']

export const DIMENSION_LABEL: Record<Dimension, string> = {
  cell: 'One cell',
  software: 'Software version',
  procedure: 'Procedure',
  wire: 'Wire batch',
}

export const FINDING_LABEL: Record<Finding, string> = { ...PARAMETER_LABEL, ...REASON_LABEL }

/** How a text reads when no particular one is meant. */
const ANY: Record<Dimension, string> = {
  cell: 'this cell',
  software: 'this version',
  procedure: 'this procedure',
  wire: 'this batch',
}

/** A name to try a text with. */
export const SAMPLE_NAME: Record<Dimension, string> = {
  cell: 'C-01',
  software: '4.3.0',
  procedure: 'WPS-101 rev 3',
  wire: 'WB-7741',
}

const capitalised = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

export const inGeneral = (text: string, dimension: Dimension): string =>
  capitalised(fillIn(text, { name: ANY[dimension], signals: 'the signals that were found' }))

/** The text as a card would show it. */
export function asSample(text: string, { dimension, status, finding }: PlaybookEntry): string {
  const found: Finding[] = finding ? [finding] : status === 'out_of_window' ? ['current', 'voltage'] : []
  return fillIn(text, { name: SAMPLE_NAME[dimension], signals: signalsIn(found) })
}

export const titleOf = ({ dimension, finding }: PlaybookEntry, statusLabel: string): string =>
  [DIMENSION_LABEL[dimension], statusLabel.toLowerCase(), finding && FINDING_LABEL[finding].toLowerCase()]
    .filter(Boolean)
    .join(', ')

/** The limits of the contract, said while a person writes. */
export const LIMITS = { look: 300, step: 200, steps: 6, example: 300 }

/** What is written in the form. The two general texts are null in an entry for one finding. */
export type Draft = { look: string | null; steps: string; example: string | null }

export const draftOf = ({ look, steps, example }: PlaybookEntry): Draft => ({
  look,
  steps: steps.join('\n'),
  example,
})

/** One step per line. Empty lines are for the eye only. */
export const stepsOf = (text: string): string[] =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')

export const editOf = ({ dimension, status, finding }: PlaybookEntry, draft: Draft): EditPlaybook => ({
  dimension,
  status,
  finding,
  look: draft.look?.trim() ?? null,
  steps: stepsOf(draft.steps),
  example: draft.example?.trim() ?? null,
})

/** What keeps an edit from being saved, or null. */
export function problemOf({ look, steps, example }: EditPlaybook): string | null {
  if (look === '') return 'Say where to look first.'
  if (steps.length === 0) return 'Write at least one step.'
  if (steps.length > LIMITS.steps) return `Use ${LIMITS.steps} steps at most. There are ${steps.length}.`
  const long = steps.findIndex((step) => step.length > LIMITS.step)
  if (long >= 0) return `Step ${long + 1} is longer than ${LIMITS.step} characters.`
  if (example === '') return 'Write an example note.'
  return null
}
