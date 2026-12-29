import type { StateSpan } from '@weld/contracts'
import type { Sample } from '@weld/core'
import fixture from '../fixtures/showcase-sensors.json' with { type: 'json' }
import type { Scenario } from './index.ts'
import { createRandom } from './random.ts'
import { SAMPLE_INTERVAL_MS, buildTimeline, round, stateAt } from './signals.ts'

/** The clip shows this weld pool; every variant reuses it. */
const VIDEO_KEY = 'showcase-pool.mp4'
export const SHOWCASE_TENANT = 'northline'
export const SHOWCASE_CELL = 'R-01'
export const SHOWCASE_PROCEDURE = { code: 'WPS-N-101', revision: 2 }
export const SHOWCASE_DURATION_MS = fixture.length * SAMPLE_INTERVAL_MS

type Variant = 'base' | 'gap' | 'conflict' | 'camera_offset' | 'camera_unknown' | 'late' | 'calm'

type Entry = { variant: Variant; weldNo: string; scenario: Scenario; demonstrates: string }

const BASE: Entry = {
  variant: 'base',
  weldNo: 'W-990001',
  scenario: 'drift_excursion',
  demonstrates: 'A current dip of 2.2 s below the steady window, with the clip aligned to the signals.',
}

/**
 * Newest first. The base record must head the queue (AC1.1): variants with an equally long
 * excursion are older than it, and no generated record has a longer one.
 */
export const SHOWCASE_ENTRIES: readonly Entry[] = [
  BASE,
  {
    variant: 'gap',
    weldNo: 'W-990002',
    scenario: 'gap_beside_deviation',
    demonstrates: 'Lost telemetry over most of the dip makes the weld not verifiable, never in window.',
  },
  {
    variant: 'conflict',
    weldNo: 'W-990003',
    scenario: 'conflicting_samples',
    demonstrates: 'A resent chunk that disagrees over the dip is kept as a conflict and blocks verification.',
  },
  {
    variant: 'camera_offset',
    weldNo: 'W-990004',
    scenario: 'drift_excursion',
    demonstrates: 'A measured camera offset of 180 ms, beyond the 100 ms warning limit.',
  },
  {
    variant: 'camera_unknown',
    weldNo: 'W-990005',
    scenario: 'drift_excursion',
    demonstrates: 'A camera offset that was never measured is stated as unknown.',
  },
  {
    variant: 'late',
    weldNo: 'W-990006',
    scenario: 'late_data',
    demonstrates: 'The dip arrives after the record closed and revises not verifiable to out of window.',
  },
  {
    variant: 'calm',
    weldNo: 'W-990007',
    scenario: 'clean',
    demonstrates: 'The same pass with the dip flattened into the window: no excursion found.',
  },
]

const TACKS: StateSpan[] = [
  { state: 'tack', startMs: 4000, endMs: 4800 },
  { state: 'tack', startMs: 17200, endMs: 17900 },
]

/** The fixture dip, a little wider than the excursion it produces. */
const DIP = { startMs: 11050, endMs: 13400 }
/** The calm variant borrows the readings recorded this long before. */
const CALM_SHIFT_MS = 3000

function recordedSamples(seed: number): Sample[] {
  // Its own stream, so every variant gets the same travel speed whatever its index.
  const random = createRandom(seed, -1)
  const timeline = buildTimeline(TACKS, SHOWCASE_DURATION_MS)
  return fixture.map((row) => {
    const tMs = Math.round(row.t * 1000)
    const state = stateAt(timeline, tMs)
    const travel = (state === 'tack' ? 5.9 : 5.5) + (random.next() - random.next()) * 0.3
    return {
      tMs,
      current: row.current,
      voltage: row.voltage,
      wireFeedSpeed: row.feed,
      travelSpeed: round(travel, 2),
      state,
    }
  })
}

function calmed(samples: readonly Sample[]): Sample[] {
  const byTime = new Map(samples.map((sample) => [sample.tMs, sample]))
  return samples.map((sample) => {
    if (sample.tMs < DIP.startMs || sample.tMs >= DIP.endMs) {
      return sample
    }
    const earlier = byTime.get(sample.tMs - CALM_SHIFT_MS) ?? sample
    return { ...earlier, tMs: sample.tMs, state: sample.state }
  })
}

const between = (from: number, to: number) => (sample: Sample) => sample.tMs >= from && sample.tMs < to

function received(variant: Variant, seed: number): { samples: Sample[]; lateSamples: Sample[] } {
  const recorded = recordedSamples(seed)
  switch (variant) {
    case 'gap': {
      // Leaves 100 ms of the dip visible on each side.
      const lost = between(11250, 13200)
      return { samples: recorded.filter((sample) => !lost(sample)), lateSamples: [] }
    }
    case 'conflict': {
      const resent = calmed(recorded).filter(between(DIP.startMs, DIP.endMs))
      return { samples: [...recorded, ...resent], lateSamples: [] }
    }
    case 'late': {
      const delayed = between(10500, 14000)
      return {
        samples: recorded.filter((sample) => !delayed(sample)),
        lateSamples: recorded.filter(delayed),
      }
    }
    case 'calm':
      return { samples: calmed(recorded), lateSamples: [] }
    default:
      return { samples: recorded, lateSamples: [] }
  }
}

function cameraOffsetMs(variant: Variant): number | null {
  if (variant === 'camera_unknown') {
    return null
  }
  return variant === 'camera_offset' ? 180 : 0
}

/** `position` counts back from the newest record: 0 is the base. */
export function showcaseRecord(position: number, seed: number) {
  const entry = SHOWCASE_ENTRIES[position] ?? BASE
  return {
    entry,
    ...received(entry.variant, seed),
    stateSpans: buildTimeline(TACKS, SHOWCASE_DURATION_MS),
    video: { key: VIDEO_KEY, offsetMs: cameraOffsetMs(entry.variant) },
  }
}
