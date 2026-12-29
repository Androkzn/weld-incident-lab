import type {
  CheckStatus,
  Excursion,
  Parameter,
  ParameterCheck,
  ProcessWindow,
  Review,
  ReviewDecision,
  RuleThresholds,
  UnverifiedSpan,
  WeldDetail,
} from '@weld/contracts'
import type pg from 'pg'
import type { Principal } from '../auth/tokens.ts'
import { evidenceChecklist } from '../domain/evidence.ts'
import { visibleNote } from '../domain/notes.ts'
import { notFound } from '../errors.ts'
import { readStateSpans, samplesDigest, type SampleLocation } from './samples.ts'
import { PARAMETER_ORDER, WELD_COLUMNS, WELD_JOINS, toListItem, type WeldRow } from './weld-row.ts'

/** The digest of a record that holds no sample at all. */
const NO_SAMPLES = samplesDigest([])

/** Who is reading, and what that changes in what they see. */
export type ReadContext = { viewer: Principal; mediaBaseUrl: string; hideDemoNotes: boolean }

type DetailRow = WeldRow & {
  operator: string | null
  software_version: string
  wire_batch: string | null
  sample_interval_ms: number
  video_offset_ms: number | null
  recorded_on: string
  parameters: Parameter[]
  has_state_timeline: boolean
}

type EvaluationRow = {
  evaluationNo: number
  ruleVersion: string
  thresholds: RuleThresholds
  windows: ProcessWindow[]
  status: CheckStatus
  samplesSha256: string
  computedAt: Date
}

type ReviewRow = {
  revision: number
  evaluation_no: number
  decision: ReviewDecision
  note: string
  reviewer: string
  reviewer_id: string
  created_at: Date
}

async function evaluationsOf(client: pg.PoolClient, weldId: string): Promise<EvaluationRow[]> {
  const result = await client.query<EvaluationRow>(
    `SELECT evaluation_no AS "evaluationNo", rule_version AS "ruleVersion", thresholds, windows,
            check_status AS status, samples_sha256 AS "samplesSha256", computed_at AS "computedAt"
       FROM weld_evaluation
      WHERE weld_id = $1
      ORDER BY evaluation_no`,
    [weldId],
  )
  return result.rows
}

async function checksOf(client: pg.PoolClient, row: DetailRow): Promise<ParameterCheck[]> {
  const result = await client.query<ParameterCheck>(
    `SELECT parameter, status, reason, coverage_pct AS "coveragePct", outside_pct AS "outsidePct",
            ticks_expected AS "ticksExpected", ticks_valid AS "ticksValid",
            conflict_count AS "conflictCount", longest_gap_ms AS "longestGapMs",
            excursion_count AS "excursionCount", longest_excursion_ms AS "longestExcursionMs",
            worst_deviation_pct AS "worstDeviationPct"
       FROM weld_check
      WHERE weld_id = $1 AND evaluation_no = $2
      ORDER BY ${PARAMETER_ORDER}`,
    [row.id, row.evaluation_no],
  )
  return result.rows
}

async function excursionsOf(client: pg.PoolClient, row: DetailRow): Promise<Excursion[]> {
  const result = await client.query<Excursion>(
    `SELECT parameter, state, start_ms AS "startMs", end_ms AS "endMs", direction,
            extreme_value AS extreme, limit_value AS "limit"
       FROM weld_excursion
      WHERE weld_id = $1 AND evaluation_no = $2
      ORDER BY start_ms, ${PARAMETER_ORDER}`,
    [row.id, row.evaluation_no],
  )
  return result.rows
}

async function unverifiedSpansOf(client: pg.PoolClient, row: DetailRow): Promise<UnverifiedSpan[]> {
  const result = await client.query<UnverifiedSpan>(
    `SELECT parameter, start_ms AS "startMs", end_ms AS "endMs", reason
       FROM weld_unverified_span
      WHERE weld_id = $1 AND evaluation_no = $2
      ORDER BY start_ms, ${PARAMETER_ORDER}`,
    [row.id, row.evaluation_no],
  )
  return result.rows
}

/** Oldest revision first, so the last entry is the decision in force (spec AC4.2). */
async function reviewsOf(client: pg.PoolClient, weldId: string): Promise<ReviewRow[]> {
  const result = await client.query<ReviewRow>(
    `SELECT revision, evaluation_no, decision, note, reviewer, reviewer_id, created_at
       FROM review WHERE weld_id = $1 ORDER BY revision`,
    [weldId],
  )
  return result.rows
}

function toReview(row: ReviewRow, context: ReadContext): Review {
  return {
    revision: row.revision,
    evaluationNo: row.evaluation_no,
    decision: row.decision,
    note: visibleNote(row.note, row.reviewer_id, context),
    reviewer: row.reviewer,
    createdAt: row.created_at.toISOString(),
  }
}

/**
 * The weld as the current tenant sees it. A weld of another tenant does not exist (spec AC6.2), and
 * neither does a record that is still being received (AC1.5).
 */
export async function weldDetail(
  client: pg.PoolClient,
  uid: string,
  context: ReadContext,
): Promise<{ location: SampleLocation; detail: WeldDetail }> {
  const found = await client.query<DetailRow>(
    `SELECT ${WELD_COLUMNS}, w.operator, w.software_version, w.wire_batch, w.sample_interval_ms,
            w.video_offset_ms, w.recorded_on::text, s.parameters, s.has_state_timeline
       FROM weld w ${WELD_JOINS}
       JOIN source_class s ON s.code = c.source_class
      WHERE w.uid = $1 AND w.closed_at IS NOT NULL`,
    [uid],
  )
  const row = found.rows[0]
  if (!row) throw notFound('Weld')

  const evaluations = await evaluationsOf(client, row.id)
  const current = evaluations.find((evaluation) => evaluation.evaluationNo === row.evaluation_no)
  if (!current) throw new Error(`Weld ${row.id} has no stored evaluation ${row.evaluation_no}`)
  const checks = await checksOf(client, row)
  const reviews = await reviewsOf(client, row.id)
  const stateSpans = row.has_state_timeline ? await readStateSpans(client, row.id) : null

  const detail: WeldDetail = {
    ...toListItem(row, checks, reviews.at(-1)),
    operator: row.operator,
    softwareVersion: row.software_version,
    wireBatch: row.wire_batch,
    sampleIntervalMs: row.sample_interval_ms,
    evaluation: {
      evaluationNo: current.evaluationNo,
      ruleVersion: current.ruleVersion,
      thresholds: current.thresholds,
      computedAt: current.computedAt.toISOString(),
      samplesSha256: current.samplesSha256,
    },
    evaluationHistory: evaluations.map((evaluation) => ({
      evaluationNo: evaluation.evaluationNo,
      ruleVersion: evaluation.ruleVersion,
      status: evaluation.status,
      computedAt: evaluation.computedAt.toISOString(),
    })),
    // D12: the limits as they were evaluated, not as the procedure reads today.
    windows: current.windows,
    checks,
    excursions: await excursionsOf(client, row),
    unverifiedSpans: await unverifiedSpansOf(client, row),
    stateSpans,
    evidence: evidenceChecklist({
      // Not asked of the checks: where every sample is a conflict, no tick is valid either.
      samplesArrived: current.samplesSha256 !== NO_SAMPLES,
      rawAvailable: row.raw_available,
      hasStateTimeline: row.has_state_timeline,
      stateTimelineArrived: stateSpans !== null && stateSpans.length > 0,
      hasVideo: row.video_key !== null,
      videoOffsetMs: row.video_offset_ms,
      hasProcedure: row.wps_id !== null,
      hasOperator: row.operator !== null,
      measuresTravelSpeed: row.parameters.includes('travel_speed'),
      travelSpeedChecked: checks.some((check) => check.parameter === 'travel_speed' && check.ticksValid > 0),
    }),
    video: row.video_key
      ? { url: `${context.mediaBaseUrl}/${row.video_key}`, offsetMs: row.video_offset_ms }
      : null,
    reviews: reviews.map((review) => toReview(review, context)),
  }
  return { location: { weldId: row.id, recordedOn: row.recorded_on }, detail }
}
