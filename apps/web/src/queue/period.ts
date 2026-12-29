import type { OverviewPeriod } from '../features/overview/index.tsx'

export const PERIODS: readonly OverviewPeriod[] = ['7d', '30d', '90d', 'all']
export const DEFAULT_PERIOD: OverviewPeriod = '30d'

/** How a sentence names a period. */
export const PERIOD_IN_WORDS: Record<OverviewPeriod, string> = {
  '7d': 'the last 7 days',
  '30d': 'the last 30 days',
  '90d': 'the last 90 days',
  all: 'all time',
}

const DAYS: Record<Exclude<OverviewPeriod, 'all'>, number> = { '7d': 7, '30d': 30, '90d': 90 }

export const periodFromParam = (value: string | null): OverviewPeriod =>
  PERIODS.find((period) => period === value) ?? DEFAULT_PERIOD

/** The wall clock of a zone at an instant, expressed as if it were UTC. */
function wallClock(instant: number, timeZone: string): Date {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(instant)
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value)
  return new Date(
    Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second')),
  )
}

const offsetAt = (instant: number, timeZone: string): number =>
  wallClock(instant, timeZone).getTime() - Math.floor(instant / 1000) * 1000

/**
 * The dates of a period, which ends at the newest record and not at the viewer's clock (AC0.2). It
 * holds whole calendar days of the shop: "7d" is the newest record's day and the six before it.
 */
export function periodDates(
  period: OverviewPeriod,
  newest: string | null | undefined,
  timeZone: string,
): { from?: string; to?: string } {
  if (period === 'all' || !newest) return {}
  const day = wallClock(Date.parse(newest), timeZone)
  const midnight = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() - (DAYS[period] - 1))
  // Twice, because the offset at the first guess can differ from the one at midnight (clock changes).
  const guess = midnight - offsetAt(midnight, timeZone)
  const from = midnight - offsetAt(guess, timeZone)
  return { from: new Date(from).toISOString(), to: newest }
}
