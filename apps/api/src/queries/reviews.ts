import { createHash } from 'node:crypto'
import type { CreateReview, Review, ReviewDecision } from '@weld/contracts'
import pg from 'pg'
import type { Principal } from '../auth/tokens.ts'
import { idempotencyConflict, invalidRequest, notFound, staleEvaluation } from '../errors.ts'
import { recordAudit } from './audit.ts'

type StoredReview = {
  revision: number
  evaluation_no: number
  decision: ReviewDecision
  note: string
  reviewer: string
  created_at: Date
  body_hash: string
}

const COLUMNS = 'revision, evaluation_no, decision, note, reviewer, created_at, body_hash'

const toReview = (row: StoredReview): Review => ({
  revision: row.revision,
  evaluationNo: row.evaluation_no,
  decision: row.decision,
  note: row.note,
  reviewer: row.reviewer,
  createdAt: row.created_at.toISOString(),
})

/** What makes two requests "the same" under one idempotency key (spec AC4.3). */
function requestHash(uid: string, reviewerId: string, body: CreateReview): string {
  return createHash('sha256')
    .update(JSON.stringify([uid.toLowerCase(), reviewerId, body.evaluationNo, body.decision, body.note]))
    .digest('hex')
}

/** Must run in a `write` transaction. `replayed` is true when the decision was already stored. */
export async function createReview(
  client: pg.PoolClient,
  input: { tenantId: number; principal: Principal; uid: string; body: CreateReview },
): Promise<{ review: Review; replayed: boolean }> {
  const { tenantId, principal, uid, body } = input

  // The row lock queues writers of one weld: revisions stay consecutive, and no re-evaluation by the
  // ingestion service can slip in between the check of the evaluation number and the insert.
  const locked = await client.query<{ id: string; evaluation_no: number }>(
    'SELECT id, evaluation_no FROM weld WHERE uid = $1 AND closed_at IS NOT NULL FOR UPDATE',
    [uid],
  )
  const weld = locked.rows[0]
  if (!weld) throw notFound('Weld')

  const hash = requestHash(uid, principal.sub, body)
  const earlier = await client.query<StoredReview>(
    `SELECT ${COLUMNS} FROM review WHERE idempotency_key = $1`,
    [body.idempotencyKey],
  )
  const stored = earlier.rows[0]
  if (stored) {
    if (stored.body_hash !== hash) throw idempotencyConflict()
    return { review: toReview(stored), replayed: true }
  }

  // AC4.5, after the replay check: a repeated request still gets its original answer.
  if (body.evaluationNo < weld.evaluation_no) throw staleEvaluation()
  if (body.evaluationNo > weld.evaluation_no) throw invalidRequest('This evaluation does not exist.')

  const inserted = await insertRevision(client, [
    tenantId,
    weld.id,
    body.evaluationNo,
    body.decision,
    body.note,
    principal.name,
    principal.sub,
    body.idempotencyKey,
    hash,
  ])
  await client.query('UPDATE weld SET review_decision = $2, review_evaluation_no = $3 WHERE id = $1', [
    weld.id,
    body.decision,
    body.evaluationNo,
  ])
  await recordAudit(client, {
    tenantId,
    actor: principal,
    action: 'review_recorded',
    weldId: weld.id,
    detail: { revision: inserted.revision, decision: inserted.decision, evaluationNo: body.evaluationNo },
  })
  return { review: toReview(inserted), replayed: false }
}

async function insertRevision(client: pg.PoolClient, values: unknown[]): Promise<StoredReview> {
  try {
    const result = await client.query<StoredReview>(
      `INSERT INTO review (tenant_id, weld_id, revision, evaluation_no, decision, note, reviewer,
                           reviewer_id, idempotency_key, body_hash, created_at)
       SELECT $1, $2, coalesce(max(revision), 0) + 1, $3, $4, $5, $6, $7, $8, $9, clock_timestamp()
         FROM review WHERE weld_id = $2
       RETURNING ${COLUMNS}`,
      values,
    )
    const [row] = result.rows
    if (!row) throw new Error('The review was not stored')
    return row
  } catch (error) {
    // The same key used for another weld at the same moment: the two requests hold different locks.
    if (error instanceof pg.DatabaseError && error.constraint === 'review_tenant_id_idempotency_key_key') {
      throw idempotencyConflict()
    }
    throw error
  }
}
