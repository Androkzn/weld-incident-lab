import { createHash } from 'node:crypto'
import type pg from 'pg'
import { SHOWCASE } from '@weld/synth'
import { weldUid } from './uid.ts'

/** A cause that was fixed long before the planted wear (AC18.4), so its warning can show what helped then. */
const CLOSING = {
  tenant: 'northline',
  cell: 'C-01',
  status: 'out_of_window',
  dimension: 'cell',
  daysBeforeNewest: 160,
  note: 'Current had moved low. Contact tip and liner replaced, test piece welded and compared.',
  closedBy: 'qa.shift2',
  // Never `demo:`, so the nightly reset keeps it.
  closedById: 'seed:qa.shift2',
  idempotencyKey: 'seed:closing:northline:C-01',
} as const

/**
 * Adds the seeded closing and its audit event (AC17.3) once. Its time counts back from the newest generated
 * record and not from the newest one stored, which the simulator moves. Without that record nothing is added.
 */
export async function addSeededClosing(client: pg.ClientBase, seed: number): Promise<number> {
  const newest = SHOWCASE[0]
  if (!newest) return 0
  const bodyHash = createHash('sha256').update(JSON.stringify(CLOSING)).digest('hex')
  const result = await client.query(
    `WITH closing AS (
       INSERT INTO pattern_closing (tenant_id, status, dimension, value, seen_until, note, closed_by,
                                    closed_by_id, idempotency_key, body_hash, closed_at)
       SELECT w.tenant_id, $2, $3, c.id::text, w.started_at - make_interval(hours => 24 * $4), $5, $6, $7, $8,
              $9, w.started_at - make_interval(hours => 24 * $4)
         FROM weld w JOIN cell c ON c.tenant_id = w.tenant_id AND c.name = $10
        WHERE w.uid = $1
       ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
       RETURNING *)
     INSERT INTO audit_event (tenant_id, actor, actor_id, role, action, detail, at)
     SELECT tenant_id, closed_by, closed_by_id, 'qa', 'pattern_closed',
            jsonb_build_object('status', status, 'dimension', dimension, 'value', value::int, 'note', note,
                               'seenUntil', seen_until, 'synthetic', true), closed_at
       FROM closing`,
    [
      weldUid(seed, newest.tenant, newest.weldNo),
      CLOSING.status,
      CLOSING.dimension,
      CLOSING.daysBeforeNewest,
      CLOSING.note,
      CLOSING.closedBy,
      CLOSING.closedById,
      CLOSING.idempotencyKey,
      bodyHash,
      CLOSING.cell,
    ],
  )
  return result.rowCount ?? 0
}
