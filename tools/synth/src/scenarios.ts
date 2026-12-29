import type { CheckStatus, Parameter, StateSpan } from '@weld/contracts'
import type { Sample } from '@weld/core'
import type { Scenario } from './index.ts'
import type { Random } from './random.ts'
import { SAMPLE_INTERVAL_MS, buildSamples, buildTimeline, round } from './signals.ts'
import type { Deviation, SignalPlan } from './signals.ts'

type Group = 'sound' | 'deviation' | 'uplink' | 'record'

/**
 * Share of records per scenario on an average cell. `group` says what a troubled cell has more of:
 * a drifting process (deviation) or a poor uplink. `clean` takes whatever the others leave.
 */
export const SCENARIO_SHARES: Record<Scenario, { share: number; group: Group }> = {
  clean: { share: 0.699, group: 'sound' },
  short_blip: { share: 0.07, group: 'sound' },
  adaptive_switch: { share: 0.12, group: 'sound' },
  duplicate_chunk: { share: 0.03, group: 'sound' },
  drift_excursion: { share: 0.022, group: 'deviation' },
  adaptive_excursion: { share: 0.008, group: 'deviation' },
  excursion_with_gap: { share: 0.004, group: 'deviation' },
  telemetry_gap: { share: 0.016, group: 'uplink' },
  gap_beside_deviation: { share: 0.006, group: 'uplink' },
  low_coverage: { share: 0.008, group: 'uplink' },
  conflicting_samples: { share: 0.008, group: 'uplink' },
  late_data: { share: 0.003, group: 'uplink' },
  no_procedure: { share: 0.006, group: 'record' },
}

export const SCENARIOS = Object.keys(SCENARIO_SHARES) as Scenario[]

export const EXPECTED_STATUS: Record<Scenario, { atClose: CheckStatus; final: CheckStatus }> = {
  clean: { atClose: 'in_window', final: 'in_window' },
  short_blip: { atClose: 'in_window', final: 'in_window' },
  adaptive_switch: { atClose: 'in_window', final: 'in_window' },
  duplicate_chunk: { atClose: 'in_window', final: 'in_window' },
  drift_excursion: { atClose: 'out_of_window', final: 'out_of_window' },
  adaptive_excursion: { atClose: 'out_of_window', final: 'out_of_window' },
  excursion_with_gap: { atClose: 'out_of_window', final: 'out_of_window' },
  telemetry_gap: { atClose: 'not_verifiable', final: 'not_verifiable' },
  gap_beside_deviation: { atClose: 'not_verifiable', final: 'not_verifiable' },
  low_coverage: { atClose: 'not_verifiable', final: 'not_verifiable' },
  conflicting_samples: { atClose: 'not_verifiable', final: 'not_verifiable' },
  no_procedure: { atClose: 'not_verifiable', final: 'not_verifiable' },
  late_data: { atClose: 'not_verifiable', final: 'out_of_window' },
}

/** How much more (above 1) or less a cell sees of each group. Cells not listed use the default. */
const DEFAULT_LOAD = { deviation: 0.75, uplink: 0.7 }
const CELL_LOAD: Record<string, { deviation: number; uplink: number }> = {
  'C-02': { deviation: 3.5, uplink: 0.7 },
  'S-02': { deviation: 0.75, uplink: 4 },
}

/** Scenarios that need a state timeline fall back on sources that have none. */
function forSource(scenario: Scenario, hasStateTimeline: boolean): Scenario {
  if (hasStateTimeline) {
    return scenario
  }
  if (scenario === 'adaptive_switch') {
    return 'clean'
  }
  return scenario === 'adaptive_excursion' ? 'drift_excursion' : scenario
}

export function drawScenario(random: Random, cell: string, hasStateTimeline: boolean): Scenario {
  const load = CELL_LOAD[cell] ?? DEFAULT_LOAD
  let remaining = random.next()
  for (const scenario of SCENARIOS) {
    const { share, group } = SCENARIO_SHARES[scenario]
    if (scenario === 'clean' || group === 'sound') {
      continue
    }
    remaining -= share * (group === 'record' ? 1 : load[group])
    if (remaining < 0) {
      return forSource(scenario, hasStateTimeline)
    }
  }
  for (const scenario of SCENARIOS) {
    const { share, group } = SCENARIO_SHARES[scenario]
    if (scenario !== 'clean' && group === 'sound') {
      remaining -= share
      if (remaining < 0) {
        return forSource(scenario, hasStateTimeline)
      }
    }
  }
  return 'clean'
}

/** A stretch of ticks that one event may use. Events never share a slot, so they cannot interact. */
type Slot = { from: number; length: number }

const SLOT_COUNT = 3
const SLOT_MARGIN = 2

function freeSlots(random: Random, durationMs: number): Slot[] {
  const first = 700 / SAMPLE_INTERVAL_MS
  const last = Math.floor((durationMs - 500) / SAMPLE_INTERVAL_MS)
  const width = Math.floor((last - first) / SLOT_COUNT)
  const slots = Array.from({ length: SLOT_COUNT }, (_, position) => ({
    from: first + position * width + SLOT_MARGIN,
    length: width - 2 * SLOT_MARGIN,
  }))
  const shuffled: Slot[] = []
  while (slots.length > 0) {
    shuffled.push(...slots.splice(random.int(0, slots.length - 1), 1))
  }
  return shuffled
}

/** A range of `min` to `max` ticks placed somewhere inside the slot. */
function place(random: Random, slot: Slot, min: number, max: number): { from: number; to: number } {
  const length = random.int(min, Math.min(max, slot.length))
  const from = slot.from + random.int(0, slot.length - length)
  return { from, to: from + length }
}

function takeSlot(slots: Slot[]): Slot {
  const slot = slots.pop()
  if (slot === undefined) {
    throw new Error('no free slot left in the record')
  }
  return slot
}

function deviation(
  random: Random,
  ticks: { from: number; to: number },
  measured: readonly Parameter[],
): Deviation {
  const choices: Parameter[][] = [['current', 'wire_feed_speed'], ['current'], ['voltage']]
  if (measured.includes('travel_speed')) {
    choices.push(['travel_speed'])
  }
  return {
    ...ticks,
    parameters: random.pick(choices),
    direction: random.chance(0.5) ? 'above' : 'below',
    overshoot: 0.2 + random.next() * 0.6,
  }
}

type Events = {
  /** Tick ranges whose samples never arrive. */
  lost: { from: number; to: number }[]
  /** Tick range that arrives only after the record was closed. */
  late: { from: number; to: number } | null
  deviations: Deviation[]
  /** Tack and gap spans; null when the source has no timeline. */
  states: StateSpan[] | null
}

function stateSpan(state: 'tack' | 'gap', ticks: { from: number; to: number }): StateSpan {
  return { state, startMs: ticks.from * SAMPLE_INTERVAL_MS, endMs: ticks.to * SAMPLE_INTERVAL_MS }
}

function planEvents(
  random: Random,
  scenario: Scenario,
  durationMs: number,
  measured: readonly Parameter[],
  hasStateTimeline: boolean,
): Events {
  const slots = freeSlots(random, durationMs)
  const events: Events = { lost: [], late: null, deviations: [], states: hasStateTimeline ? [] : null }

  switch (scenario) {
    case 'short_blip':
      // At most 3 ticks outside: 100 ms observed, under minExcursionMs (D8).
      events.deviations.push(deviation(random, place(random, takeSlot(slots), 1, 3), measured))
      break
    case 'drift_excursion':
      events.deviations.push(deviation(random, place(random, takeSlot(slots), 7, 37), measured))
      break
    case 'adaptive_excursion': {
      const span = place(random, takeSlot(slots), 12, 24)
      const inside = { from: span.from + 1, to: span.from + 1 + random.int(6, span.to - span.from - 2) }
      events.states?.push(stateSpan(random.chance(0.7) ? 'tack' : 'gap', span))
      events.deviations.push(deviation(random, inside, measured))
      break
    }
    case 'excursion_with_gap':
      events.deviations.push(deviation(random, place(random, takeSlot(slots), 7, 37), measured))
      events.lost.push(place(random, takeSlot(slots), 8, 40))
      break
    case 'telemetry_gap':
      events.lost.push(place(random, takeSlot(slots), 8, 60))
      break
    case 'gap_beside_deviation': {
      // Each observed piece is too short to count; together with the lost ticks they are not (AC2.10).
      const slot = takeSlot(slots)
      const before = 2
      const missing = random.int(2, 4)
      const after = 2
      const from = slot.from + random.int(0, slot.length - before - missing - after)
      const lost = { from: from + before, to: from + before + missing }
      const first = deviation(random, { from, to: lost.from }, measured)
      events.deviations.push(first, { ...first, from: lost.to, to: lost.to + after })
      events.lost.push(lost)
      break
    }
    case 'late_data': {
      const slot = takeSlot(slots)
      const chunk = place(random, slot, 12, 34)
      const inside = { from: chunk.from + 2, to: chunk.to - 2 }
      events.deviations.push(deviation(random, inside, measured))
      events.late = chunk
      break
    }
    default:
      break
  }

  if (events.states !== null) {
    const wanted = random.int(1, 2)
    for (let added = 0; added < wanted && slots.length > 0; added += 1) {
      const state = random.chance(0.15) ? 'gap' : 'tack'
      events.states.push(stateSpan(state, place(random, takeSlot(slots), 8, 24)))
    }
  }
  return events
}

const CHUNK_TICKS = 20
/** One lost sample in nine leaves about 89% coverage, under minCoveragePct, with no long gap (D9). */
const LOSS_STRIDE = 9

/** A second transmission of one second of the record. */
function resentChunk(random: Random, samples: readonly Sample[], conflicting: boolean): Sample[] {
  const from = random.int(12, samples.length - CHUNK_TICKS - 8)
  const chunk = samples.slice(from, from + CHUNK_TICKS)
  if (!conflicting) {
    return chunk.map((sample) => ({ ...sample }))
  }
  return chunk.map((sample) => ({
    ...sample,
    current: sample.current === null ? null : sample.current + 6,
    wireFeedSpeed: sample.wireFeedSpeed === null ? null : round(sample.wireFeedSpeed + 0.2, 2),
  }))
}

export type ScenarioSignals = {
  samples: Sample[]
  lateSamples: Sample[]
  stateSpans: StateSpan[] | null
  /** The parameters that leave their window, for any length of time. */
  deviating: Parameter[]
}

/** The telemetry of one record as the server receives it. */
export function buildScenarioSignals(
  random: Random,
  scenario: Scenario,
  plan: Pick<SignalPlan, 'durationMs' | 'windows' | 'measured' | 'aimShiftPct'>,
  hasStateTimeline: boolean,
): ScenarioSignals {
  const events = planEvents(random, scenario, plan.durationMs, plan.measured, hasStateTimeline)
  const stateSpans = events.states === null ? null : buildTimeline(events.states, plan.durationMs)
  const complete = buildSamples(random, {
    ...plan,
    stateSpans,
    switching: scenario === 'adaptive_switch',
    deviations: events.deviations,
  })

  const within = (tick: number, range: { from: number; to: number }) => tick >= range.from && tick < range.to
  const { late } = events
  const lateSamples = late === null ? [] : complete.filter((_, tick) => within(tick, late))
  const lossOffset = random.int(0, LOSS_STRIDE - 1)
  const samples = complete.filter((_, tick) => {
    if (scenario === 'low_coverage' && tick % LOSS_STRIDE === lossOffset) {
      return false
    }
    return !(late !== null && within(tick, late)) && !events.lost.some((range) => within(tick, range))
  })

  if (scenario === 'duplicate_chunk' || scenario === 'conflicting_samples') {
    samples.push(...resentChunk(random, complete, scenario === 'conflicting_samples'))
  }
  const deviating = [...new Set(events.deviations.flatMap(({ parameters }) => parameters))]
  return { samples, lateSamples, stateSpans, deviating }
}
