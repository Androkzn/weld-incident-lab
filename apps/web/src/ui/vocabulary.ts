import type {
  CheckScope,
  EvidenceItem,
  EvidenceState,
  NotVerifiableReason,
  Parameter,
  ParameterStatus,
  ReviewDecision,
  Role,
  SourceClass,
  WeldState,
} from '@weld/contracts'

/**
 * Every word the interface shows for a domain term lives here, so the product speaks one language.
 * Wording follows docs/spec.md. "In window" is the absence of a finding, never a verdict (D11):
 * no label here may say good, pass, OK, bad or fail.
 */

export const STATUS_LABEL: Record<ParameterStatus, string> = {
  out_of_window: 'Out of window',
  not_verifiable: 'Not verifiable',
  in_window: 'In window',
  not_in_scope: 'Not measured',
}

export const STATUS_MEANING: Record<ParameterStatus, string> = {
  out_of_window: 'A reading left the allowed range for long enough, or often enough, to count.',
  not_verifiable:
    'The record has gaps or contradictions, so nobody can say whether the readings stayed inside.',
  in_window: 'No reading left the allowed range for long enough to count. This is not a quality verdict.',
  not_in_scope: 'This source does not measure the parameter, so it was not checked.',
}

export const PARAMETER_LABEL: Record<Parameter, string> = {
  current: 'Current',
  voltage: 'Voltage',
  wire_feed_speed: 'Wire feed speed',
  travel_speed: 'Travel speed',
}

export const REASON_LABEL: Record<NotVerifiableReason, string> = {
  sampling_too_slow: 'Sampled too slowly',
  samples_after_end: 'Samples after the end',
  no_window_defined: 'No window defined',
  conflicting_samples: 'Conflicting samples',
  telemetry_gap: 'Telemetry gap',
  insufficient_coverage: 'Low coverage',
}

export const REASON_MEANING: Record<NotVerifiableReason, string> = {
  sampling_too_slow: 'Samples are further apart than the shortest excursion that counts.',
  samples_after_end: 'Samples exist after the declared end, so the declared duration is wrong.',
  no_window_defined: 'The procedure has no approved window for a state this weld was in.',
  conflicting_samples: 'Two different readings or states arrived for the same instant.',
  telemetry_gap: 'Samples are missing for long enough to hide an excursion.',
  insufficient_coverage: 'Too few valid samples to speak for the whole weld.',
}

export const STATE_LABEL: Record<WeldState, string> = {
  steady: 'Steady',
  tack: 'Tack crossing',
  gap: 'Gap bridging',
}

export const DECISION_LABEL: Record<ReviewDecision, string> = {
  inspect: 'Inspect',
  accept: 'Accept record',
  needs_data: 'Needs data',
}

export const DECISION_MEANING: Record<ReviewDecision, string> = {
  inspect: 'Send this weld for physical inspection.',
  accept: 'The record needs no further action. This does not certify the weld.',
  needs_data: 'Ask for the missing data before deciding.',
}

export const ROLE_LABEL: Record<Role, string> = {
  qa: 'Quality engineer',
  manager: 'Production manager',
  auditor: 'Auditor',
}

/** The question each role opens the product with. */
export const ROLE_QUESTION: Record<Role, string> = {
  qa: 'Which welds do I inspect today?',
  manager: 'Which cell needs attention?',
  auditor: 'Can I trust the record of this weld?',
}

export const SOURCE_CLASS_LABEL: Record<SourceClass, string> = {
  adaptive_robot: 'Adaptive robot cell',
  pipe_cobot: 'Pipe welding cobot',
  sensor_package: 'External sensor package',
}

export const SCOPE_LABEL: Record<CheckScope, string> = {
  full: 'All parameters checked',
  partial: 'Partial check',
}

export const EVIDENCE_LABEL: Record<EvidenceItem, string> = {
  telemetry: 'Raw telemetry',
  state_timeline: 'Controller state timeline',
  video: 'Weld-pool clip',
  clock_alignment: 'Camera and telemetry clocks',
  procedure: 'Procedure and windows',
  operator: 'Operator',
  travel_speed: 'Travel speed',
}

export const EVIDENCE_STATE_LABEL: Record<EvidenceState, string> = {
  present: 'Present',
  estimated: 'Estimated',
  absent: 'Absent',
  expired: 'Expired',
}

/** At the foot of every page. */
export const SYNTHETIC_NOTICE =
  'Independent project on real infrastructure. The weld records are generated, both shops are fictional, and no equipment vendor is involved.'

/** The one term the statuses are built on. The limits are those of a procedure in the data. */
export const WINDOW_MEANING =
  'A window is the range the welding procedure allows for a reading, for example 210 to 240 A.'
