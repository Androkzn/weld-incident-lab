import type { Summary } from '@weld/contracts'
import type { QueueFilters } from '../review-queue/contract.ts'
import { addDays, dayOf, endOfDay, startOfDay } from '../review-queue/dates.ts'
import { addCounts, NO_COUNTS, type Counts } from './rates.ts'

/** Beyond this many days a day is too narrow to point at, and the chart shows weeks. */
export const MAX_DAILY_POINTS = 92

export type Bucket = {
  /** First and last calendar day covered, in the shop's zone. */
  first: string
  last: string
  counts: Counts
  /** Exactly the welds of this bucket, never reaching outside the period (AC0.3). */
  range: QueueFilters
}

/** Every day of the period, including days without welds (AC0.1). */
function everyDay(summary: Summary, timeZone: string): { date: string; counts: Counts }[] {
  const recorded = new Map(summary.byDay.map((day) => [day.date, day.counts]))
  const dates = [...recorded.keys()].sort()
  const first = summary.from ? dayOf(summary.from, timeZone) : dates.at(0)
  const last = summary.to ? dayOf(summary.to, timeZone) : dates.at(-1)
  if (first === undefined || last === undefined) return []
  const days = []
  for (let date = first; date <= last; date = addDays(date, 1)) {
    days.push({ date, counts: recorded.get(date) ?? NO_COUNTS })
  }
  return days
}

const later = (a: string, b: string | null): string => (b !== null && Date.parse(b) > Date.parse(a) ? b : a)
const earlier = (a: string, b: string | null): string => (b !== null && Date.parse(b) < Date.parse(a) ? b : a)

export function toBuckets(summary: Summary, timeZone: string): { unit: 'day' | 'week'; buckets: Bucket[] } {
  const days = everyDay(summary, timeZone)
  const unit = days.length > MAX_DAILY_POINTS ? 'week' : 'day'
  const size = unit === 'week' ? 7 : 1
  // Weeks are counted back from the newest day, so only the oldest one can be short.
  const offset = (size - (days.length % size)) % size
  const buckets: Bucket[] = []
  for (let start = -offset; start < days.length; start += size) {
    const members = days.slice(Math.max(0, start), start + size)
    const first = members.at(0)?.date
    const last = members.at(-1)?.date
    if (first === undefined || last === undefined) continue
    buckets.push({
      first,
      last,
      counts: members.reduce((sum, day) => addCounts(sum, day.counts), NO_COUNTS),
      range: {
        from: later(startOfDay(first, timeZone), summary.from),
        to: earlier(endOfDay(last, timeZone), summary.to),
      },
    })
  }
  return { unit, buckets }
}
