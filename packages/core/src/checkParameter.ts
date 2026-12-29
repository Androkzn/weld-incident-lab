import type {
  Excursion,
  NotVerifiableReason,
  Parameter,
  ParameterCheck,
  RuleThresholds,
  UnverifiedSpan,
} from '@weld/contracts'

import {
  CONFLICT,
  NO_WINDOW,
  READING,
  type Deviation,
  type ParameterTicks,
  type TickGrid,
} from './tickGrid.ts'

export type ParameterResult = {
  check: ParameterCheck
  excursions: Excursion[]
  unverifiedSpans: UnverifiedSpan[]
  /** D8b. Zero unless the parameter is out of window. */
  severity: number
  /** D14. Null unless the parameter is in window. */
  margin: SignalMargin | null
}

/** D14: how far the signal stayed from each limit, in percent of the window width. */
export type SignalMargin = { parameter: Parameter; abovePct: number; belowPct: number }

/** Findings about the record as a whole that keep every parameter from being verified. */
export type RecordProblem = Extract<NotVerifiableReason, 'sampling_too_slow' | 'samples_after_end'>

export function notInScope(parameter: Parameter): ParameterCheck {
  return {
    parameter,
    status: 'not_in_scope',
    reason: null,
    coveragePct: null,
    outsidePct: null,
    ticksExpected: 0,
    ticksValid: 0,
    conflictCount: 0,
    longestGapMs: 0,
    excursionCount: 0,
    longestExcursionMs: 0,
    worstDeviationPct: null,
  }
}

type Run = { start: number; end: number }

/** Maximal runs of consecutive tick indexes for which `belongs` holds. */
function runsWhere(count: number, belongs: (index: number) => boolean): Run[] {
  const runs: Run[] = []
  let open: Run | null = null
  for (let index = 0; index < count; index += 1) {
    if (!belongs(index)) {
      open = null
    } else if (open) {
      open.end = index
    } else {
      open = { start: index, end: index }
      runs.push(open)
    }
  }
  return runs
}

const lengthOf = (run: Run): number => run.end - run.start + 1

/** D8b: how far a reading of a window without width is outside has no percentage. It counts as one width. */
const DEPTH_WITHOUT_WIDTH_PCT = 100

/** D8b: time outside the window, multiplied by the furthest reading in window widths. */
function severityOf(ticksOutside: number, intervalMs: number, ticks: ParameterTicks): number {
  let deepestPct = 0
  for (const { pct } of ticks.deviations.values()) {
    deepestPct = Math.max(deepestPct, pct ?? DEPTH_WITHOUT_WIDTH_PCT)
  }
  return Math.round((ticksOutside * intervalMs * deepestPct) / 100)
}

/** D8: a run is reported by its worst reading; on a tie the earliest one stands. */
function describeRun(run: Run, deviations: ReadonlyMap<number, Deviation>) {
  let worst: Deviation | undefined
  let worstPct: number | null = null
  for (let index = run.start; index <= run.end; index += 1) {
    const deviation = deviations.get(index)
    if (!deviation) continue
    if (!worst || deviation.distance > worst.distance) worst = deviation
    if (deviation.pct !== null) worstPct = Math.max(worstPct ?? 0, deviation.pct)
  }
  return { worst, worstPct }
}

/**
 * D14: how much further the whole signal could have moved before it had been outside for minExcursionMs. So
 * it is measured at the level the signal kept for that long, not at its furthest single reading. A break in
 * the readings ends a stretch. Null when no stretch is long enough.
 */
function marginOf(
  parameter: Parameter,
  { count, intervalMs }: TickGrid,
  { highest, lowest }: ParameterTicks,
  isValid: (index: number) => boolean,
  minExcursionMs: number,
): SignalMargin | null {
  const needed = Math.ceil(minExcursionMs / intervalMs) + 1
  let heldHigh = Number.NEGATIVE_INFINITY
  let heldLow = Number.POSITIVE_INFINITY
  for (let start = 0; start + needed <= count; start += 1) {
    let leastHigh = Number.POSITIVE_INFINITY
    let mostLow = Number.NEGATIVE_INFINITY
    let isWhole = true
    for (let index = start; index < start + needed; index += 1) {
      const high = highest[index] ?? Number.NaN
      const low = lowest[index] ?? Number.NaN
      if (!isValid(index) || Number.isNaN(high)) {
        isWhole = false
        break
      }
      leastHigh = Math.min(leastHigh, high)
      mostLow = Math.max(mostLow, low)
    }
    if (!isWhole) continue
    heldHigh = Math.max(heldHigh, leastHigh)
    heldLow = Math.min(heldLow, mostLow)
  }
  if (!Number.isFinite(heldHigh)) return null
  return { parameter, abovePct: (1 - heldHigh) * 100, belowPct: heldLow * 100 }
}

export function checkParameter(
  parameter: Parameter,
  grid: TickGrid,
  ticks: ParameterTicks,
  thresholds: RuleThresholds,
  recordProblem: RecordProblem | null,
): ParameterResult {
  const { intervalMs, firstTick, count } = grid
  const flagsAt = (index: number) => ticks.flags[index] ?? 0
  const isConflict = (index: number) => (flagsAt(index) & CONFLICT) !== 0
  const isValid = (index: number) => (flagsAt(index) & (READING | CONFLICT)) === READING
  const isOutside = (index: number) => isValid(index) && ticks.deviations.has(index)
  const timeOf = (index: number) => (firstTick + index) * intervalMs
  // D8/D9: the duration of a run is the time observed between its first and last tick.
  const isLong = (tickCount: number) => (tickCount - 1) * intervalMs >= thresholds.minExcursionMs

  let ticksValid = 0
  let ticksOutside = 0
  let conflictCount = 0
  for (let index = 0; index < count; index += 1) {
    if (isValid(index)) ticksValid += 1
    if (isOutside(index)) ticksOutside += 1
    if (isConflict(index)) conflictCount += 1
  }

  const excursions: Excursion[] = []
  let longestExcursionMs = 0
  let worstDeviationPct: number | null = null
  for (const run of runsWhere(count, isOutside)) {
    const { worst, worstPct } = describeRun(run, ticks.deviations)
    if (!worst || !isLong(lengthOf(run))) continue
    const startMs = timeOf(run.start)
    const endMs = timeOf(run.end)
    excursions.push({
      parameter,
      state: worst.window.state,
      startMs,
      endMs,
      direction: worst.direction,
      extreme: worst.value,
      limit: worst.limit,
    })
    longestExcursionMs = Math.max(longestExcursionMs, endMs - startMs)
    if (worstPct !== null) worstDeviationPct = Math.max(worstDeviationPct ?? 0, worstPct)
  }

  // D8: many short deviations add up. Without this a signal that keeps crossing the limit and
  // coming back would read as in window however much of the weld it spent outside.
  const outsidePct = ticksValid === 0 ? null : (ticksOutside * 100) / ticksValid
  const outsideTooOften = ticksOutside * 100 > thresholds.maxOutsidePct * ticksValid && isLong(ticksOutside)

  // AC2.10: unknown and outside ticks together show where an excursion could be hiding.
  const hidingRuns = runsWhere(count, (index) => !isValid(index) || isOutside(index)).filter(
    (run) => isLong(lengthOf(run)) && runsWhere(lengthOf(run), (i) => !isValid(run.start + i)).length > 0,
  )
  const windowlessRuns = runsWhere(count, (index) => (flagsAt(index) & NO_WINDOW) !== 0)
  const toSpan =
    (reason: UnverifiedSpan['reason']) =>
    (run: Run): UnverifiedSpan => ({ parameter, startMs: timeOf(run.start), endMs: timeOf(run.end), reason })

  // Compared by multiplication so that a coverage exactly at the threshold is not lost to rounding.
  const coverageTooLow = count === 0 || ticksValid * 100 < thresholds.minCoveragePct * count

  // D9: the order of these tests is the priority of the reasons.
  const reasonNotVerifiable = (): NotVerifiableReason | null => {
    if (recordProblem) return recordProblem
    if (windowlessRuns.length > 0) return 'no_window_defined'
    if (conflictCount > 0) return 'conflicting_samples'
    if (hidingRuns.length > 0) return 'telemetry_gap'
    if (coverageTooLow) return 'insufficient_coverage'
    return null
  }
  // AC2.7: what was observed outside stands, whatever else is missing from the record.
  const isOut = excursions.length > 0 || outsideTooOften
  const reason = isOut ? null : reasonNotVerifiable()
  const statusOtherwise = reason === null ? 'in_window' : 'not_verifiable'
  const longestUnknownRun = Math.max(0, ...runsWhere(count, (index) => !isValid(index)).map(lengthOf))

  return {
    check: {
      parameter,
      status: isOut ? 'out_of_window' : statusOtherwise,
      reason,
      // With no expected ticks nothing was covered; null is reserved for not_in_scope.
      coveragePct: count === 0 ? 0 : (ticksValid * 100) / count,
      outsidePct,
      ticksExpected: count,
      ticksValid,
      conflictCount,
      longestGapMs: longestUnknownRun * intervalMs,
      excursionCount: excursions.length,
      longestExcursionMs,
      worstDeviationPct,
    },
    excursions,
    margin:
      !isOut && reason === null ? marginOf(parameter, grid, ticks, isValid, thresholds.minExcursionMs) : null,
    severity: isOut ? severityOf(ticksOutside, intervalMs, ticks) : 0,
    // Every place is reported, so one reason never hides another.
    unverifiedSpans: [
      ...windowlessRuns.map(toSpan('no_window_defined')),
      ...runsWhere(count, isConflict).map(toSpan('conflicting_samples')),
      ...hidingRuns.map(toSpan('telemetry_gap')),
    ],
  }
}
