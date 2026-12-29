import type { Parameter, ProcessWindow, StateSpan, WeldState } from '@weld/contracts'
import type { Sample } from '@weld/core'
import type { Random } from './random.ts'
import { PARAMETERS } from './reference.ts'

export const SAMPLE_INTERVAL_MS = 50

/** Both ramps sit inside the excluded zones of rule 2026.1 (D6). */
const START_RAMP_MS = 400
const END_RAMP_MS = 250
const DRIFT_KNOT_TICKS = 40

const DECIMALS: Record<Parameter, number> = {
  current: 0,
  voltage: 1,
  wire_feed_speed: 2,
  travel_speed: 2,
}

/** A forced departure from one limit of the window of the state at that tick. Ticks are half-open. */
export type Deviation = {
  from: number
  to: number
  parameters: Parameter[]
  direction: 'above' | 'below'
  /** Distance beyond the limit, as a share of half the window width. */
  overshoot: number
}

export type SignalPlan = {
  durationMs: number
  windows: readonly ProcessWindow[]
  measured: readonly Parameter[]
  /** Null when the source reports no state timeline. */
  stateSpans: StateSpan[] | null
  /** In tack and gap, move away from the steady window while staying inside that state's own. */
  switching: boolean
  deviations: Deviation[]
  /** Moves where a parameter aims, in percent of its window width. Forced deviations stay where they are. */
  aimShiftPct?: Partial<Record<Parameter, number>>
}

export function round(value: number, decimals: number): number {
  const scale = 10 ** decimals
  return Math.round(value * scale) / scale
}

/** Triangular noise in (-1, 1). */
function noise(random: Random): number {
  return random.next() - random.next()
}

/** Slow drift: straight lines between random knots, in [-1, 1]. */
function driftSeries(random: Random, ticks: number): number[] {
  const knots = Array.from({ length: Math.ceil(ticks / DRIFT_KNOT_TICKS) + 2 }, () => random.next() * 2 - 1)
  return Array.from({ length: ticks }, (_, tick) => {
    const knot = Math.floor(tick / DRIFT_KNOT_TICKS)
    const share = (tick % DRIFT_KNOT_TICKS) / DRIFT_KNOT_TICKS
    const before = knots[knot] ?? 0
    const after = knots[knot + 1] ?? 0
    return before + (after - before) * share
  })
}

function windowOf(windows: readonly ProcessWindow[], state: WeldState, parameter: Parameter): ProcessWindow {
  const found = windows.find((window) => window.state === state && window.parameter === parameter)
  if (found === undefined) {
    throw new Error(`no window for ${state} ${parameter}`)
  }
  return found
}

/**
 * Where the controller aims, and how far the signal may wander around it. Unless it is switching,
 * the aim stays in the overlap with the steady window, so the values suit both.
 */
function target(
  windows: readonly ProcessWindow[],
  state: WeldState,
  parameter: Parameter,
  switching: boolean,
): { aim: number; swing: number } {
  const own = windowOf(windows, state, parameter)
  const steady = windowOf(windows, 'steady', parameter)
  const halfWidth = (own.max - own.min) / 2
  const centre = (own.max + own.min) / 2
  if (state === 'steady') {
    return { aim: centre, swing: halfWidth }
  }
  if (switching) {
    const away = centre >= (steady.max + steady.min) / 2 ? 1 : -1
    return { aim: centre + away * 0.3 * halfWidth, swing: halfWidth }
  }
  const low = Math.max(own.min, steady.min)
  const high = Math.min(own.max, steady.max)
  return { aim: (low + high) / 2, swing: (high - low) / 2 }
}

export function stateAt(spans: readonly StateSpan[], tMs: number): WeldState {
  const span = spans.find((candidate) => tMs >= candidate.startMs && tMs < candidate.endMs)
  return span?.state ?? 'steady'
}

function rampFactor(tMs: number, durationMs: number): number {
  if (tMs < START_RAMP_MS) {
    return 0.35 + (0.65 * tMs) / START_RAMP_MS
  }
  const remaining = durationMs - tMs
  if (remaining < END_RAMP_MS) {
    return 0.35 + (0.65 * remaining) / END_RAMP_MS
  }
  return 1
}

/** One complete, ordered record at 20 Hz. Transport faults are applied to it afterwards. */
export function buildSamples(random: Random, plan: SignalPlan): Sample[] {
  const ticks = Math.floor(plan.durationMs / SAMPLE_INTERVAL_MS)
  const drift = driftSeries(random, ticks)
  return Array.from({ length: ticks }, (_, tick) => {
    const tMs = tick * SAMPLE_INTERVAL_MS
    const state = plan.stateSpans === null ? 'steady' : stateAt(plan.stateSpans, tMs)
    // Current and wire feed speed share their noise: a constant-voltage source couples them.
    const arc = noise(random)
    const own: Record<Parameter, number> = {
      current: arc,
      voltage: noise(random),
      wire_feed_speed: arc * 0.8 + noise(random) * 0.2,
      travel_speed: noise(random),
    }
    const values: Record<Parameter, number | null> = {
      current: null,
      voltage: null,
      wire_feed_speed: null,
      travel_speed: null,
    }
    for (const parameter of PARAMETERS) {
      if (!plan.measured.includes(parameter)) {
        continue
      }
      const { aim, swing } = target(plan.windows, state, parameter, plan.switching)
      const shift = (2 * swing * (plan.aimShiftPct?.[parameter] ?? 0)) / 100
      let value = aim + shift + swing * (0.2 * (drift[tick] ?? 0) + 0.35 * own[parameter])
      const deviation = plan.deviations.find(
        (entry) => tick >= entry.from && tick < entry.to && entry.parameters.includes(parameter),
      )
      if (deviation !== undefined) {
        const window = windowOf(plan.windows, state, parameter)
        const beyond = deviation.overshoot * ((window.max - window.min) / 2) * (1 + 0.1 * own[parameter])
        value = deviation.direction === 'above' ? window.max + beyond : window.min - beyond
      }
      values[parameter] = round(value * rampFactor(tMs, plan.durationMs), DECIMALS[parameter])
    }
    return {
      tMs,
      current: values.current,
      voltage: values.voltage,
      wireFeedSpeed: values.wire_feed_speed,
      travelSpeed: values.travel_speed,
      state: plan.stateSpans === null ? null : state,
    }
  })
}

/** A contiguous timeline over the whole record: the given tack and gap spans with steady between them. */
export function buildTimeline(events: readonly StateSpan[], durationMs: number): StateSpan[] {
  const timeline: StateSpan[] = []
  let cursor = 0
  for (const event of [...events].sort((a, b) => a.startMs - b.startMs)) {
    if (event.startMs > cursor) {
      timeline.push({ state: 'steady', startMs: cursor, endMs: event.startMs })
    }
    timeline.push(event)
    cursor = event.endMs
  }
  if (cursor < durationMs) {
    timeline.push({ state: 'steady', startMs: cursor, endMs: durationMs })
  }
  return timeline
}
