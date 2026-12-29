import { Parameter, type ProcessWindow, type WeldState } from '@weld/contracts'

import { DEFAULT_RULE, evaluateWeld, type EvaluateInput, type Sample } from '../src/index.ts'

export const INTERVAL = 50
/** Expected ticks of the clean record: 500..2700 ms, that is 45 ticks. */
export const DURATION = 3000

const LIMITS: Record<Parameter, [number, number]> = {
  current: [180, 220],
  voltage: [22, 26],
  wire_feed_speed: [7, 9],
  travel_speed: [5, 7],
}

/** Tack and gap windows sit above the steady ones, so comparing with the wrong state is visible. */
const STATE_OFFSET: Record<WeldState, number> = {
  steady: 0,
  tack: 100,
  gap: 200,
}

export const WINDOWS: ProcessWindow[] = (['steady', 'tack', 'gap'] as const).flatMap((state) =>
  Parameter.options.map((parameter) => ({
    state,
    parameter,
    min: LIMITS[parameter][0] + STATE_OFFSET[state],
    max: LIMITS[parameter][1] + STATE_OFFSET[state],
  })),
)

export function sample(tMs: number, overrides: Partial<Sample> = {}): Sample {
  return {
    tMs,
    current: 200,
    voltage: 24,
    wireFeedSpeed: 8,
    travelSpeed: 6,
    state: 'steady',
    ...overrides,
  }
}

/** A clean, fully in-window record, one sample per tick from arc start to arc end. */
export function record(overrides: Partial<EvaluateInput> = {}): EvaluateInput {
  const durationMs = overrides.durationMs ?? DURATION
  return {
    durationMs,
    sampleIntervalMs: INTERVAL,
    samples: Array.from({ length: Math.floor(durationMs / INTERVAL) + 1 }, (_, i) => sample(i * INTERVAL)),
    windows: WINDOWS,
    measured: Parameter.options,
    hasStateTimeline: true,
    rule: DEFAULT_RULE,
    ...overrides,
  }
}

/** Changes the samples of `ticks` consecutive instants starting at `fromMs`. */
export function disturb(
  input: EvaluateInput,
  fromMs: number,
  ticks: number,
  change: Partial<Sample>,
): EvaluateInput {
  const toMs = fromMs + (ticks - 1) * INTERVAL
  return {
    ...input,
    samples: input.samples.map((s) => (s.tMs >= fromMs && s.tMs <= toMs ? { ...s, ...change } : s)),
  }
}

export function drop(input: EvaluateInput, fromMs: number, ticks: number): EvaluateInput {
  const toMs = fromMs + (ticks - 1) * INTERVAL
  return {
    ...input,
    samples: input.samples.filter((s) => s.tMs < fromMs || s.tMs > toMs),
  }
}

export function add(input: EvaluateInput, ...samples: Sample[]): EvaluateInput {
  return { ...input, samples: [...input.samples, ...samples] }
}

export function checkOf(input: EvaluateInput, parameter: Parameter = 'current') {
  const check = evaluateWeld(input).checks.find((c) => c.parameter === parameter)
  if (!check) {
    throw new Error(`no check for ${parameter}`)
  }
  return check
}
