import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { setAppendOnly } from './append-only.ts'

export type DemoResetReport = {
  reviews: number
  auditEvents: number
  closings: number
  playbookRevisions: number
  /** Welds whose decision summary was recomputed. */
  welds: number
}

/** Token subjects of the demo sign-in. Seeded rows use `seed:`, so they are never matched. */
const DEMO_PREFIX = 'demo:'

const APPEND_ONLY = ['review', 'audit_event', 'pattern_closing', 'playbook_revision']

async function removeDemoRows(client: pg.ClientBase): Promise<DemoResetReport> {
  const reviews = await client.query<{ weld_id: string }>(
    'DELETE FROM review WHERE starts_with(reviewer_id, $1) RETURNING weld_id',
    [DEMO_PREFIX],
  )
  const closings = await client.query('DELETE FROM pattern_closing WHERE starts_with(closed_by_id, $1)', [
    DEMO_PREFIX,
  ])
  const revisions = await client.query('DELETE FROM playbook_revision WHERE starts_with(edited_by_id, $1)', [
    DEMO_PREFIX,
  ])
  const events = await client.query('DELETE FROM audit_event WHERE starts_with(actor_id, $1)', [DEMO_PREFIX])
  const weldIds = [...new Set(reviews.rows.map((row) => row.weld_id))]
  // The summary on the weld goes back to the latest remaining decision, or to none.
  await client.query(
    `UPDATE weld w SET (review_decision, review_evaluation_no) =
       (SELECT r.decision, r.evaluation_no FROM review r WHERE r.weld_id = w.id
        ORDER BY r.revision DESC LIMIT 1)
     WHERE w.id = ANY($1::bigint[])`,
    [weldIds],
  )
  // A sub-select without a row sets both columns to NULL, which is what "no decision" is.
  return {
    reviews: reviews.rowCount ?? 0,
    auditEvents: events.rowCount ?? 0,
    closings: closings.rowCount ?? 0,
    playbookRevisions: revisions.rowCount ?? 0,
    welds: weldIds.length,
  }
}

/**
 * Undoes what visitors of the public demo did: their decisions, closings, playbook edits and audit events.
 * It removes append-only rows, so it needs the schema owner and DEMO_SIGN_IN=true. The triggers are
 * off inside one transaction only, whose table locks keep every other writer out until they are back.
 */
export async function resetDemoReviews(connectionString: string): Promise<DemoResetReport> {
  if (process.env.DEMO_SIGN_IN !== 'true') {
    throw new Error('Refusing to remove decisions: DEMO_SIGN_IN is not "true", so this is not a demo')
  }
  const client = new pg.Client({ connectionString })
  await client.connect()
  try {
    await client.query('BEGIN')
    try {
      await client.query("SET LOCAL lock_timeout = '10s'")
      await setAppendOnly(client, 'DISABLE', APPEND_ONLY)
      const report = await removeDemoRows(client)
      await setAppendOnly(client, 'ENABLE', APPEND_ONLY)
      await client.query('COMMIT')
      return report
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    }
  } finally {
    await client.end()
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set')
  console.log(JSON.stringify(await resetDemoReviews(url)))
}
