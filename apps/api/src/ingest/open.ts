import type { OpenRecord, RecordRef } from '@weld/contracts/ingest'
import pg from 'pg'
import type { CellPrincipal } from '../auth/tokens.ts'
import type { Transactions } from '../database.ts'
import { invalidRequest, recordConflict } from '../errors.ts'
import { cellId } from './lock.ts'

const DAY_MS = 86_400_000

/**
 * A record may be late by about a year and early by a day of clock error. Without a bound, a cell
 * could make the database create a partition for any month it names.
 */
const OLDEST_DAYS = 400

function assertPlausibleStart(startedAt: string): void {
  const age = Date.now() - Date.parse(startedAt)
  if (!(age <= OLDEST_DAYS * DAY_MS && age >= -DAY_MS)) {
    throw invalidRequest(`startedAt must lie within the last ${OLDEST_DAYS} days.`)
  }
}

/** Codes of two sessions creating the same partition at once. */
const PARTITION_RACE = new Set(['23505', '42P07'])

/** In its own transaction: creating a partition locks the sample table, which must not be held long. */
async function ensurePartition(database: Transactions, tenant: string, startedAt: string): Promise<void> {
  const month = new Date(startedAt).toISOString().slice(0, 10)
  const ensure = () =>
    database.withTenant(tenant, 'write', async (client) => {
      await client.query('SELECT ensure_sample_partition($1::date)', [month])
    })
  try {
    await ensure()
  } catch (error) {
    if (!(error instanceof pg.DatabaseError && PARTITION_RACE.has(error.code ?? ''))) throw error
    await ensure()
  }
}

async function procedureId(
  client: pg.PoolClient,
  procedure: OpenRecord['procedure'],
): Promise<number | null> {
  if (!procedure) return null
  const result = await client.query<{ id: number }>('SELECT id FROM wps WHERE code = $1 AND revision = $2', [
    procedure.code,
    procedure.revision,
  ])
  const id = result.rows[0]?.id
  if (id === undefined) throw invalidRequest('Unknown procedure revision.')
  return id
}

/** Opens a record. The weld number identifies it, so the call can be repeated (spec R7). */
export async function openRecord(
  database: Transactions,
  cell: CellPrincipal,
  body: OpenRecord,
): Promise<RecordRef> {
  assertPlausibleStart(body.startedAt)
  await ensurePartition(database, cell.tenant, body.startedAt)

  return database.withTenant(cell.tenant, 'write', async (client, tenant) => {
    const content = [
      await cellId(client, cell.cell),
      await procedureId(client, body.procedure),
      body.job,
      body.part,
      body.joint,
      body.pass,
      body.operator,
      body.softwareVersion,
      body.startedAt,
      body.sampleIntervalMs,
      body.video?.key ?? null,
      body.video?.offsetMs ?? null,
      body.wireBatch,
    ]
    // Two opens of one number at once: the second waits for the first and then inserts nothing.
    const inserted = await client.query<{ uid: string }>(
      `INSERT INTO weld (cell_id, wps_id, job, part, joint, pass, operator, software_version, started_at,
                         sample_interval_ms, video_key, video_offset_ms, wire_batch, weld_no, tenant_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
       ON CONFLICT (tenant_id, weld_no) DO NOTHING
       RETURNING uid`,
      [...content, body.weldNo, tenant.id],
    )
    const created = inserted.rows[0]
    if (created) return { uid: created.uid, created: true }

    const existing = await client.query<{ uid: string; same: boolean }>(
      `SELECT uid,
              (cell_id, wps_id, job, part, joint, pass, operator, software_version, started_at,
               sample_interval_ms, video_key, video_offset_ms, wire_batch)
              IS NOT DISTINCT FROM
              ($1::int, $2::int, $3::text, $4::text, $5::text, $6::smallint, $7::text, $8::text,
               $9::timestamptz, $10::smallint, $11::text, $12::int, $13::text) AS same
         FROM weld WHERE weld_no = $14`,
      [...content, body.weldNo],
    )
    const [weld] = existing.rows
    if (!weld?.same) throw recordConflict('This weld number is already used by a different record.')
    return { uid: weld.uid, created: false }
  })
}
