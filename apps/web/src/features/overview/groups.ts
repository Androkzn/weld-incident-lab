import type { Summary } from '@weld/contracts'
import type { IconName } from '../../ui/Icon.tsx'
import { SOURCE_CLASS_LABEL } from '../../ui/vocabulary.ts'
import type { QueueFilters } from '../review-queue/contract.ts'
import { percent, total, type Counts } from './rates.ts'

/** Below this one weld can swing a rate. */
export const MIN_WELDS = 50

const procedureName = (procedure: Summary['byProcedure'][number]['procedure']): string =>
  procedure ? `${procedure.code} rev ${procedure.revision}` : 'No procedure linked'

export type RankedGroup = {
  key: string
  name: string
  icon: IconName
  note: string
  counts: Counts
  filters: QueueFilters
}

export const MEASURES = ['out_of_window', 'not_verifiable'] as const
export type Measure = (typeof MEASURES)[number]

export const rateOf = (counts: Counts, measure: Measure): number => percent(counts[measure], total(counts))

export const isSmall = (group: RankedGroup): boolean => total(group.counts) < MIN_WELDS

/**
 * A bar invites a comparison. A small group has none, because one weld can swing its rate; nor have
 * welds without a procedure, because none of them can be checked, whatever the shop does.
 */
export const hasBar = (group: RankedGroup): boolean =>
  !isSmall(group) && group.filters.procedureLinked !== false

/** The rate at the end of a bar. One for every list and measure, so that any two bars compare by length. */
export const barScale = (groups: RankedGroup[]): number =>
  Math.max(1, ...groups.filter(hasBar).flatMap(({ counts }) => MEASURES.map((m) => rateOf(counts, m)))) * 1.05

export const cellGroups = (byCell: Summary['byCell']): RankedGroup[] =>
  byCell.map(({ cell, counts }) => ({
    key: String(cell.id),
    name: cell.name,
    icon: cell.sourceClass,
    note: SOURCE_CLASS_LABEL[cell.sourceClass],
    counts,
    filters: { cellId: cell.id },
  }))

export const procedureGroups = (byProcedure: Summary['byProcedure']): RankedGroup[] =>
  byProcedure.map(({ procedure, counts }) => ({
    key: String(procedure?.id ?? 'none'),
    name: procedureName(procedure),
    icon: 'procedure',
    note: procedure?.process ?? 'Cannot be checked without a procedure',
    counts,
    filters: procedure ? { wpsId: procedure.id } : { procedureLinked: false },
  }))
