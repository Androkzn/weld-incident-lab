import type { StateSpan } from '@weld/contracts'
import type { CloseRecord, RecordStatus } from '@weld/contracts/ingest'
import type pg from 'pg'
import { invalidRequest, recordConflict } from '../errors.ts'
import { readStateSpans } from '../queries/samples.ts'
import { appendEvaluation } from './evaluation.ts'
import type { LockedRecord } from './lock.ts'

/** The spans sorted by start, after checking that they describe this record. */
function validSpans(record: LockedRecord, body: CloseRecord): StateSpan[] {
  const spans = [...(body.stateSpans ?? [])].sort((a, b) => a.startMs - b.startMs)
  if (spans.length > 0 && !record.hasStateTimeline) {
    throw invalidRequest('This type of source reports no state timeline.')
  }
  const inSequence = spans.every(
    (span, index) =>
      span.startMs >= (spans[index - 1]?.endMs ?? 0) &&
      span.startMs < span.endMs &&
      span.endMs <= body.durationMs,
  )
  if (!inSequence) throw invalidRequest('State spans must lie inside the record and must not overlap.')
  return spans
}

const spanKey = (spans: readonly StateSpan[]) =>
  JSON.stringify(spans.map((span) => [span.state, span.startMs, span.endMs]))

/** A repeated close with the same content gets the answer again; different content is refused. */
async function repeatedClose(
  client: pg.PoolClient,
  record: LockedRecord,
  durationMs: number,
  spans: readonly StateSpan[],
): Promise<RecordStatus> {
  const held = await readStateSpans(client, record.id)
  if (record.durationMs !== durationMs || spanKey(held) !== spanKey(spans)) {
    throw recordConflict('This record was already closed with different content.')
  }
  const { uid, status, evaluationNo, revisedAfterLateData } = record
  return { uid, status, evaluationNo, revisedAfterLateData }
}

/** Closes and evaluates a record. The caller holds the lock on the weld row. */
export async function closeRecord(
  client: pg.PoolClient,
  record: LockedRecord,
  body: CloseRecord,
): Promise<RecordStatus> {
  const spans = validSpans(record, body)
  if (record.closed) return repeatedClose(client, record, body.durationMs, spans)

  await client.query(
    `INSERT INTO weld_state_span (tenant_id, weld_id, state, start_ms, end_ms)
     SELECT $1, $2, x.*
       FROM jsonb_to_recordset($3::jsonb) AS x(state text, "startMs" int, "endMs" int)`,
    [record.tenantId, record.id, JSON.stringify(spans)],
  )
  return appendEvaluation(client, record, { durationMs: body.durationMs, late: false })
}
