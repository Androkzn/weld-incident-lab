import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadRecords } from '../load.ts'
import { asTenant, createTestDatabase, type TestDatabase } from './database.ts'
import { FAKE_REFERENCE, fakeEvaluate, fakeWeld } from './fakes.ts'

/** AC6.5: each service login can do its own job and nothing of the other's. */

const DENIED = '42501'
const VIOLATES_CHECK = '23514'

let database: TestDatabase
let tenant: number
let other: number
let weld: string

beforeAll(async () => {
  database = await createTestDatabase()
  await loadRecords(database.owner, FAKE_REFERENCE, [fakeWeld(0), fakeWeld(1)], fakeEvaluate, { seed: 1 })
  const found = await database.owner.query<{ id: string; tenant_id: number }>(
    'SELECT id, tenant_id FROM weld ORDER BY weld_no',
  )
  weld = found.rows[0]?.id ?? '0'
  tenant = found.rows[0]?.tenant_id ?? 0
  other = found.rows[1]?.tenant_id ?? 0
})
afterAll(async () => database.drop())

const INSERT_REVIEW = `INSERT INTO review (tenant_id, weld_id, revision, evaluation_no, decision, reviewer,
    reviewer_id, idempotency_key, body_hash)
  VALUES ($1, $2, 1, 1, 'accept', 'QA', 'test:qa', 'test-key-0001', 'x')`
const INSERT_AUDIT = `INSERT INTO audit_event (tenant_id, actor, actor_id, role, action, weld_id)
  VALUES ($1, 'QA', 'test:qa', 'qa', 'test', $2)`
const DECIDE = "UPDATE weld SET review_decision = 'accept', review_evaluation_no = 1 WHERE id = $1"

const RECORD_TABLES = [
  'weld',
  'weld_sample',
  'weld_state_span',
  'weld_evaluation',
  'weld_check',
  'weld_excursion',
  'weld_unverified_span',
  'weld_margin',
]

const writes = (table: string): string[] => [
  `INSERT INTO ${table} DEFAULT VALUES`,
  `UPDATE ${table} SET tenant_id = tenant_id`,
  `DELETE FROM ${table}`,
  `TRUNCATE ${table}`,
]

async function updatableColumns(role: string): Promise<string[]> {
  const result = await database.owner.query<{ name: string }>(
    `SELECT attname AS name FROM pg_attribute WHERE attrelid = 'weld'::regclass AND attnum > 0
     AND NOT attisdropped AND has_column_privilege($1, 'weld', attname, 'UPDATE') ORDER BY 1`,
    [role],
  )
  return result.rows.map((row) => row.name)
}

describe('review service', () => {
  it('AC6.5 records a decision and its audit event, and updates the summary on the weld', async () => {
    await asTenant(database.app, tenant, async () => {
      expect((await database.app.query(INSERT_REVIEW, [tenant, weld])).rowCount).toBe(1)
      expect((await database.app.query(INSERT_AUDIT, [tenant, weld])).rowCount).toBe(1)
      expect((await database.app.query(DECIDE, [weld])).rowCount).toBe(1)
    })
  })

  it('AC6.5 cannot decide for a weld of another tenant', async () => {
    await asTenant(database.app, other, async () => {
      expect((await database.app.query(DECIDE, [weld])).rowCount).toBe(0)
    })
  })

  const forbidden = [
    ...[...RECORD_TABLES, 'weld_margin_day', 'wps_window'].flatMap(writes),
    "SELECT refresh_margin_days('{1}')",
    'UPDATE playbook_revision SET look = look',
    'DELETE FROM playbook_revision',
    "SELECT ensure_sample_partition('2027-01-01')",
  ]

  it.each(forbidden)('AC6.5 is refused %s', async (sql) => {
    await asTenant(database.app, tenant, async () => {
      await expect(database.app.query(sql)).rejects.toMatchObject({ code: DENIED })
    })
  })

  it('AC6.5 may change only the decision summary of a weld', async () => {
    expect(await updatableColumns('weld_app')).toEqual(['review_decision', 'review_evaluation_no'])
  })
})

describe('wire batch', () => {
  const close = (dimension: string) =>
    database.app.query(
      `INSERT INTO pattern_closing (tenant_id, status, dimension, value, seen_until, note, closed_by,
                                    closed_by_id, idempotency_key, body_hash)
       VALUES ($1, 'out_of_window', $2, 'WB-1', now(), 'Batch taken off', 'QA', 'test:qa', 'test-key-0002', 'x')`,
      [tenant, dimension],
    )

  it('AC16.8 the review service can close a pattern of a wire batch, and of no unknown kind', async () => {
    await asTenant(database.app, tenant, async () => {
      expect((await close('wire')).rowCount).toBe(1)
    })
    await asTenant(database.app, tenant, async () => {
      await expect(close('operator')).rejects.toMatchObject({ code: VIOLATES_CHECK })
    })
  })

  it('AC16.9 a weld may have no batch, but not an empty one', async () => {
    const setBatch = (batch: string | null) =>
      database.owner.query('UPDATE weld SET wire_batch = $1 WHERE id = $2', [batch, weld])
    await expect(setBatch('')).rejects.toMatchObject({ code: VIOLATES_CHECK })
    expect((await setBatch(null)).rowCount).toBe(1)
  })
})

describe('ingestion service', () => {
  it('AC6.5 writes a record, its results and an audit event, and closes it', async () => {
    await asTenant(database.ingest, tenant, async () => {
      const client = database.ingest
      await client.query("SELECT ensure_sample_partition('2027-01-01')")
      const added = await client.query<{ id: string }>(
        `INSERT INTO weld (tenant_id, cell_id, weld_no, job, part, joint, pass, software_version, wire_batch,
           started_at, sample_interval_ms)
         SELECT tenant_id, id, 'W-ingest', 'J', 'P', 'J1', 1, 'test', 'WB-1', '2027-01-02T00:00:00Z', 50
           FROM cell
         RETURNING id`,
      )
      const id = added.rows[0]?.id
      await client.query(
        `INSERT INTO weld_sample (tenant_id, recorded_on, weld_id, t_ms) VALUES ($1, '2027-01-02', $2, 0)`,
        [tenant, id],
      )
      await client.query(
        `INSERT INTO weld_state_span (tenant_id, weld_id, state, start_ms, end_ms) VALUES ($1, $2, 'steady', 0, 50)`,
        [tenant, id],
      )
      await client.query(
        `INSERT INTO weld_evaluation (tenant_id, weld_id, evaluation_no, rule_version, thresholds, windows,
           check_status, check_scope, longest_excursion_ms, samples_sha256)
         VALUES ($1, $2, 1, 'r', '{}', '[]', 'in_window', 'full', 0, 'x')`,
        [tenant, id],
      )
      await client.query(
        `INSERT INTO weld_check (tenant_id, weld_id, evaluation_no, parameter, status)
         VALUES ($1, $2, 1, 'current', 'in_window')`,
        [tenant, id],
      )
      await client.query(
        `INSERT INTO weld_excursion (tenant_id, weld_id, evaluation_no, parameter, state, start_ms, end_ms,
           direction, extreme_value, limit_value)
         VALUES ($1, $2, 1, 'current', 'steady', 0, 250, 'above', 2, 1)`,
        [tenant, id],
      )
      await client.query(
        `INSERT INTO weld_unverified_span (tenant_id, weld_id, evaluation_no, parameter, start_ms, end_ms, reason)
         VALUES ($1, $2, 1, 'current', 0, 0, 'telemetry_gap')`,
        [tenant, id],
      )
      await client.query(
        `INSERT INTO weld_margin (tenant_id, weld_id, evaluation_no, parameter, above_pct, below_pct)
         VALUES ($1, $2, 1, 'voltage', 40, 40)`,
        [tenant, id],
      )
      await client.query(INSERT_AUDIT, [tenant, id])
      const closed = await client.query(
        `UPDATE weld SET duration_ms = 1000, closed_at = now(), last_ingested_at = now(), evaluation_no = 1,
           check_status = 'in_window', check_scope = 'full', longest_excursion_ms = 0, severity = 0,
           revised_after_late_data = false
         WHERE id = $1`,
        [id],
      )
      expect(closed.rowCount).toBe(1)
    })
  })

  const forbidden = [
    INSERT_REVIEW.replace('$1, $2', '1, 1'),
    'SELECT * FROM review',
    ...writes('review'),
    "UPDATE weld SET review_decision = 'accept'",
    'UPDATE weld SET review_evaluation_no = 1',
    'DELETE FROM weld',
    'DELETE FROM audit_event',
    'UPDATE weld_check SET status = status',
    ...writes('wps_window'),
    'UPDATE weld_margin SET above_pct = 0',
    'UPDATE weld_margin_day SET above_pct = 0',
    'TRUNCATE weld_margin_day',
    ...writes('playbook_revision'),
  ]

  it.each(forbidden)('AC6.5 is refused %s', async (sql) => {
    await asTenant(database.ingest, tenant, async () => {
      await expect(database.ingest.query(sql)).rejects.toMatchObject({ code: DENIED })
    })
  })

  it('AC6.5 cannot touch the decision columns of a weld', async () => {
    const columns = await updatableColumns('weld_ingest')
    expect(columns).not.toContain('review_decision')
    expect(columns).not.toContain('review_evaluation_no')
  })
})
