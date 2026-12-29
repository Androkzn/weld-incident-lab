import {
  severityLevel,
  type CellRef,
  type CheckScope,
  type CheckStatus,
  type NotVerifiableReason,
  type Parameter,
  type ParameterStatus,
  type ReviewDecision,
  type SourceClass,
  type WeldListItem,
  type WpsRef,
} from '@weld/contracts'

/** Columns shared by the queue and the detail, so one weld reads the same in both. */
export const WELD_COLUMNS = `
  w.id, w.uid, w.weld_no, w.started_at, w.duration_ms, w.job, w.part, w.joint, w.pass,
  w.urgency, w.check_status, w.check_scope, w.longest_excursion_ms, w.severity, w.evaluation_no,
  w.video_key, w.raw_available, w.revised_after_late_data,
  c.id AS cell_id, c.name AS cell_name, c.site AS cell_site, c.source_class,
  p.id AS wps_id, p.code AS wps_code, p.revision AS wps_revision, p.process AS wps_process`

export const WELD_JOINS = `
  JOIN cell c ON c.id = w.cell_id
  LEFT JOIN wps p ON p.id = w.wps_id`

/** Only closed records are read through this API, so duration_ms is always set. */
export type WeldRow = {
  id: string
  uid: string
  weld_no: string
  started_at: Date
  duration_ms: number
  job: string
  part: string
  joint: string
  pass: number
  urgency: number
  check_status: CheckStatus
  check_scope: CheckScope
  longest_excursion_ms: number
  severity: number
  evaluation_no: number
  video_key: string | null
  raw_available: boolean
  revised_after_late_data: boolean
  cell_id: number
  cell_name: string
  cell_site: string
  source_class: SourceClass
  wps_id: number | null
  wps_code: string | null
  wps_revision: number | null
  wps_process: string | null
}

export type CheckSummary = {
  parameter: Parameter
  status: ParameterStatus
  reason: NotVerifiableReason | null
  outsidePct: number | null
  worstDeviationPct: number | null
}

export type LatestReview = {
  decision: ReviewDecision
  reviewer: string
  created_at: Date
  evaluation_no: number
}

export function toCellRef(row: WeldRow): CellRef {
  return { id: row.cell_id, name: row.cell_name, site: row.cell_site, sourceClass: row.source_class }
}

export function toWpsRef(row: WeldRow): WpsRef | null {
  if (row.wps_id === null || row.wps_code === null) return null
  if (row.wps_revision === null || row.wps_process === null) return null
  return { id: row.wps_id, code: row.wps_code, revision: row.wps_revision, process: row.wps_process }
}

/** AC1.4: a row states why it is listed. `checks` are those of the latest evaluation, in parameter order. */
export function toListItem(
  row: WeldRow,
  checks: readonly CheckSummary[],
  review: LatestReview | undefined,
): WeldListItem {
  const flagged = checks.filter((check) => check.status === 'out_of_window')
  const notVerifiable = checks.flatMap(({ parameter, status, reason }) =>
    status === 'not_verifiable' && reason ? [{ parameter, reason }] : [],
  )
  const depths = flagged.flatMap(({ worstDeviationPct }) => worstDeviationPct ?? [])
  return {
    uid: row.uid,
    weldNo: row.weld_no,
    startedAt: row.started_at.toISOString(),
    durationMs: row.duration_ms,
    cell: toCellRef(row),
    procedure: toWpsRef(row),
    job: row.job,
    part: row.part,
    joint: row.joint,
    pass: row.pass,
    status: row.check_status,
    scope: row.check_scope,
    flagged: flagged.map((check) => check.parameter),
    notVerifiable,
    longestExcursionMs: row.longest_excursion_ms,
    maxOutsidePct: Math.max(0, ...checks.map((check) => check.outsidePct ?? 0)),
    worstDeviationPct: depths.length > 0 ? Math.max(...depths) : null,
    severity: severityLevel(row.severity),
    hasVideo: row.video_key !== null,
    rawAvailable: row.raw_available,
    revisedAfterLateData: row.revised_after_late_data,
    review: review
      ? {
          decision: review.decision,
          reviewer: review.reviewer,
          createdAt: review.created_at.toISOString(),
          // AC4.5: a decision covers the evaluation the reviewer saw.
          outdated: review.evaluation_no < row.evaluation_no,
        }
      : null,
  }
}

/** The order of the Parameter enum, as SQL. */
export const PARAMETER_ORDER = `array_position(ARRAY['current', 'voltage', 'wire_feed_speed', 'travel_speed'], parameter)`
