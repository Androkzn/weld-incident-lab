import type { ReviewDecision } from '@weld/contracts'
import type { GeneratedWeld } from './index.ts'
import type { Random } from './random.ts'

const HOUR_MS = 3_600_000
const BACKLOG_AGE_MS = 72 * HOUR_MS

const REVIEWERS = ['qa.shift1', 'qa.shift2', 'qa.shift3']

const NOTES: Record<ReviewDecision, string[]> = {
  inspect: ['Send to visual inspection.', 'Check the joint at the flagged time.'],
  accept: ['Record reviewed, no further action.', 'Reviewed against the job notes.'],
  needs_data: ['Telemetry incomplete, request the cell log.', 'Please confirm the procedure for this joint.'],
}

/** Most older flagged records are decided and recent ones mostly wait, so there is a real backlog. */
export function buildReviews(
  random: Random,
  startedAt: Date,
  now: Date,
  flagged: boolean,
): GeneratedWeld['reviews'] {
  const ageMs = now.getTime() - startedAt.getTime()
  if (!flagged || !random.chance(ageMs > BACKLOG_AGE_MS ? 0.9 : 0.15)) {
    return []
  }
  const count = random.chance(0.15) ? 2 : 1
  let atMs = startedAt.getTime()
  return Array.from({ length: count }, () => {
    atMs = Math.min(now.getTime(), atMs + Math.round((1 + random.next() * 20) * HOUR_MS))
    const decision = random.pick<ReviewDecision>(['inspect', 'accept', 'accept', 'needs_data'])
    return {
      decision,
      note: random.pick(NOTES[decision]),
      reviewer: random.pick(REVIEWERS),
      at: new Date(atMs),
    }
  })
}
