import type { CheckStatus, Parameter } from '@weld/contracts'
import type pg from 'pg'
import { notFound } from '../errors.ts'
import type { StoredRecord } from './evaluation.ts'

export type LockedRecord = StoredRecord & {
  closed: boolean
  durationMs: number | null
  status: CheckStatus
  rawAvailable: boolean
}

export async function cellId(client: pg.PoolClient, name: string): Promise<number> {
  const result = await client.query<{ id: number }>('SELECT id FROM cell WHERE name = $1', [name])
  const id = result.rows[0]?.id
  if (id === undefined) throw notFound('Cell')
  return id
}

/**
 * Locks the weld row, so that chunks, close and review decisions of one weld happen one at a time.
 * A record of another cell does not exist for this cell (spec AC7.3).
 */
export async function lockRecord(
  client: pg.PoolClient,
  target: { tenantId: number; uid: string; cell: string },
): Promise<LockedRecord> {
  const cell = await cellId(client, target.cell)
  // The row alone is locked: the ingestion role may not lock reference tables.
  const locked = await client.query<Omit<LockedRecord, 'tenantId' | 'measured' | 'hasStateTimeline'>>(
    `SELECT id, uid, recorded_on::text AS "recordedOn", wps_id AS "wpsId",
            sample_interval_ms AS "sampleIntervalMs", evaluation_no AS "evaluationNo",
            revised_after_late_data AS "revisedAfterLateData", closed_at IS NOT NULL AS closed,
            duration_ms AS "durationMs", check_status AS status, raw_available AS "rawAvailable"
       FROM weld
      WHERE uid = $1 AND cell_id = $2
        FOR UPDATE`,
    [target.uid, cell],
  )
  const weld = locked.rows[0]
  if (!weld) throw notFound('Weld')
  const source = await client.query<{ measured: Parameter[]; hasStateTimeline: boolean }>(
    `SELECT s.parameters AS measured, s.has_state_timeline AS "hasStateTimeline"
       FROM cell c JOIN source_class s ON s.code = c.source_class
      WHERE c.id = $1`,
    [cell],
  )
  const [sourceClass] = source.rows
  if (!sourceClass) throw new Error(`Cell ${cell} has no source class`)
  return { ...weld, ...sourceClass, tenantId: target.tenantId }
}
