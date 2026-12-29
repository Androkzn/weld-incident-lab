import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { resetDemoReviews } from '../demo-reset.ts'
import { loadRecords } from '../load.ts'
import { asTenant, count, createTestDatabase, OWNER_URL, type TestDatabase } from './database.ts'
import { FAKE_REFERENCE, fakeEvaluate, fakeWeld } from './fakes.ts'

let database: TestDatabase

/** A decision the way the review service writes one, committed. */
async function decide(weldNo: string, revision: number, decision: string, actorId: string) {
  const found = await database.owner.query<{ id: string; tenant_id: number }>(
    'SELECT id, tenant_id FROM weld WHERE weld_no = $1',
    [weldNo],
  )
  const { id, tenant_id } = found.rows[0] ?? { id: '0', tenant_id: 0 }
  await database.owner.query(
    `INSERT INTO review (tenant_id, weld_id, revision, evaluation_no, decision, reviewer, reviewer_id,
       idempotency_key, body_hash) VALUES ($1, $2, $3, 1, $4, 'Visitor', $5, $6, 'x')`,
    [tenant_id, id, revision, decision, actorId, `${weldNo}-${revision}`],
  )
  await database.owner.query(
    `INSERT INTO audit_event (tenant_id, actor, actor_id, role, action, weld_id)
     VALUES ($1, 'Visitor', $2, 'qa', 'review_recorded', $3)`,
    [tenant_id, actorId, id],
  )
  await database.owner.query('UPDATE weld SET review_decision = $2, review_evaluation_no = 1 WHERE id = $1', [
    id,
    decision,
  ])
}

const summaries = async () =>
  (
    await database.owner.query<Record<string, unknown>>(
      'SELECT weld_no, review_decision, review_evaluation_no, needs_review FROM weld ORDER BY weld_no',
    )
  ).rows

beforeAll(async () => {
  database = await createTestDatabase()
  const seeded = fakeWeld(0, {
    reviews: [{ decision: 'needs_data', note: '', reviewer: 'qa.shift1', at: new Date('2026-11-02') }],
  })
  await loadRecords(database.owner, FAKE_REFERENCE, [seeded, fakeWeld(1)], fakeEvaluate, { seed: 1 })
  // One visitor changes a seeded decision, another decides an open weld.
  await decide('W-0', 2, 'accept', 'demo:visitor-1')
  await decide('W-1', 1, 'inspect', 'demo:visitor-2')
  for (const actorId of ['demo:visitor-1', 'seed:qa.shift1']) {
    await database.owner.query(
      `INSERT INTO pattern_closing (tenant_id, status, dimension, value, seen_until, note, closed_by,
         closed_by_id, idempotency_key, body_hash)
       SELECT id, 'out_of_window', 'cell', '1', now(), 'Tip replaced', 'QA', $1, $1, 'x'
         FROM tenant WHERE slug = 'alpha'`,
      [actorId],
    )
    await database.owner.query(
      `INSERT INTO playbook_revision (tenant_id, dimension, status, finding, steps, edited_by, edited_by_id)
       SELECT id, 'cell', 'out_of_window', 'current', '{Check the tip}', 'QA', $1
         FROM tenant WHERE slug = 'alpha'`,
      [actorId],
    )
  }
})
afterAll(async () => {
  vi.unstubAllEnvs()
  await database.drop()
})

describe('demo reset', () => {
  it.each(['', 'false', '1'])('refuses when DEMO_SIGN_IN is %j', async (value) => {
    vi.stubEnv('DEMO_SIGN_IN', value)
    await expect(resetDemoReviews(OWNER_URL)).rejects.toThrow('DEMO_SIGN_IN')
    expect(await count(database.owner, 'review')).toBe(3)
  })

  it('removes what visitors did and keeps the seeded decisions', async () => {
    vi.stubEnv('DEMO_SIGN_IN', 'true')
    expect(await resetDemoReviews(OWNER_URL)).toEqual({
      reviews: 2,
      auditEvents: 2,
      closings: 1,
      playbookRevisions: 1,
      welds: 2,
    })
    const reviews = await database.owner.query('SELECT reviewer_id, decision FROM review')
    expect(reviews.rows).toEqual([{ reviewer_id: 'seed:qa.shift1', decision: 'needs_data' }])
    expect(await count(database.owner, 'audit_event')).toBe(1)
    const kept = await database.owner.query(
      'SELECT closed_by_id AS id FROM pattern_closing UNION ALL SELECT edited_by_id FROM playbook_revision',
    )
    expect(kept.rows).toEqual([{ id: 'seed:qa.shift1' }, { id: 'seed:qa.shift1' }])
    expect(await summaries()).toEqual([
      { weld_no: 'W-0', review_decision: 'needs_data', review_evaluation_no: 1, needs_review: false },
      { weld_no: 'W-1', review_decision: null, review_evaluation_no: null, needs_review: true },
    ])
  })

  it('AC4.4 leaves the append-only triggers on, and can run again', async () => {
    await expect(database.owner.query('DELETE FROM review')).rejects.toThrow('review is append-only')
    await expect(database.owner.query('DELETE FROM audit_event')).rejects.toThrow('append-only')
    await expect(database.owner.query('DELETE FROM playbook_revision')).rejects.toThrow('append-only')
    expect(await resetDemoReviews(OWNER_URL)).toEqual({
      reviews: 0,
      auditEvents: 0,
      closings: 0,
      playbookRevisions: 0,
      welds: 0,
    })
  })

  it('cannot be run by a service login', async () => {
    await asTenant(database.app, 1, async () => {
      await expect(
        database.app.query('ALTER TABLE review DISABLE TRIGGER append_only'),
      ).rejects.toMatchObject({ code: '42501' })
    })
  })
})
