/**
 * Early warning (spec D14): a margin that shrinks from day to day is worth a look before the first weld
 * leaves its limits. A straight line through daily figures, so everyone can check it with a ruler.
 */

/** One day of one signal at one limit. */
export type MarginDay = {
  /** Calendar days before the newest one, as a negative number: 0 is the newest day. */
  day: number
  /** What nine in ten welds of the day had at least, in percent of the window width. */
  marginPct: number
  welds: number
}

export type Drift = {
  /** On the line through the last 14 days, at its start and at its end. */
  marginBeforePct: number
  marginPct: number
  /** Whole days from the newest day, at the pace of the last 7 and of the last 14 days. */
  daysLeft: { from: number; to: number }
}

export const DRIFT_RULE = {
  days: 14,
  /** A shorter look back as well: a drift that began last week is slower on the long line than it really is. */
  recentDays: 7,
  minDays: 10,
  minRecentDays: 5,
  /** Fewer welds say little about what nine in ten of a day have. */
  minWeldsPerDay: 10,
  /** Points of the window width lost over the 14 days. */
  minLostPct: 8,
  /** Standard errors between the slope and level. Days differ among themselves, so 2 would name chance. */
  minZ: 5,
  /** Further away than this a straight line says nothing. */
  maxDaysLeft: 30,
} as const

type Line = { slope: number; atEnd: number; slopeError: number }

function lineThrough(days: readonly MarginDay[]): Line {
  const mean = (read: (day: MarginDay) => number) =>
    days.reduce((sum, day) => sum + read(day), 0) / days.length
  const meanDay = mean(({ day }) => day)
  const meanMargin = mean(({ marginPct }) => marginPct)
  const spread = days.reduce((sum, { day }) => sum + (day - meanDay) ** 2, 0)
  const slope =
    days.reduce((sum, { day, marginPct }) => sum + (day - meanDay) * (marginPct - meanMargin), 0) / spread
  const atEnd = meanMargin - slope * meanDay
  const residue = days.reduce((sum, { day, marginPct }) => sum + (marginPct - atEnd - slope * day) ** 2, 0)
  return { slope, atEnd, slopeError: Math.sqrt(residue / (days.length - 2) / spread) }
}

const isEnough = ({ welds }: MarginDay): boolean => welds >= DRIFT_RULE.minWeldsPerDay

/** The days the rule can judge, or null when there are too few of them. */
export function daysToJudge(days: readonly MarginDay[]): MarginDay[] | null {
  const recent = days.filter((day) => isEnough(day) && day.day <= 0 && day.day > -DRIFT_RULE.days)
  return recent.length >= DRIFT_RULE.minDays ? recent : null
}

/** Null when the margin does not shrink steadily, or not fast enough to matter. */
export function findDrift(days: readonly MarginDay[]): Drift | null {
  const judged = daysToJudge(days)
  if (!judged) return null
  const recent = judged.filter(({ day }) => day > -DRIFT_RULE.recentDays)
  if (recent.length < DRIFT_RULE.minRecentDays) return null

  const line = lineThrough(judged)
  const pace = -line.slope
  // Has it stopped? Then the last days are level, and nothing is running out.
  const recentPace = -lineThrough(recent).slope
  if (pace <= 0 || recentPace <= 0) return null
  if (pace < DRIFT_RULE.minZ * line.slopeError) return null
  const lostPct = pace * (DRIFT_RULE.days - 1)
  if (lostPct < DRIFT_RULE.minLostPct) return null

  const marginPct = Math.max(0, line.atEnd)
  const estimates = [marginPct / pace, marginPct / recentPace]
  const from = Math.floor(Math.min(...estimates))
  if (from > DRIFT_RULE.maxDaysLeft) return null
  // A nearly level last week would push the later end to months: beyond the horizon only "later" is known.
  const to = Math.min(Math.ceil(Math.max(...estimates)), 2 * DRIFT_RULE.maxDaysLeft)
  return { marginBeforePct: line.atEnd + lostPct, marginPct, daysLeft: { from, to: Math.max(from, to) } }
}
