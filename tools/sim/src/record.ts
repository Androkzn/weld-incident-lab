/** The records the simulator replays, taken from @weld/synth and adapted to the chosen cell. */
import type { StateSpan } from '@weld/contracts'
import type { CloseRecord, OpenRecord, SampleChunk } from '@weld/contracts/ingest'
import type { Sample } from '@weld/core'
import { PROFILE_PLAN, SHOWCASE, generateWelds, referenceData } from '@weld/synth'
import type { GeneratedWeld } from '@weld/synth'

/** One second of signal: small enough that each fault is visible in the timeline and on the chart. */
export const CHUNK_SAMPLES = 20

export type Trace = { durationMs: number; samples: Sample[]; stateSpans: StateSpan[] | null }

/** The hand-built record whose current dips below its window for 2.2 s. */
const DIP = 'W-990001'
/** The same weld with no deviation at all. */
const CALM = 'W-990007'

function showcase(weldNo: string): GeneratedWeld {
  const total = PROFILE_PLAN.ci.welds
  const range = { from: total - SHOWCASE.length, to: total }
  for (const weld of generateWelds({ profile: 'ci', seed: 1, now: new Date(0), range })) {
    if (weld.weldNo === weldNo) return weld
  }
  throw new Error(`the generator has no record ${weldNo}`)
}

export function dipTrace(): Trace {
  const { durationMs, samples, stateSpans } = showcase(DIP)
  return { durationMs, samples, stateSpans }
}

/** A sample clock 0.1 % fast takes a sample every 49.95 ms instead of every 50 ms. */
const FAST_INTERVAL_MS = 49.95
/** Long enough for the error to add up to half a tick, where two samples share one (D7). */
const DRIFT_DURATION_MS = 48_000
/** The arc start and stop ramps, which must stay at the two ends of the record. */
const RAMP_SAMPLES = 20

function timelineOf(samples: readonly Sample[], durationMs: number): StateSpan[] {
  const spans: StateSpan[] = []
  for (const { tMs, state } of samples) {
    const last = spans.at(-1)
    if (state === null || last?.state === state) continue
    if (last) last.endMs = tMs
    spans.push({ state, startMs: tMs, endMs: durationMs })
  }
  return spans
}

/** A calm pass of 48 s, stamped by a fast clock: the steady part of the calm weld, repeated. */
export function driftingTrace(): Trace {
  const calm = showcase(CALM).samples
  const count = Math.floor(DRIFT_DURATION_MS / FAST_INTERVAL_MS)
  const middle = calm.length - 2 * RAMP_SAMPLES
  const source = (index: number) => {
    if (index < RAMP_SAMPLES) return index
    if (index >= count - RAMP_SAMPLES) return calm.length - (count - index)
    return RAMP_SAMPLES + ((index - RAMP_SAMPLES) % middle)
  }
  const samples = Array.from({ length: count }, (_, index) => {
    const sample = calm[source(index)]
    if (sample === undefined) throw new Error('the calm record is shorter than expected')
    return { ...sample, tMs: Math.round(index * FAST_INTERVAL_MS) }
  })
  return { durationMs: DRIFT_DURATION_MS, samples, stateSpans: timelineOf(samples, DRIFT_DURATION_MS) }
}

/** A batch like any other. Not the one the generated data is about, whose numbers must stay as planted. */
const WIRE_BATCH = 'WB-9002'

export type CellRecord = { open: OpenRecord; chunks: SampleChunk[]; close: CloseRecord }

export type Identity = { tenant: string; cell: string; weldNo: string; now: Date }

/** Turns a trace into what this cell would send: only what its source class can measure (D3). */
export function toCellRecord(trace: Trace, { tenant, cell, weldNo, now }: Identity): CellRecord {
  const reference = referenceData()
  const base = showcase(DIP)
  const source = reference.sourceClasses.find(
    (row) => row.code === reference.cells.find((c) => c.tenant === tenant && c.name === cell)?.sourceClass,
  )
  if (source === undefined) throw new Error(`unknown cell ${tenant}/${cell}`)
  if (tenant !== base.tenant) {
    throw new Error(`the replayed weld follows a ${base.tenant} procedure: choose --tenant ${base.tenant}`)
  }
  const measured = new Set(source.parameters)
  const samples = trace.samples.map((sample) => ({
    tMs: sample.tMs,
    current: measured.has('current') ? sample.current : null,
    voltage: measured.has('voltage') ? sample.voltage : null,
    wireFeedSpeed: measured.has('wire_feed_speed') ? sample.wireFeedSpeed : null,
    travelSpeed: measured.has('travel_speed') ? sample.travelSpeed : null,
    state: source.hasStateTimeline ? sample.state : null,
  }))
  const chunks = Array.from({ length: Math.ceil(samples.length / CHUNK_SAMPLES) }, (_, seq) => ({
    seq,
    samples: samples.slice(seq * CHUNK_SAMPLES, (seq + 1) * CHUNK_SAMPLES),
  }))
  return {
    open: {
      weldNo,
      procedure: base.procedure,
      job: base.job,
      part: base.part,
      joint: base.joint,
      pass: base.pass,
      operator: base.operator,
      softwareVersion: base.softwareVersion,
      wireBatch: WIRE_BATCH,
      startedAt: new Date(now.getTime() - trace.durationMs).toISOString(),
      sampleIntervalMs: base.sampleIntervalMs,
      video: source.hasVideo ? base.video : null,
    },
    chunks,
    close: { durationMs: trace.durationMs, stateSpans: source.hasStateTimeline ? trace.stateSpans : null },
  }
}
