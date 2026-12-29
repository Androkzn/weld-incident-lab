import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { CreateReview } from '@weld/contracts'
import type pg from 'pg'
import { HttpError } from '../errors.ts'
import { createReview } from '../queries/reviews.ts'
import { words, type Proof } from './proof.ts'

type Weld = { id: string; uid: string; evaluationNo: number }

/** The oldest weld that was evaluated again: far down in the queue, so no visitor waits for its lock. */
async function quietWeld(client: pg.PoolClient): Promise<Weld> {
  const result = await client.query<Weld>(
    `SELECT id, uid, evaluation_no AS "evaluationNo"
       FROM weld
      WHERE closed_at IS NOT NULL AND evaluation_no > 1
      ORDER BY started_at
      LIMIT 1`,
  )
  const [weld] = result.rows
  if (!weld) throw new Error('This shop has no weld that was evaluated twice')
  return weld
}

type Traces = { decisions: number; auditEvents: number; decision: string | null; decidedOn: number | null }

/** Every place where a decision leaves a trace. */
async function tracesOf(client: pg.PoolClient, weld: Weld): Promise<Traces> {
  const result = await client.query<Traces>(
    `SELECT (SELECT count(*)::int FROM review WHERE weld_id = w.id) AS decisions,
            (SELECT count(*)::int FROM audit_event WHERE weld_id = w.id) AS "auditEvents",
            review_decision AS decision, review_evaluation_no AS "decidedOn"
       FROM weld w WHERE id = $1`,
    [weld.id],
  )
  const [traces] = result.rows
  if (!traces) throw new Error('The weld of the live check is gone')
  return traces
}

const decisionOn = (evaluationNo: number): CreateReview => ({
  decision: 'inspect',
  note: 'Live check',
  evaluationNo,
  idempotencyKey: `live-check-${randomUUID()}`,
})

/** AC4.3: a request that is repeated, for example after a lost answer, is one decision. */
export const repeatedDecision: Proof = async (client, { tenant, principal }) => {
  const weld = await quietWeld(client)
  const before = await tracesOf(client, weld)
  const body = decisionOn(weld.evaluationNo)
  const request = { tenantId: tenant.id, principal, uid: weld.uid, body }
  const first = await createReview(client, request)
  const second = await createReview(client, request)
  const after = await tracesOf(client, weld)

  const sent = 'One decision was sent twice with the same key.'
  const times = after.decisions - before.decisions
  const sameAnswer = isDeepStrictEqual(second.review, first.review)
  if (times === 1 && after.auditEvents === before.auditEvents + 1 && second.replayed && sameAnswer) {
    const recorded = `It was recorded once, as revision ${first.review.revision}`
    return { passed: true, observed: `${sent} ${recorded}, and both requests got the same answer.` }
  }
  const answers = `the answers were revision ${first.review.revision} and revision ${second.review.revision}`
  return { passed: false, observed: `${sent} It was recorded ${times} times, and ${answers}.` }
}

/** The code a decision was refused with; null when it was accepted. */
async function refusalOf(decision: Promise<unknown>): Promise<string | null> {
  try {
    await decision
    return null
  } catch (error) {
    if (error instanceof HttpError) return error.code
    throw error
  }
}

/** AC4.5: nobody decides on a result that has been replaced. */
export const outdatedDecision: Proof = async (client, { tenant, principal }) => {
  const weld = await quietWeld(client)
  const before = await tracesOf(client, weld)
  const body = decisionOn(weld.evaluationNo - 1)
  const request = { tenantId: tenant.id, principal, uid: weld.uid, body }
  const refusal = await refusalOf(createReview(client, request))
  const after = await tracesOf(client, weld)

  const decision = `A decision on evaluation ${body.evaluationNo}`
  const current = `evaluation ${weld.evaluationNo} is current`
  if (refusal === 'stale_evaluation' && isDeepStrictEqual(after, before)) {
    return { passed: true, observed: `${decision} was refused because ${current}. Nothing was recorded.` }
  }
  const answer = refusal ? `was refused with "${words(refusal)}"` : 'was accepted'
  const recorded = `Decisions recorded: ${after.decisions - before.decisions}`
  return { passed: false, observed: `${decision} ${answer}, and ${current}. ${recorded}.` }
}
