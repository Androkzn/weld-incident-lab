import { createHash } from 'node:crypto'
import type { ProcessWindow } from '@weld/contracts'
import { canonicalSamples, type Evaluation, type Sample } from '@weld/core'
import type { GeneratedWeld } from '@weld/synth'
import { toStoredSamples, type StoredSample } from './samples.ts'

/** The result and the window limits it was reached with, which are stored beside it (D12). */
export type Evaluated = { evaluation: Evaluation; windows: readonly ProcessWindow[] }

export type Evaluate = (weld: GeneratedWeld, samples: readonly Sample[]) => Evaluated

export type NumberedEvaluation = Evaluated & {
  evaluationNo: number
  computedAt: Date
  /** AC5.3: digest of the samples this evaluation read, kept even when the samples are not. */
  samplesSha256: string
}

export type PreparedReview = GeneratedWeld['reviews'][number] & {
  /** The evaluation the reviewer was looking at (AC4.5). */
  evaluationNo: number
}

/** A record with everything computed that does not depend on database ids. */
export type PreparedWeld = {
  weld: GeneratedWeld
  closedAt: Date
  evaluations: NumberedEvaluation[]
  latest: NumberedEvaluation
  /** Oldest first; the position is the revision. */
  reviews: PreparedReview[]
  /** Empty when raw telemetry is past retention. */
  samples: StoredSample[]
}

/** How long after closing the late chunks of a seeded record are taken to have arrived. */
const LATE_DATA_DELAY_MS = 15 * 60 * 1000
/** Inside that delay, so such a decision was made on the first evaluation only. */
const EARLY_REVIEW_DELAY_MS = 5 * 60 * 1000
/** One late record in this many was decided before its late data, so the queue shows reopened welds. */
const EARLY_REVIEW_EVERY = 3

function digest(samples: readonly Sample[]): string {
  return createHash('sha256').update(canonicalSamples(samples)).digest('hex')
}

function numbered(
  evaluationNo: number,
  computedAt: Date,
  weld: GeneratedWeld,
  samples: readonly Sample[],
  evaluate: Evaluate,
): NumberedEvaluation {
  return { evaluationNo, computedAt, samplesSha256: digest(samples), ...evaluate(weld, samples) }
}

function reviewsOf(weld: GeneratedWeld, closedAt: Date, latest: number): PreparedReview[] {
  const reopened = weld.lateSamples.length > 0 && weld.index % EARLY_REVIEW_EVERY === 0
  if (!reopened) return weld.reviews.map((review) => ({ ...review, evaluationNo: latest }))
  return [
    {
      decision: 'accept',
      note: 'Reviewed before the late data arrived.',
      reviewer: 'qa.shift1',
      at: new Date(closedAt.getTime() + EARLY_REVIEW_DELAY_MS),
      evaluationNo: 1,
    },
  ]
}

export function prepareWeld(weld: GeneratedWeld, evaluate: Evaluate): PreparedWeld {
  // Every time comes from the record and never from the wall clock, so a reseed gives the same rows.
  const closedAt = new Date(weld.startedAt.getTime() + weld.durationMs)
  const atClose = numbered(1, closedAt, weld, weld.samples, evaluate)
  const evaluations = [atClose]
  const received = weld.lateSamples.length ? [...weld.samples, ...weld.lateSamples] : weld.samples
  let latest = atClose
  if (weld.lateSamples.length) {
    // D12 / AC2.9: late data adds a second result, the first one stays.
    const arrivedAt = new Date(closedAt.getTime() + LATE_DATA_DELAY_MS)
    latest = numbered(2, arrivedAt, weld, received, evaluate)
    evaluations.push(latest)
  }
  return {
    weld,
    closedAt,
    evaluations,
    latest,
    reviews: reviewsOf(weld, closedAt, latest.evaluationNo),
    samples: weld.rawRetained ? toStoredSamples(received) : [],
  }
}
