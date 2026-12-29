import type { StateSpan, WeldState } from '@weld/contracts'
import { type Parameter, type ProcessWindow } from '@weld/contracts'

import type { EvaluateInput, Sample } from './index.ts'

/** What the samples say about one parameter in one tick. Several flags can be set. */
export const READING = 1
export const CONFLICT = 2
export const NO_WINDOW = 4

const SAMPLE_FIELD = {
  current: 'current',
  voltage: 'voltage',
  wire_feed_speed: 'wireFeedSpeed',
  travel_speed: 'travelSpeed',
} as const satisfies Record<Parameter, keyof Sample>

export type Deviation = {
  window: ProcessWindow
  direction: 'above' | 'below'
  value: number
  limit: number
  distance: number
  /** Distance as a percentage of the window width. Null for a window without width. */
  pct: number | null
}

export type ParameterTicks = {
  /** Per tick: READING, CONFLICT and NO_WINDOW flags. */
  flags: Uint8Array
  /** The worst out-of-window reading of a tick, by tick index. Ticks without one are not present. */
  deviations: Map<number, Deviation>
  /**
   * Where in its window the readings of a tick were: 0 at the lower limit, 1 at the upper one. NaN without a
   * reading or a window with width. Two values, because two instants can share a tick.
   */
  highest: Float64Array
  lowest: Float64Array
}

/** The expected ticks of a record (D6) with what the samples say about each of them (D7). */
export type TickGrid = {
  intervalMs: number
  /** Index of the first expected tick, as a multiple of the interval. */
  firstTick: number
  count: number
  parameters: Map<Parameter, ParameterTicks>
}

/** Null when the reading is inside the window; a reading on an edge is inside (D5). */
function deviationFrom(window: ProcessWindow, value: number): Deviation | null {
  if (value >= window.min && value <= window.max) return null
  const direction = value > window.max ? 'above' : 'below'
  const limit = direction === 'above' ? window.max : window.min
  const distance = Math.abs(value - limit)
  const width = window.max - window.min
  return { window, direction, value, limit, distance, pct: width > 0 ? (distance / width) * 100 : null }
}

function byTime(samples: readonly Sample[]): readonly Sample[] {
  const inOrder = samples.every((sample, i) => i === 0 || (samples[i - 1]?.tMs ?? 0) <= sample.tMs)
  return inOrder ? samples : [...samples].sort((a, b) => a.tMs - b.tMs)
}

/** The one state reported at an instant; undefined when none is known. */
function stateAt(instant: readonly Sample[], hasStateTimeline: boolean): WeldState | 'conflict' | undefined {
  let found: WeldState | undefined
  for (const { state } of instant) {
    if (state === null || state === found) continue
    if (found !== undefined) return 'conflict'
    found = state
  }
  // D4: only a source that never reports states is taken as steady. A state that a reporting source
  // lost is unknown: judging a tack crossing by the steady window would invent an excursion.
  return found ?? (hasStateTimeline ? undefined : 'steady')
}

/** The samples with one timestamp. */
type Instant = {
  tMs: number
  index: number
  samples: readonly Sample[]
  state: ReturnType<typeof stateAt>
}

type Stretch = { start: number; end: number }

/**
 * The stretches of ticks in which the samples name another state than the declared timeline. Only an
 * instant that agrees ends one: a lost sample or state, or two states at once, settles nothing.
 */
function disagreements(instants: readonly Instant[], declared: readonly StateSpan[]): Stretch[] {
  const stretches: Stretch[] = []
  let open: Stretch | null = null
  for (const { tMs, index, state } of instants) {
    if (state === undefined || state === 'conflict') continue
    if (declared.some((span) => span.state === state && tMs >= span.startMs && tMs < span.endMs)) {
      open = null
    } else if (open) {
      open.end = index
    } else {
      open = { start: index, end: index }
      stretches.push(open)
    }
  }
  return stretches
}

/** The one reading at an instant. A value that is not a finite number is not a reading. */
function readingAt(instant: readonly Sample[], field: keyof Sample): number | 'conflict' | undefined {
  let found: number | undefined
  for (const sample of instant) {
    const value = sample[field]
    if (typeof value !== 'number' || !Number.isFinite(value) || value === found) continue
    if (found !== undefined) return 'conflict'
    found = value
  }
  return found
}

/**
 * Builds the grid from samples in any order. Readings disagree only when they carry the same
 * timestamp (D7). A clock that runs slightly fast sometimes puts two instants in one tick; that is
 * ordinary drift, and the tick is then judged by the worse of the two.
 */
export function buildTickGrid(input: EvaluateInput, parameters: readonly Parameter[]): TickGrid {
  const { durationMs, sampleIntervalMs: intervalMs, rule, windows, hasStateTimeline } = input
  if (!(intervalMs > 0)) {
    throw new RangeError('sampleIntervalMs must be positive')
  }
  const firstTick = Math.ceil(rule.thresholds.arcStartExcludeMs / intervalMs)
  const lastTick = Math.floor((durationMs - rule.thresholds.arcEndExcludeMs) / intervalMs)
  const count = Math.max(0, lastTick - firstTick + 1)

  const columns = parameters.map((parameter) => ({
    parameter,
    field: SAMPLE_FIELD[parameter],
    windowOf: new Map(windows.filter((w) => w.parameter === parameter).map((w) => [w.state, w])),
    ticks: {
      flags: new Uint8Array(count),
      deviations: new Map<number, Deviation>(),
      highest: new Float64Array(count).fill(Number.NaN),
      lowest: new Float64Array(count).fill(Number.NaN),
    },
  }))

  const samples = byTime(input.samples)
  const instants: Instant[] = []
  let start = 0
  while (start < samples.length) {
    const tMs = samples[start]?.tMs ?? 0
    let end = start + 1
    while (samples[end]?.tMs === tMs) end += 1
    const together = samples.slice(start, end)
    start = end

    // D7: the nearest multiple of the interval; Math.round takes a half upwards.
    const index = Math.round(tMs / intervalMs) - firstTick
    if (!(index >= 0 && index < count)) continue
    instants.push({ tMs, index, samples: together, state: stateAt(together, hasStateTimeline) })
  }

  // D7: nothing says whether the samples or the timeline are right, so the whole stretch is a conflict.
  // A stretch shorter than an excursion cannot make or hide one by itself, and clocks drift.
  const isDisputed = new Uint8Array(count)
  if (hasStateTimeline && input.stateSpans?.length) {
    for (const stretch of disagreements(instants, input.stateSpans)) {
      const lengthMs = (stretch.end - stretch.start) * intervalMs
      if (lengthMs >= rule.thresholds.minExcursionMs) isDisputed.fill(1, stretch.start, stretch.end + 1)
    }
  }

  for (const { index, samples: together, state: reported } of instants) {
    const state = isDisputed[index] ? 'conflict' : reported
    if (state === undefined) continue
    for (const { field, windowOf, ticks } of columns) {
      const flag = (value: number) => {
        ticks.flags[index] = (ticks.flags[index] ?? 0) | value
      }
      if (state === 'conflict') {
        flag(CONFLICT)
        continue
      }
      const window = windowOf.get(state)
      // D9: the tick is in this state whether or not the parameter has a reading in it.
      if (!window) flag(NO_WINDOW)

      const reading = readingAt(together, field)
      if (reading === undefined) continue
      if (reading === 'conflict') {
        flag(CONFLICT)
        continue
      }
      flag(READING)
      if (window && window.max > window.min) {
        const position = (reading - window.min) / (window.max - window.min)
        const { highest, lowest } = ticks
        const seenHigh = highest[index] ?? Number.NaN
        const seenLow = lowest[index] ?? Number.NaN
        highest[index] = Number.isNaN(seenHigh) ? position : Math.max(seenHigh, position)
        lowest[index] = Number.isNaN(seenLow) ? position : Math.min(seenLow, position)
      }
      const deviation = window ? deviationFrom(window, reading) : null
      if (deviation && deviation.distance > (ticks.deviations.get(index)?.distance ?? 0)) {
        ticks.deviations.set(index, deviation)
      }
    }
  }
  return {
    intervalMs,
    firstTick,
    count,
    parameters: new Map(columns.map(({ parameter, ticks }) => [parameter, ticks])),
  }
}
