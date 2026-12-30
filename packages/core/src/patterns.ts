import { NotVerifiableReason, Parameter, type Finding, type FlaggedStatus } from '@weld/contracts'

/**
 * What flagged welds have in common (spec D13). Counting, not learning: the same welds always give the
 * same patterns, and every figure can be checked by hand. A pattern is a lead, never a proven cause.
 */

/** Welds that agree on everything a pattern can be about. */
export type PatternGroup = {
  cellId: number
  /** Null when no procedure is linked. That cannot be checked at all, so it is never named as a pattern. */
  wpsId: number | null
  softwareVersion: string
  /** Null for a weld in window. */
  status: FlaggedStatus | null
  /** What was found: parameters when out of window, reasons when not verifiable. */
  findings: readonly Finding[]
  /** The results for which a fixed cause already accounts for these welds (AC17.1). Left out: none. */
  closedFor?: readonly FlaggedStatus[]
  welds: number
}

export type PatternFactor =
  | { dimension: 'software'; value: string }
  | { dimension: 'cell'; value: number }
  | { dimension: 'procedure'; value: number }

export type FoundPattern = {
  status: FlaggedStatus
  factor: PatternFactor
  /** The findings this factor stands out on, in the order of their enum. */
  findings: Finding[]
  /** Welds of the factor with at least one of the findings, and all its welds. */
  flagged: number
  welds: number
  /** The same for every other weld. */
  otherFlagged: number
  otherWelds: number
  /** The cells behind it, the most flagged welds first. */
  cells: { cellId: number; flagged: number; welds: number }[]
}

export type PatternReport = {
  /** Flagged welds in the period that no fixed cause accounts for. */
  flagged: number
  /** Of these, the ones that belong to at least one pattern. */
  covered: number
  patterns: FoundPattern[]
}

/** D13: how far a group has to stand out before it is worth a person's attention. */
export const PATTERN_RULE = {
  minWelds: 50,
  minFlagged: 10,
  minRatio: 2,
  /** Standard errors between the two rates. Some 200 comparisons are made, so 2 would name chance. */
  minZ: 4,
} as const

const FINDINGS: Record<FlaggedStatus, readonly Finding[]> = {
  out_of_window: Parameter.options,
  not_verifiable: NotVerifiableReason.options,
}
/** Cell first: when a version runs on one cell only, the two cannot be told apart, and a cell can be visited. */
const DIMENSIONS = ['cell', 'software', 'procedure'] as const

const factorOf = (group: PatternGroup, dimension: PatternFactor['dimension']): PatternFactor | null => {
  if (dimension === 'software') return { dimension, value: group.softwareVersion }
  if (dimension === 'cell') return { dimension, value: group.cellId }
  return group.wpsId === null ? null : { dimension, value: group.wpsId }
}

const keyOf = (factor: PatternFactor): string => `${factor.dimension}:${factor.value}`

/** Whether these welds share the factor. */
export const belongsTo = (group: PatternGroup, factor: PatternFactor): boolean => {
  const own = factorOf(group, factor.dimension)
  return own !== null && keyOf(own) === keyOf(factor)
}

const weldsIn = (groups: readonly PatternGroup[]): number => groups.reduce((sum, { welds }) => sum + welds, 0)

const hasAny = (group: PatternGroup, status: FlaggedStatus, findings: readonly Finding[]): boolean =>
  group.status === status && findings.some((finding) => group.findings.includes(finding))

type Comparison = { flagged: number; welds: number; otherFlagged: number; otherWelds: number }

function compare(
  groups: readonly PatternGroup[],
  factor: PatternFactor,
  status: FlaggedStatus,
  findings: readonly Finding[],
): Comparison {
  const own = groups.filter((group) => belongsTo(group, factor))
  const others = groups.filter((group) => !belongsTo(group, factor))
  const flaggedIn = (part: PatternGroup[]) => weldsIn(part.filter((group) => hasAny(group, status, findings)))
  return {
    flagged: flaggedIn(own),
    welds: weldsIn(own),
    otherFlagged: flaggedIn(others),
    otherWelds: weldsIn(others),
  }
}

/** Flagged welds beyond what the rate of the others would give. */
const excessOf = ({ flagged, welds, otherFlagged, otherWelds }: Comparison): number =>
  flagged - (welds * otherFlagged) / otherWelds

/** By how many standard errors the rate is above that of the others; null when the group does not stand out. */
function prominence({ flagged, welds, otherFlagged, otherWelds }: Comparison): number | null {
  const { minWelds, minFlagged, minRatio, minZ } = PATTERN_RULE
  if (welds < minWelds || otherWelds < minWelds || flagged < minFlagged) return null
  const rate = flagged / welds
  const otherRate = otherFlagged / otherWelds
  if (rate < otherRate * minRatio) return null
  const pooled = (flagged + otherFlagged) / (welds + otherWelds)
  const error = Math.sqrt(pooled * (1 - pooled) * (1 / welds + 1 / otherWelds))
  // Every weld has the finding: there is no difference left to measure.
  if (error === 0) return null
  const z = (rate - otherRate) / error
  return z >= minZ ? z : null
}

function candidatesIn(groups: readonly PatternGroup[]): PatternFactor[] {
  const candidates = new Map<string, PatternFactor>()
  for (const dimension of DIMENSIONS) {
    for (const group of groups) {
      const factor = factorOf(group, dimension)
      if (factor) candidates.set(keyOf(factor), factor)
    }
  }
  return [...candidates.values()]
}

/** Without a procedure there is no window, whatever the shop does (AC2.6). */
const comparable = (groups: readonly PatternGroup[], finding: Finding) =>
  finding === 'no_window_defined' ? groups.filter((group) => group.wpsId !== null) : groups

/** The factor that stands out most on a single finding. */
function mostProminent(groups: readonly PatternGroup[], status: FlaggedStatus) {
  let best: { factor: PatternFactor; finding: Finding; z: number } | null = null
  for (const factor of candidatesIn(groups)) {
    for (const finding of FINDINGS[status]) {
      const z = prominence(compare(comparable(groups, finding), factor, status, [finding]))
      if (z !== null && (!best || z > best.z)) best = { factor, finding, z }
    }
  }
  return best
}

/**
 * Two signals often move together. A further finding belongs to the pattern only if the factor also stands
 * out on it among the welds that do not have the findings named so far.
 */
function allFindings(
  groups: readonly PatternGroup[],
  status: FlaggedStatus,
  factor: PatternFactor,
  first: Finding,
): Finding[] {
  const named = [first]
  for (;;) {
    let next: { finding: Finding; z: number } | null = null
    for (const finding of FINDINGS[status].filter((candidate) => !named.includes(candidate))) {
      const rest = comparable(groups, finding).filter((group) => !hasAny(group, status, named))
      const z = prominence(compare(rest, factor, status, [finding]))
      if (z !== null && (!next || z > next.z)) next = { finding, z }
    }
    if (!next) break
    named.push(next.finding)
  }
  return FINDINGS[status].filter((finding) => named.includes(finding))
}

function describe(
  groups: readonly PatternGroup[],
  status: FlaggedStatus,
  factor: PatternFactor,
  findings: Finding[],
): FoundPattern {
  const own = groups.filter((group) => belongsTo(group, factor))
  const cells = [...new Set(own.map((group) => group.cellId))]
    .map((cellId) => {
      const ofCell = own.filter((group) => group.cellId === cellId)
      return {
        cellId,
        flagged: weldsIn(ofCell.filter((group) => hasAny(group, status, findings))),
        welds: weldsIn(ofCell),
      }
    })
    .sort((a, b) => b.flagged - a.flagged || a.cellId - b.cellId)
  return { status, factor, findings, ...compare(groups, factor, status, findings), cells }
}

/**
 * The patterns of a period, the one with the most welds beyond the ordinary first. After each, its welds are
 * set aside and the rest is compared again: a version that also runs on a troubled cell must not be named
 * for what the cell does.
 */
export function findPatterns(groups: readonly PatternGroup[]): PatternReport {
  const patterns: FoundPattern[] = []
  for (const status of ['out_of_window', 'not_verifiable'] as const) {
    const open = groups.filter((group) => !group.closedFor?.includes(status))
    let rest = open
    for (let next = mostProminent(rest, status); next; next = mostProminent(rest, status)) {
      const { factor, finding } = next
      const pattern = describe(open, status, factor, allFindings(rest, status, factor, finding))
      // Shown beside all other welds, so it has to stand out among them too.
      if (prominence(pattern) !== null) patterns.push(pattern)
      rest = rest.filter((group) => !belongsTo(group, factor))
    }
  }
  patterns.sort((a, b) => excessOf(b) - excessOf(a))
  const waiting = groups.filter(({ status, closedFor }) => status !== null && !closedFor?.includes(status))
  const covered = waiting.filter((group) =>
    patterns.some(
      ({ status, factor, findings }) => belongsTo(group, factor) && hasAny(group, status, findings),
    ),
  )
  return {
    flagged: weldsIn(waiting),
    covered: weldsIn(covered),
    patterns,
  }
}
