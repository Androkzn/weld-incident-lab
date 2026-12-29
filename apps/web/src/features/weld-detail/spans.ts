import type { NotVerifiableReason, UnverifiedSpan } from '@weld/contracts'
import { formatClock } from '../../ui/format.ts'

/** Why something could not be verified, as the end of a sentence. */
export const REASON_CLAUSE: Record<NotVerifiableReason, string> = {
  sampling_too_slow: 'samples are further apart than the shortest excursion that counts',
  samples_after_end: 'samples exist after the declared end of the weld',
  no_window_defined: 'the procedure has no approved window for the state',
  conflicting_samples: 'two different readings or states arrived for the same instant',
  telemetry_gap: 'samples are missing',
  insufficient_coverage: 'there are too few valid samples',
}

/** "from 0:11.1 to 0:13.3", or "at 0:11.1" for a single tick. */
export const spanWhen = ({ startMs, endMs }: UnverifiedSpan): string =>
  startMs === endMs ? `at ${formatClock(startMs)}` : `from ${formatClock(startMs)} to ${formatClock(endMs)}`
