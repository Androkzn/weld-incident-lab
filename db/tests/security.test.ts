import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadRecords } from '../load.ts'
import { asTenant, count, createTestDatabase, type TestDatabase } from './database.ts'
import { FAKE_REFERENCE, fakeEvaluate, fakeWeld, sample } from './fakes.ts'

const APPEND_ONLY = [
  'wps_window',
  'weld_evaluation',
  'weld_check',
  'weld_excursion',
  'weld_unverified_span',
  'weld_margin',
  'review',
  'audit_event',
  'pattern_closing',
  'playbook_revision',
]
const TENANT_TABLES = [
  'cell',
  'wps',
  'wps_window',
  'weld',
  'weld_sample',
  'weld_state_span',
  'weld_evaluation',
  'weld_check',
  'weld_excursion',
  'weld_unverified_span',
  'weld_margin',
  'weld_margin_day',
  'review',
  'audit_event',
  'pattern_closing',
  'playbook_revision',
]
const DENIED = '42501'

let database: TestDatabase
let alpha: number
let beta: number
let weldOf: Map<number, string>

beforeAll(async () => {
  database = await createTestDatabase()
  // Both tenants need a row in every table, or "sees nothing of B" would be true by accident.
  const records = [0, 1, 2, 3].map((index) =>
    fakeWeld(index, {
      samples: [sample(0, 250), sample(50, 150), sample(100, null)],
      reviews: [{ decision: 'inspect', note: '', reviewer: 'QA', at: new Date('2026-11-02T10:00:00Z') }],
    }),
  )
  await loadRecords(database.owner, FAKE_REFERENCE, records, fakeEvaluate, { seed: 1 })
  const tenants = await database.owner.query<{ id: number; slug: string }>('SELECT id, slug FROM tenant')
  const idOf = (slug: string) => tenants.rows.find((row) => row.slug === slug)?.id ?? 0
  alpha = idOf('alpha')
  beta = idOf('beta')
  for (const tenant of [alpha, beta]) {
    await database.owner.query(
      `INSERT INTO pattern_closing (tenant_id, status, dimension, value, seen_until, note, closed_by,
         closed_by_id, idempotency_key, body_hash)
       VALUES ($1, 'out_of_window', 'cell', '1', now(), 'Tip replaced', 'QA', 'seed:QA', 'key', 'x')`,
      [tenant],
    )
    await database.owner.query(
      `INSERT INTO playbook_revision (tenant_id, dimension, status, look, steps, example, edited_by, edited_by_id)
       VALUES ($1, 'cell', 'out_of_window', 'The cell', '{Weld a test piece}', 'Tip replaced', 'QA', 'seed:QA')`,
      [tenant],
    )
  }
  const welds = await database.owner.query<{ tenant_id: number; id: string }>(
    'SELECT tenant_id, min(id)::text AS id FROM weld GROUP BY tenant_id',
  )
  weldOf = new Map(welds.rows.map((row) => [row.tenant_id, row.id]))
})
afterAll(async () => database.drop())

describe('append-only evidence', () => {
  it.each(APPEND_ONLY)('AC4.4 the owner cannot UPDATE, DELETE or TRUNCATE %s', async (table) => {
    const before = await count(database.owner, table)
    expect(before).toBeGreaterThan(0)
    for (const sql of [`UPDATE ${table} SET tenant_id = tenant_id`, `DELETE FROM ${table}`]) {
      await expect(database.owner.query(sql)).rejects.toThrow(`${table} is append-only`)
    }
    // A plain TRUNCATE of a referenced table already fails on the foreign keys, so CASCADE is tried too.
    await expect(database.owner.query(`TRUNCATE ${table}`)).rejects.toThrow()
    await expect(database.owner.query(`TRUNCATE ${table} CASCADE`)).rejects.toThrow('is append-only')
    expect(await count(database.owner, table)).toBe(before)
  })
})

describe('tenant isolation', () => {
  it('AC6.2 every table with a tenant_id has row-level security', async () => {
    const result = await database.owner.query<{ name: string; secured: boolean }>(
      `SELECT c.relname AS name, c.relrowsecurity AS secured FROM pg_class c
       JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id'
       WHERE c.relkind IN ('r', 'p') AND NOT c.relispartition AND c.relnamespace = 'public'::regnamespace`,
    )
    expect(result.rows.map((row) => row.name).sort()).toEqual([...TENANT_TABLES].sort())
    expect(result.rows.every((row) => row.secured)).toBe(true)
  })

  it.each(TENANT_TABLES)('AC6.2 with no tenant set %s returns no rows', async (table) => {
    expect(await count(database.owner, table)).toBeGreaterThan(0)
    expect(await count(database.app, table)).toBe(0)
  })

  it.each(TENANT_TABLES)('AC6.2 with tenant A set only the rows of A are visible in %s', async (table) => {
    const own = await count(database.owner, `${table} WHERE tenant_id = $1`, [alpha])
    expect(own).toBeGreaterThan(0)
    expect(await count(database.owner, `${table} WHERE tenant_id = $1`, [beta])).toBeGreaterThan(0)
    await asTenant(database.app, alpha, async () => {
      expect(await count(database.app, table)).toBe(own)
      expect(await count(database.app, `${table} WHERE tenant_id <> $1`, [alpha])).toBe(0)
    })
  })

  const insertReview = (tenantId: number, weldId: string | undefined) =>
    database.app.query(
      `INSERT INTO review (tenant_id, weld_id, revision, evaluation_no, decision, reviewer, reviewer_id,
         idempotency_key, body_hash)
       VALUES ($1, $2, 9, 1, 'accept', 'QA', 'test:qa', 'test-key-0001', 'x')`,
      [tenantId, weldId],
    )
  const insertAudit = (tenantId: number, weldId: string | undefined) =>
    database.app.query(
      `INSERT INTO audit_event (tenant_id, actor, actor_id, role, action, weld_id)
       VALUES ($1, 'QA', 'test:qa', 'qa', 'test', $2)`,
      [tenantId, weldId],
    )

  it('AC6.2 the application can write a review and an audit event for its own tenant', async () => {
    await asTenant(database.app, alpha, async () => {
      expect((await insertReview(alpha, weldOf.get(alpha))).rowCount).toBe(1)
      expect((await insertAudit(alpha, weldOf.get(alpha))).rowCount).toBe(1)
      // Sign-in events have no weld (AC6.4).
      expect((await insertAudit(alpha, undefined)).rowCount).toBe(1)
    })
  })

  it('AC6.2 writing a review or audit_event for tenant B while A is set is rejected', async () => {
    for (const insert of [insertReview, insertAudit]) {
      await asTenant(database.app, alpha, async () => {
        await expect(insert(beta, weldOf.get(beta))).rejects.toMatchObject({ code: DENIED })
      })
    }
  })

  it('AC6.2 a row of tenant A cannot point at a weld of tenant B', async () => {
    for (const insert of [insertReview, insertAudit]) {
      await asTenant(database.app, alpha, async () => {
        await expect(insert(alpha, weldOf.get(beta))).rejects.toMatchObject({ code: DENIED })
      })
    }
  })

  const insertPlaybook = (tenantId: number) =>
    database.app.query(
      `INSERT INTO playbook_revision (tenant_id, dimension, status, finding, steps, edited_by, edited_by_id)
       VALUES ($1, 'cell', 'out_of_window', 'current', '{Check the tip}', 'QA', 'test:qa')`,
      [tenantId],
    )

  it('AC6.2 AC19.2 a shop edits its own playbook and never that of another shop', async () => {
    await asTenant(database.app, alpha, async () => {
      expect((await insertPlaybook(alpha)).rowCount).toBe(1)
      await expect(insertPlaybook(beta)).rejects.toMatchObject({ code: DENIED })
    })
  })

  it('AC6.2 AC6.5 only ingestion writes margins, and only for its own tenant', async () => {
    const insertMargin = (tenantId: number) =>
      `INSERT INTO weld_margin (tenant_id, weld_id, evaluation_no, parameter, above_pct, below_pct)
       VALUES (${tenantId}, ${weldOf.get(tenantId)}, 1, 'travel_speed', 40, 40)`
    await asTenant(database.ingest, alpha, async () => {
      expect((await database.ingest.query(insertMargin(alpha))).rowCount).toBe(1)
      await expect(database.ingest.query(insertMargin(beta))).rejects.toMatchObject({ code: DENIED })
    })
    await asTenant(database.app, alpha, async () => {
      await expect(database.app.query(insertMargin(alpha))).rejects.toMatchObject({ code: DENIED })
    })
  })

  it('AC6.5 ingestion has no business with playbooks', async () => {
    await asTenant(database.ingest, alpha, async () => {
      await expect(database.ingest.query('SELECT 1 FROM playbook_revision')).rejects.toMatchObject({
        code: DENIED,
      })
    })
  })

  it.each([
    ['cell', 'cell_id'],
    ['wps', 'wps_id'],
  ])('AC6.2 a weld cannot point at the %s of another tenant', async (table, column) => {
    await expect(
      database.owner.query(
        `UPDATE weld SET ${column} = (SELECT min(id) FROM ${table} WHERE tenant_id = $1) WHERE tenant_id = $2`,
        [beta, alpha],
      ),
    ).rejects.toMatchObject({ code: '23503' })
  })

  it('AC6.2 a raw partition cannot be read directly, past the policy of the parent', async () => {
    await asTenant(database.app, alpha, async () => {
      await expect(database.app.query('SELECT * FROM weld_sample_2026_11')).rejects.toMatchObject({
        code: DENIED,
      })
    })
  })
})
