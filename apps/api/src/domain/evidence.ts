import type { EvidenceEntry, EvidenceItem, EvidenceState } from '@weld/contracts'

/** AC3.5: a camera offset beyond this is shown as an estimate. */
export const CLOCK_TOLERANCE_MS = 100

/** What a type of source can report is not evidence yet: it also has to arrive. */
export type EvidenceFacts = {
  samplesArrived: boolean
  rawAvailable: boolean
  hasStateTimeline: boolean
  stateTimelineArrived: boolean
  hasVideo: boolean
  videoOffsetMs: number | null
  hasProcedure: boolean
  hasOperator: boolean
  measuresTravelSpeed: boolean
  travelSpeedChecked: boolean
}

type Verdict = [EvidenceState, string]

function presentOrAbsent(present: boolean, whenPresent: string, whenAbsent: string): Verdict {
  return present ? ['present', whenPresent] : ['absent', whenAbsent]
}

function telemetry({ samplesArrived, rawAvailable }: EvidenceFacts): Verdict {
  if (!samplesArrived) return ['absent', 'No telemetry arrived with this record.']
  return rawAvailable
    ? ['present', 'Raw telemetry samples are retained.']
    : ['expired', 'Raw telemetry passed its retention period; the check results are kept.']
}

function clockAlignment({ hasVideo, videoOffsetMs }: EvidenceFacts): Verdict {
  if (!hasVideo) return ['absent', 'There is no clip to align with the telemetry.']
  if (videoOffsetMs === null) return ['absent', 'The offset between camera and telemetry is unknown.']
  const measured = `The measured camera offset is ${videoOffsetMs} ms`
  return Math.abs(videoOffsetMs) <= CLOCK_TOLERANCE_MS
    ? ['present', `${measured}, within ${CLOCK_TOLERANCE_MS} ms.`]
    : ['estimated', `${measured}, beyond ${CLOCK_TOLERANCE_MS} ms.`]
}

/** AC3.4: what the record holds, and for what it lacks, why. */
export function evidenceChecklist(facts: EvidenceFacts): EvidenceEntry[] {
  const verdicts: Record<EvidenceItem, Verdict> = {
    telemetry: telemetry(facts),
    state_timeline: presentOrAbsent(
      facts.stateTimelineArrived,
      'The source reports the controller state over time.',
      facts.hasStateTimeline
        ? 'No state timeline arrived with this record.'
        : 'This type of source does not report a state timeline.',
    ),
    video: presentOrAbsent(
      facts.hasVideo,
      'A weld pool clip is linked.',
      'No clip is linked to this record.',
    ),
    clock_alignment: clockAlignment(facts),
    procedure: presentOrAbsent(
      facts.hasProcedure,
      'A procedure revision is linked.',
      'No procedure is linked to this record.',
    ),
    operator: presentOrAbsent(
      facts.hasOperator,
      'An operator is recorded.',
      'No operator is recorded for this weld.',
    ),
    travel_speed: presentOrAbsent(
      facts.travelSpeedChecked,
      'This type of source measures travel speed.',
      facts.measuresTravelSpeed
        ? 'No travel speed reading arrived that could be checked.'
        : 'This type of source does not measure travel speed.',
    ),
  }
  return Object.entries(verdicts).map(([item, [state, detail]]) => ({
    item: item as EvidenceItem,
    state,
    detail,
  }))
}
