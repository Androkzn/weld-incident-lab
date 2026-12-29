import type { Parameter, ProcessWindow, SignalSeries, StateSpan, WeldState } from '@weld/contracts'

/** Geometry of one signal chart, kept free of React so it can be read and tested on its own. */

export type Bucket = { startMs: number; endMs: number; min: number; max: number }

/** Runs of consecutive filled buckets. A null or skipped bucket ends a run, so no line crosses it. */
export function bucketRuns(series: SignalSeries, widthMs: number): Bucket[][] {
  const runs: Bucket[][] = []
  let current: Bucket[] = []
  series.t.forEach((startMs, index) => {
    const min = series.min[index]
    const max = series.max[index]
    const previous = current.at(-1)
    const skipped = previous !== undefined && startMs - previous.startMs > widthMs * 1.5
    if (skipped || min == null || max == null) {
      if (current.length > 0) runs.push(current)
      current = []
    }
    if (min != null && max != null) current.push({ startMs, endMs: startMs + widthMs, min, max })
  })
  if (current.length > 0) runs.push(current)
  return runs
}

export type Interval = { startMs: number; endMs: number }

/**
 * The stretches with no samples inside what the series covers. Nothing is claimed outside it: while
 * zoomed data is on screen, the rest of the weld is not loaded, which is not the same as missing.
 */
export function missingIntervals(series: SignalSeries, widthMs: number): Interval[] {
  const first = series.t[0]
  const last = series.t.at(-1)
  if (first === undefined || last === undefined) return []
  const missing: Interval[] = []
  let coveredTo = first
  const addUpTo = (ms: number) => {
    if (ms - coveredTo >= widthMs / 2) missing.push({ startMs: coveredTo, endMs: ms })
  }
  for (const run of bucketRuns(series, widthMs)) {
    addUpTo(run[0]?.startMs ?? coveredTo)
    coveredTo = run.at(-1)?.endMs ?? coveredTo
  }
  addUpTo(last + widthMs)
  return missing
}

export function bucketAt(runs: Bucket[][], ms: number): Bucket | undefined {
  for (const run of runs) {
    const found = run.find((bucket) => ms >= bucket.startMs && ms < bucket.endMs)
    if (found) return found
  }
  return undefined
}

/**
 * The state timeline the windows follow. D4: a source without a timeline is steady throughout.
 * A span that ends one tick before the next one starts is drawn up to it.
 */
export function timeline(spans: StateSpan[] | null, durationMs: number, intervalMs: number): StateSpan[] {
  if (spans === null) return [{ state: 'steady', startMs: 0, endMs: durationMs }]
  return spans.map((span, index) => {
    const next = spans[index + 1]
    const joins = next !== undefined && next.startMs - span.endMs <= intervalMs
    return joins ? { ...span, endMs: next.startMs } : span
  })
}

export function stateAt(spans: StateSpan[], ms: number): WeldState | undefined {
  const inside = spans.find((span) => ms >= span.startMs && ms < span.endMs)
  if (inside) return inside.state
  const last = spans.at(-1)
  return last && ms === last.endMs ? last.state : undefined
}

export function windowFor(
  windows: ProcessWindow[],
  parameter: Parameter,
  state: WeldState | undefined,
): ProcessWindow | undefined {
  return windows.find((window) => window.parameter === parameter && window.state === state)
}

/** AC3.3: one band per span, taken from the window of that span's state. */
export function windowBands(spans: StateSpan[], windows: ProcessWindow[], parameter: Parameter) {
  return spans.flatMap((span) => {
    const window = windowFor(windows, parameter, span.state)
    return window ? [{ ...span, min: window.min, max: window.max }] : []
  })
}

/** Value axis covering every reading and every window, with a little air above and below. */
export function valueDomain(runs: Bucket[][], bands: { min: number; max: number }[]): [number, number] {
  const points = [...runs.flat(), ...bands]
  if (points.length === 0) return [0, 1]
  const low = Math.min(...points.map((point) => point.min))
  const high = Math.max(...points.map((point) => point.max))
  const air = (high - low) * 0.08 || 1
  return [low - air, high + air]
}
