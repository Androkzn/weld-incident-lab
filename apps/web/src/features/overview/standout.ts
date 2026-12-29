import type { Summary } from '@weld/contracts'
import type { QueueFilters } from '../review-queue/contract.ts'
import { percent, total, type Counts } from './rates.ts'

/*
 * The rule behind the sentence at the top of the overview. A cell or procedure is named when its
 * out-of-window rate is at least MIN_RATIO times the rate of all the others together and at least
 * MIN_GAP_POINTS higher, with enough welds on both sides that one or two welds cannot cause it.
 */
export const MIN_WELDS = 50
export const MIN_FLAGGED = 5
export const MIN_RATIO = 2
export const MIN_GAP_POINTS = 2

export const RULE_TEXT =
  `A cell or procedure is named when its out-of-window rate is at least twice that of the others ` +
  `together and ${MIN_GAP_POINTS} percentage points higher, with ${MIN_WELDS} welds or more on each ` +
  `side and at least ${MIN_FLAGGED} out of window.`

type Group = { name: string; counts: Counts; filters: QueueFilters | null }

export type Standout =
  | { kind: 'found'; dimension: 'cells' | 'procedures'; group: Group; rate: number; otherRate: number }
  | { kind: 'none' }
  | { kind: 'too_few' }

export const procedureName = (procedure: Summary['byProcedure'][number]['procedure']): string =>
  procedure ? `${procedure.code} rev ${procedure.revision}` : 'No procedure linked'

/** Each group beside everything else in its dimension; null when either side is too small to compare. */
function compare(group: Group, groups: Group[]) {
  const others = groups.filter((other) => other !== group)
  const otherWelds = others.reduce((sum, other) => sum + total(other.counts), 0)
  const welds = total(group.counts)
  if (welds < MIN_WELDS || otherWelds < MIN_WELDS) return null
  const otherOut = others.reduce((sum, other) => sum + other.counts.out_of_window, 0)
  return { group, rate: percent(group.counts.out_of_window, welds), otherRate: percent(otherOut, otherWelds) }
}

const standsOut = ({ group, rate, otherRate }: { group: Group; rate: number; otherRate: number }) =>
  group.counts.out_of_window >= MIN_FLAGGED &&
  rate >= otherRate * MIN_RATIO &&
  rate - otherRate >= MIN_GAP_POINTS

export function findStandout({ byCell, byProcedure }: Summary): Standout {
  const dimensions = [
    {
      dimension: 'cells' as const,
      groups: byCell.map(({ cell, counts }): Group => ({
        name: cell.name,
        counts,
        filters: { cellId: cell.id },
      })),
    },
    {
      dimension: 'procedures' as const,
      groups: byProcedure.map(({ procedure, counts }): Group => ({
        name: procedureName(procedure),
        counts,
        filters: procedure ? { wpsId: procedure.id } : null,
      })),
    },
  ]
  let comparable = false
  // Cells first: a cell is something a person can walk up to.
  for (const { dimension, groups } of dimensions) {
    const compared = groups.map((group) => compare(group, groups)).filter((entry) => entry !== null)
    comparable ||= compared.length > 0
    const [worst] = compared.filter(standsOut).sort((a, b) => b.rate - b.otherRate - (a.rate - a.otherRate))
    if (worst) return { kind: 'found', dimension, ...worst }
  }
  return { kind: comparable ? 'none' : 'too_few' }
}

const NUMBER_WORDS = ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']

/** "about four times the rate of the other cells". */
export function describeRatio(rate: number, otherRate: number, dimension: string): string {
  if (otherRate === 0) return `while the other ${dimension} had none`
  const times = Math.round(rate / otherRate)
  if (times <= 2) return `about twice the rate of the other ${dimension}`
  const word = NUMBER_WORDS[times - 2]
  return word
    ? `about ${word} times the rate of the other ${dimension}`
    : `more than ten times the rate of the other ${dimension}`
}
