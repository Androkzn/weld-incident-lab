import {
  Parameter,
  type CheckScope,
  type CheckStatus,
  type Excursion,
  type ParameterCheck,
  type ProcessWindow,
  type RuleThresholds,
  type StateSpan,
  type UnverifiedSpan,
  type WeldState,
} from '@weld/contracts'

import { checkParameter, notInScope, type RecordProblem, type SignalMargin } from './checkParameter.ts'
import { minMaxBuckets } from './downsample.ts'
import { buildTickGrid } from './tickGrid.ts'

export * from './drift.ts'
export * from './patterns.ts'
export type { SignalMargin } from './checkParameter.ts'

/**
 * Domain rules of Weld Review. Pure functions, no I/O.
 * Definitions D1-D12 and acceptance criteria AC2.x and AC3.2 are in docs/spec.md.
 *
 * The signatures in this file are a frozen contract: db, api and web code depends on them.
 */

export type Rule = { version: string; thresholds: RuleThresholds }

export const DEFAULT_RULE: Rule = {
  version: '2026.1',
  thresholds: {
    arcStartExcludeMs: 500,
    arcEndExcludeMs: 300,
    minExcursionMs: 200,
    minCoveragePct: 95,
    maxOutsidePct: 5,
  },
}

/** One reading as received. A source that does not measure a parameter sends null for it. */
export type Sample = {
  tMs: number
  current: number | null
  voltage: number | null
  wireFeedSpeed: number | null
  travelSpeed: number | null
  /** Null when no state was reported. See EvaluateInput.hasStateTimeline for what that means. */
  state: WeldState | null
}

export type EvaluateInput = {
  durationMs: number
  sampleIntervalMs: number
  /** As received: may be unordered and may contain repeated timestamps. */
  samples: readonly Sample[]
  /** Windows of the weld's WPS revision. Empty when no procedure is linked. */
  windows: readonly ProcessWindow[]
  /** Parameters the source class measures. The others come back as not_in_scope. */
  measured: readonly Parameter[]
  /** False: the source never reports states and is evaluated as steady. True: a missing state is unknown (D4). */
  hasStateTimeline: boolean
  /**
   * The states as the source declared them for the whole record, beside the one in each sample. Where the
   * two contradict each other for long enough, neither is trusted (D7). Null or empty: nothing was declared.
   */
  stateSpans?: readonly StateSpan[] | null
  rule: Rule
}

export type Evaluation = {
  status: CheckStatus
  scope: CheckScope
  longestExcursionMs: number
  /** D8b: orders the out-of-window welds. The highest among the parameters, never a sum. */
  severity: number
  /** Largest share of valid ticks outside the window over the checked parameters, in percent. */
  maxOutsidePct: number
  /** One entry per checked parameter, in the order of the Parameter enum. */
  checks: ParameterCheck[]
  excursions: Excursion[]
  /** Where the record cannot rule an excursion out, sorted like the excursions. */
  unverifiedSpans: UnverifiedSpan[]
  /** D14: one entry per parameter in window. Decides nothing about the weld. */
  margins: SignalMargin[]
}

/** D10: the worst status among the parameters that were checked. */
function weldStatus(checks: readonly ParameterCheck[]): CheckStatus {
  const statuses = new Set(checks.map((check) => check.status))
  if (statuses.has('out_of_window')) return 'out_of_window'
  if (statuses.has('not_verifiable')) return 'not_verifiable'
  // With nothing in scope nothing was checked, which is not the same as nothing found.
  return statuses.has('in_window') ? 'in_window' : 'not_verifiable'
}

/** D9: reasons that hold for the whole record, whatever the parameter. */
function findRecordProblem({
  samples,
  durationMs,
  sampleIntervalMs,
  rule,
}: EvaluateInput): RecordProblem | null {
  // Between two samples further apart than an excursion, one could come and go unseen.
  if (sampleIntervalMs > rule.thresholds.minExcursionMs) return 'sampling_too_slow'
  // One interval of slack: the last sample may land just after the declared end.
  if (samples.some((sample) => sample.tMs > durationMs + sampleIntervalMs)) return 'samples_after_end'
  return null
}

/** Evaluates one weld record against its process windows (spec D6-D10). */
export function evaluateWeld(input: EvaluateInput): Evaluation {
  const measured = Parameter.options.filter((parameter) => input.measured.includes(parameter))
  const grid = buildTickGrid(input, measured)

  const recordProblem = findRecordProblem(input)

  const excursions: Excursion[] = []
  const unverifiedSpans: UnverifiedSpan[] = []
  const margins: SignalMargin[] = []
  let severity = 0
  const checks = Parameter.options.map((parameter) => {
    const ticks = grid.parameters.get(parameter)
    if (!ticks) {
      return notInScope(parameter)
    }
    const result = checkParameter(parameter, grid, ticks, input.rule.thresholds, recordProblem)
    excursions.push(...result.excursions)
    unverifiedSpans.push(...result.unverifiedSpans)
    severity = Math.max(severity, result.severity)
    if (result.margin) margins.push(result.margin)
    return result.check
  })
  // Collected in parameter order and sort is stable, so equal start times keep that order.
  excursions.sort((a, b) => a.startMs - b.startMs)
  unverifiedSpans.sort((a, b) => a.startMs - b.startMs)

  return {
    status: weldStatus(checks),
    scope: measured.length === Parameter.options.length ? 'full' : 'partial',
    longestExcursionMs: Math.max(0, ...checks.map((check) => check.longestExcursionMs)),
    severity,
    maxOutsidePct: Math.max(0, ...checks.map((check) => check.outsidePct ?? 0)),
    checks,
    excursions,
    unverifiedSpans,
    margins,
  }
}

export type MinMaxSeries = {
  t: number[]
  min: (number | null)[]
  max: (number | null)[]
}

/**
 * Reduces a series to at most `buckets` points, keeping the lowest and highest reading of each
 * bucket so a one-sample spike stays visible (spec AC3.2). Returns the input unchanged, with
 * min equal to max, when it already fits.
 */
export function downsampleMinMax(
  t: readonly number[],
  values: readonly (number | null)[],
  buckets: number,
): MinMaxSeries {
  return minMaxBuckets(t, values, buckets)
}

/**
 * The samples as text for a digest: one line per distinct reading, ordered by time, so the same
 * readings give the same text whatever order or how often they arrived. Values are rounded to the
 * 32-bit precision they are stored in. The caller hashes it; this package has no I/O.
 */
export function canonicalSamples(samples: readonly Sample[]): string {
  const single = (value: number | null) => (value === null ? '' : String(Math.fround(value)))
  const lines = samples.map((sample) => ({
    tMs: sample.tMs,
    text: [
      sample.tMs,
      single(sample.current),
      single(sample.voltage),
      single(sample.wireFeedSpeed),
      single(sample.travelSpeed),
      sample.state ?? '',
    ].join(','),
  }))
  lines.sort((a, b) => a.tMs - b.tMs || (a.text < b.text ? -1 : a.text > b.text ? 1 : 0))
  return lines
    .filter((line, index) => line.text !== lines[index - 1]?.text)
    .map((line) => `${line.text}\n`)
    .join('')
}
