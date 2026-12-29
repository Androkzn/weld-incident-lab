import type { Summary } from '@weld/contracts'
import { formatCount, formatPercent } from '../../ui/format.ts'

export type Counts = Summary['totals']

export const total = (counts: Counts): number =>
  counts.out_of_window + counts.not_verifiable + counts.in_window

/** A percentage of welds; zero welds have no rate to speak of and read as zero. */
export const percent = (part: number, whole: number): number => (whole === 0 ? 0 : (part / whole) * 100)

/** "3.4 % (102 of 3,010)": a rate never appears without the counts behind it (AC0.1). */
export const describeRate = (part: number, whole: number): string =>
  `${formatPercent(percent(part, whole))} (${formatCount(part)} of ${formatCount(whole)})`

export const addCounts = (a: Counts, b: Counts): Counts => ({
  out_of_window: a.out_of_window + b.out_of_window,
  not_verifiable: a.not_verifiable + b.not_verifiable,
  in_window: a.in_window + b.in_window,
})

export const NO_COUNTS: Counts = { out_of_window: 0, not_verifiable: 0, in_window: 0 }
