import { readFile } from 'node:fs/promises'
import { generateWelds, referenceData } from '@weld/synth'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadRecords } from '../load.ts'
import { evaluatorFor } from '../evaluate.ts'
import { asTenant, count, createTestDatabase, OWNER_URL, type TestDatabase } from './database.ts'

const ALL_DAYS = 'SELECT * FROM weld_margin_day ORDER BY tenant_id, day, cell_id, parameter'

let database: TestDatabase

beforeAll(async () => {
  database = await createTestDatabase()
  const reference = referenceData()
  const records = generateWelds({ profile: 'ci', seed: 7, now: new Date('2026-11-20T12:00:00Z') })
  await loadRecords(database.owner, reference, records, evaluatorFor(reference), { seed: 7 })
})
afterAll(() => database.drop())

const days = async (): Promise<unknown[]> => (await database.owner.query<object>(ALL_DAYS)).rows

/** Two welds in window of the same cell, in the last minute of a day of the shop and the first of the next. */
async function addWeld(client: pg.ClientBase, weldNo: string, startedAt: string, belowPct: number) {
  const added = await client.query<{ id: string }>(
    `INSERT INTO weld (tenant_id, cell_id, weld_no, job, part, joint, pass, software_version, started_at, duration_ms,
                       closed_at, sample_interval_ms, check_status, check_scope, longest_excursion_ms, severity,
                       evaluation_no)
     SELECT c.tenant_id, c.id, $1, 'J', 'P', 'J1', 1, '1.0.0', ($2::timestamp AT TIME ZONE t.time_zone), 1000,
            now(), 50, 'in_window', 'full', 0, 0, 1
       FROM cell c JOIN tenant t ON t.id = c.tenant_id WHERE t.slug = 'northline' AND c.name = 'R-01'
     RETURNING id`,
    [weldNo, startedAt],
  )
  const id = added.rows[0]?.id
  await client.query(
    `INSERT INTO weld_evaluation (tenant_id, weld_id, evaluation_no, rule_version, thresholds, windows,
                                  check_status, check_scope, longest_excursion_ms, samples_sha256)
     SELECT tenant_id, id, 1, 'r', '{}', '[]', 'in_window', 'full', 0, 'x' FROM weld WHERE id = $1`,
    [id],
  )
  await client.query(
    `INSERT INTO weld_margin (tenant_id, weld_id, evaluation_no, parameter, above_pct, below_pct)
     SELECT tenant_id, id, 1, 'current', 50, $2 FROM weld WHERE id = $1`,
    [id, belowPct],
  )
  await client.query('SELECT refresh_margin_days(ARRAY[$1::bigint])', [id])
}

const dayOf = async (date: string) =>
  (
    await database.owner.query<{ welds: number; cell_welds: number; below_pct: number }>(
      'SELECT welds, cell_welds, below_pct FROM weld_margin_day WHERE day = $1',
      [date],
    )
  ).rows

describe('margins by day', () => {
  it('AC18.1 the days of a load are those the migration counts for a database that is already loaded', async () => {
    const loaded = await days()
    expect(loaded.length).toBeGreaterThan(50)
    const migration = await readFile(new URL('../migrations/0018_margin_day.sql', import.meta.url), 'utf8')
    const backfill = migration.slice(migration.lastIndexOf('INSERT INTO weld_margin_day'))
    await database.owner.query('DELETE FROM weld_margin_day')
    await database.owner.query(backfill)
    expect(await days()).toEqual(loaded)
  })

  it('AC18.1 a day begins and ends at midnight of the shop', async () => {
    await addWeld(database.owner, 'EDGE-1', '2031-03-04 23:59:59.999999', 10)
    await addWeld(database.owner, 'EDGE-2', '2031-03-05 00:00:00', 30)
    expect(await dayOf('2031-03-04')).toEqual([{ welds: 1, cell_welds: 1, below_pct: 10 }])
    expect(await dayOf('2031-03-05')).toEqual([{ welds: 1, cell_welds: 1, below_pct: 30 }])
  })

  it('AC18.1 two welds of one day that close at the same moment are both counted', async () => {
    const other = new pg.Client({ connectionString: OWNER_URL })
    await other.connect()
    try {
      await database.owner.query('BEGIN')
      await addWeld(database.owner, 'SAME-1', '2031-04-01 10:00:00', 10)
      const second = addWeld(other, 'SAME-2', '2031-04-01 10:00:01', 20)
      // Long enough for the second to reach the day that the first still holds.
      await new Promise((resolve) => setTimeout(resolve, 200))
      await database.owner.query('COMMIT')
      await second
    } finally {
      await other.end()
    }
    expect(await dayOf('2031-04-01')).toEqual([{ welds: 2, cell_welds: 2, below_pct: 11 }])
  })

  it('AC6.2 the ingestion service counts only days of its own shop', async () => {
    const weld = await database.owner.query<{ id: string; tenant_id: number }>(
      `SELECT w.id, w.tenant_id FROM weld w JOIN weld_margin m ON m.weld_id = w.id LIMIT 1`,
    )
    const [row] = weld.rows
    const before = await days()
    const stranger = await database.owner.query<{ id: number }>('SELECT id FROM tenant WHERE id <> $1', [
      row?.tenant_id,
    ])
    await asTenant(database.ingest, stranger.rows[0]?.id ?? 0, async () => {
      await database.ingest.query('SELECT refresh_margin_days(ARRAY[$1::bigint])', [row?.id])
      expect(await count(database.ingest, 'weld_margin_day WHERE tenant_id = $1', [row?.tenant_id])).toBe(0)
    })
    await asTenant(database.ingest, row?.tenant_id ?? 0, () =>
      database.ingest.query('SELECT refresh_margin_days(ARRAY[$1::bigint])', [row?.id]),
    )
    expect(await days()).toEqual(before)
  })
})
