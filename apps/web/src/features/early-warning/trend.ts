import type { EarlyWarning } from '@weld/contracts'
import { formatCount, formatPercent } from '../../ui/format.ts'
import { PARAMETER_LABEL } from '../../ui/vocabulary.ts'
import { addDays } from '../review-queue/dates.ts'

/** D14: the line runs through the last 14 calendar days, the day of the newest weld included. */
const RULE_DAYS = 14
/** Days from the start of that line to its end. */
export const LINE_DAYS = RULE_DAYS - 1

/** The rule looks no further ahead than this, so an end here means "this or later". */
const FURTHEST_DAY = 60

const DAY_MS = 86_400_000

/** Whole days from one calendar day to another; negative when the second is earlier. */
export const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS)

export const firstRuleDay = (newestDay: string): string => addDays(newestDay, -LINE_DAYS)

/** Whole points: a trend is not known to a tenth. Below one it still has to differ from nothing. */
export const formatMargin = (pct: number): string =>
  formatPercent(pct >= 1 ? Math.round(pct) : Math.max(0, pct))

export const countOf = (count: number, one: string): string =>
  `${formatCount(count)} ${one}${count === 1 ? '' : 's'}`

export const signalOf = ({ parameter }: Pick<EarlyWarning, 'parameter'>): string =>
  PARAMETER_LABEL[parameter].toLowerCase()

/** Completes "At this pace it is used up ...". */
export function whenUsedUp({ from, to }: EarlyWarning['daysLeft']): string {
  if (to === 0) return 'now'
  if (from === to) return `in ${countOf(to, 'day')}`
  if (to >= FURTHEST_DAY) return `in ${countOf(from, 'day')} or more`
  if (from === 0) return `within ${countOf(to, 'day')}`
  return `in ${from} to ${countOf(to, 'day')}`
}

const SHORT_DATE = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })

/** "2026-12-28" -> "Dec 28": a phone has no room for more along an axis. */
export const shortDate = (day: string): string => SHORT_DATE.format(new Date(`${day}T00:00:00.000Z`))

/** "Jan 6 to 10", or "Dec 30 to Jan 3". */
function shortRange(first: string, last: string): string {
  if (first === last) return shortDate(first)
  const isSameMonth = first.slice(0, 7) === last.slice(0, 7)
  return `${shortDate(first)} to ${isSameMonth ? Number(last.slice(8)) : shortDate(last)}`
}

/** The dates the margin is used up between, as an axis label. */
export function reachedOn({ from, to }: EarlyWarning['daysLeft'], newestDay: string): string {
  const first = addDays(newestDay, from)
  if (to >= FURTHEST_DAY && from < to) return `${shortDate(first)} or later`
  return shortRange(first, addDays(newestDay, to))
}

/** What the chart shows, for someone who cannot see it. */
export function describeChart(warning: EarlyWarning, newestDay: string): string {
  const { cell, limit, marginBeforePct, marginPct, daysLeft } = warning
  const first = addDays(newestDay, daysLeft.from)
  const last = addDays(newestDay, daysLeft.to)
  const between = daysLeft.to >= FURTHEST_DAY ? `on ${first} or later` : `between ${first} and ${last}`
  const reached = first === last ? `on ${first}` : between
  return (
    `Margin of ${signalOf(warning)} to the ${limit} limit in cell ${cell.name}, by day. ` +
    `The line through the last ${RULE_DAYS} days falls from ${formatMargin(marginBeforePct)} to ` +
    `${formatMargin(marginPct)} of the window on ${newestDay}, the day of the newest weld. ` +
    `Carried on, it reaches the limit ${reached}.`
  )
}
