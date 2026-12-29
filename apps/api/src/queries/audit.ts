import type { AuditEvent } from '@weld/contracts'
import type pg from 'pg'

export type AuditAction =
  'signed_in' | 'review_recorded' | 'pattern_closed' | 'playbook_edited' | 'evidence_exported'

export type Actor = { sub: string; name: string; role: string }

export async function recordAudit(
  client: pg.PoolClient,
  event: { tenantId: number; actor: Actor; action: AuditAction; weldId?: string; detail?: object },
): Promise<void> {
  // clock_timestamp(), not now(): a transaction that waited for a lock must not look older than the holder.
  await client.query(
    `INSERT INTO audit_event (tenant_id, actor, actor_id, role, action, weld_id, detail, at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, clock_timestamp())`,
    [
      event.tenantId,
      event.actor.name,
      event.actor.sub,
      event.actor.role,
      event.action,
      event.weldId ?? null,
      JSON.stringify(event.detail ?? {}),
    ],
  )
}

export async function weldAuditTrail(client: pg.PoolClient, weldId: string): Promise<AuditEvent[]> {
  const result = await client.query<{ actor: string; role: string; action: string; at: Date }>(
    'SELECT actor, role, action, at FROM audit_event WHERE weld_id = $1 ORDER BY at, id',
    [weldId],
  )
  return result.rows.map((row) => ({ ...row, at: row.at.toISOString() }))
}
