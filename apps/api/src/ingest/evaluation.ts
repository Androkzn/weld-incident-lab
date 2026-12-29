import type { Parameter, ProcessWindow } from '@weld/contracts'
import type { RecordStatus } from '@weld/contracts/ingest'
import { DEFAULT_RULE, evaluateWeld, type Evaluation } from '@weld/core'
import type pg from 'pg'
import { readSamples, readStateSpans, samplesDigest } from '../queries/samples.ts'

export type StoredRecord = {
  tenantId: number
  id: string
  uid: string
  recordedOn: string
  wpsId: number | null
  sampleIntervalMs: number
  /** The number of the latest evaluation; 0 while the record has none. */
  evaluationNo: number
  revisedAfterLateData: boolean
  measured: Parameter[]
  hasStateTimeline: boolean
}

async function windowsOf(client: pg.PoolClient, wpsId: number | null): Promise<ProcessWindow[]> {
  if (wpsId === null) return []
  const result = await client.query<ProcessWindow>(
    `SELECT state, parameter, min_value AS min, max_value AS max
       FROM wps_window WHERE wps_id = $1
      ORDER BY array_position(ARRAY['steady', 'tack', 'gap'], state),
               array_position(ARRAY['current', 'voltage', 'wire_feed_speed', 'travel_speed'], parameter)`,
    [wpsId],
  )
  return result.rows
}

/** The child rows of an evaluation are written in one statement each, however many there are. */
async function storeResults(
  client: pg.PoolClient,
  record: StoredRecord,
  evaluationNo: number,
  result: Evaluation,
): Promise<void> {
  const key = [record.tenantId, record.id, evaluationNo]
  await client.query(
    `INSERT INTO weld_check (tenant_id, weld_id, evaluation_no, parameter, status, reason, coverage_pct,
                             outside_pct, ticks_expected, ticks_valid, conflict_count, longest_gap_ms,
                             excursion_count, longest_excursion_ms, worst_deviation_pct)
     SELECT $1, $2, $3, x.*
       FROM jsonb_to_recordset($4::jsonb) AS x(
              parameter text, status text, reason text, "coveragePct" real, "outsidePct" real,
              "ticksExpected" int, "ticksValid" int, "conflictCount" int, "longestGapMs" int,
              "excursionCount" int, "longestExcursionMs" int, "worstDeviationPct" real)`,
    [...key, JSON.stringify(result.checks)],
  )
  await client.query(
    `INSERT INTO weld_excursion (tenant_id, weld_id, evaluation_no, parameter, state, start_ms, end_ms,
                                 direction, extreme_value, limit_value)
     SELECT $1, $2, $3, x.*
       FROM jsonb_to_recordset($4::jsonb) AS x(
              parameter text, state text, "startMs" int, "endMs" int, direction text, extreme real,
              "limit" real)`,
    [...key, JSON.stringify(result.excursions)],
  )
  await client.query(
    `INSERT INTO weld_unverified_span (tenant_id, weld_id, evaluation_no, parameter, start_ms, end_ms, reason)
     SELECT $1, $2, $3, x.*
       FROM jsonb_to_recordset($4::jsonb) AS x(parameter text, "startMs" int, "endMs" int, reason text)`,
    [...key, JSON.stringify(result.unverifiedSpans)],
  )
  // D14: read by the early warning only, and never by anything that decides about a weld.
  await client.query(
    `INSERT INTO weld_margin (tenant_id, weld_id, evaluation_no, parameter, above_pct, below_pct)
     SELECT $1, $2, $3, x.*
       FROM jsonb_to_recordset($4::jsonb) AS x(parameter text, "abovePct" real, "belowPct" real)`,
    [...key, JSON.stringify(result.margins)],
  )
}

/**
 * Evaluates the stored samples and appends the result (AC2.9). The caller holds the lock on the weld
 * row. `late` marks a record that changed after it was closed (AC7.2).
 */
export async function appendEvaluation(
  client: pg.PoolClient,
  record: StoredRecord,
  options: { durationMs: number; late: boolean },
): Promise<RecordStatus> {
  const samples = await readSamples(client, { weldId: record.id, recordedOn: record.recordedOn })
  const windows = await windowsOf(client, record.wpsId)
  const result = evaluateWeld({
    durationMs: options.durationMs,
    sampleIntervalMs: record.sampleIntervalMs,
    // D4: a source without a state timeline is steady throughout, whatever its samples claim.
    samples: record.hasStateTimeline ? samples : samples.map((sample) => ({ ...sample, state: null })),
    windows,
    measured: record.measured,
    hasStateTimeline: record.hasStateTimeline,
    // Read back, not passed in: at close and after late data they are the ones the chart will draw.
    stateSpans: await readStateSpans(client, record.id),
    rule: DEFAULT_RULE,
  })
  const evaluationNo = record.evaluationNo + 1
  const revised = record.revisedAfterLateData || options.late

  // D12: the rule, the limits as they are now and a digest of exactly what was read.
  await client.query(
    `INSERT INTO weld_evaluation (tenant_id, weld_id, evaluation_no, rule_version, thresholds, windows,
                                  check_status, check_scope, longest_excursion_ms, samples_sha256, computed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, clock_timestamp())`,
    [
      record.tenantId,
      record.id,
      evaluationNo,
      DEFAULT_RULE.version,
      JSON.stringify(DEFAULT_RULE.thresholds),
      JSON.stringify(windows),
      result.status,
      result.scope,
      result.longestExcursionMs,
      samplesDigest(samples),
    ],
  )
  await storeResults(client, record, evaluationNo, result)
  await client.query(
    `UPDATE weld
        SET duration_ms = $2, closed_at = coalesce(closed_at, clock_timestamp()),
            last_ingested_at = clock_timestamp(), evaluation_no = $3, check_status = $4, check_scope = $5,
            longest_excursion_ms = $6, revised_after_late_data = $7, severity = $8
      WHERE id = $1`,
    [
      record.id,
      options.durationMs,
      evaluationNo,
      result.status,
      result.scope,
      result.longestExcursionMs,
      revised,
      result.severity,
    ],
  )
  // D14: after the weld row, because a day counts only the current evaluation of each weld.
  await client.query('SELECT refresh_margin_days(ARRAY[$1::bigint])', [record.id])
  return { uid: record.uid, status: result.status, evaluationNo, revisedAfterLateData: revised }
}
