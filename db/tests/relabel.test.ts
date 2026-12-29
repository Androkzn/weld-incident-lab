import pg from 'pg'
import { generateWelds, isWorn, PLANTED_BATCH, PLANTED_VERSION, referenceData } from '@weld/synth'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { handler } from '../../infra/src/ops.ts'
import { setAppendOnly } from '../append-only.ts'
import { resetDemoReviews } from '../demo-reset.ts'
import { evaluatorFor } from '../evaluate.ts'
import { loadRecords } from '../load.ts'
import { migrate } from '../migrate.ts'
import { seed } from '../seed.ts'
import { asAdmin, count, LOGINS, ownerUrl } from './database.ts'

const LOADED_EARLIER = 'weld_db_test_relabel'
const FRESH = 'weld_db_test_relabel_fresh'
const NOW = new Date('2026-12-28T00:00:00Z')
const SEED = 2026
/** Another instant than that of the load on purpose: it must not matter. */
const EVENT = { action: 'relabel', profile: 'ci', seed: SEED, now: '2026-06-01T00:00:00Z' }
const NOTHING = { relabelled: 0, wireBatches: 0, margins: 0, worn: 0, closings: 0 }

const generated = [...generateWelds({ profile: 'ci', seed: SEED, now: NOW })]
const planted = generated.filter((weld) => weld.softwareVersion === PLANTED_VERSION)
const worn = generated.filter((weld) => isWorn('ci', weld))
const withWire = generated.filter((weld) => weld.wireBatch !== null)

let earlier: pg.Client
let fresh: pg.Client

async function openEmpty(name: string): Promise<pg.Client> {
  await asAdmin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
  await asAdmin(`CREATE DATABASE ${name}`)
  await migrate(ownerUrl(name), LOGINS)
  const client = new pg.Client({ connectionString: ownerUrl(name) })
  await client.connect()
  return client
}

/** The records as they were before the version, the wire batch, the margins, the wear and the fixed cause existed. */
async function loadEarlierState(client: pg.Client): Promise<void> {
  const reference = referenceData()
  const records = [...generateWelds({ profile: 'ci', seed: SEED, now: NOW, wear: false })].map((weld) => ({
    ...weld,
    softwareVersion: weld.softwareVersion === PLANTED_VERSION ? '4.2.1' : weld.softwareVersion,
    wireBatch: null,
  }))
  await loadRecords(client, reference, records, evaluatorFor(reference), { seed: SEED })
  await setAppendOnly(client, 'DISABLE', ['weld_margin'])
  await client.query('DELETE FROM weld_margin')
  await client.query('DELETE FROM weld_margin_day')
  await setAppendOnly(client, 'ENABLE', ['weld_margin'])
}

/** Every row of every table as text. The time a standard playbook text was loaded is the wall clock. */
async function contents(client: pg.Client): Promise<Record<string, string[]>> {
  const tables = await client.query<{ name: string }>(
    `SELECT relname AS name FROM pg_class
      WHERE relkind IN ('r', 'p') AND NOT relispartition AND relnamespace = 'public'::regnamespace
        AND relname <> 'schema_migration' ORDER BY 1`,
  )
  const found: Record<string, string[]> = {}
  for (const { name } of tables.rows) {
    const result = await client.query<{ row: string }>(
      `SELECT (to_jsonb(t) - 'edited_at')::text AS row FROM ${name} t ORDER BY 1`,
    )
    found[name] = result.rows.map(({ row }) => row)
  }
  return found
}

const differingTables = (a: Record<string, string[]>, b: Record<string, string[]>): string[] =>
  Object.keys(a).filter((table) => JSON.stringify(a[table]) !== JSON.stringify(b[table]))

beforeAll(async () => {
  fresh = await openEmpty(FRESH)
  await seed({ connectionString: ownerUrl(FRESH), profile: 'ci', seed: SEED, now: NOW })
  earlier = await openEmpty(LOADED_EARLIER)
  await loadEarlierState(earlier)
  vi.stubEnv('DATABASE_URL', ownerUrl(LOADED_EARLIER))
}, 60_000)
afterAll(async () => {
  vi.unstubAllEnvs()
  for (const client of [earlier, fresh]) await client.end()
  for (const name of [LOADED_EARLIER, FRESH]) await asAdmin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
})

describe('relabel', () => {
  it('AC18.4 brings a database loaded earlier to the data of a fresh one, table by table', async () => {
    const expected = await contents(fresh)
    expect(Object.keys(expected)).toContain('weld_margin')
    expect(planted.length).toBeGreaterThan(0)
    expect(worn.length).toBeGreaterThan(5)
    expect(differingTables(await contents(earlier), expected)).toEqual([
      'audit_event',
      'pattern_closing',
      'weld',
      'weld_evaluation',
      'weld_margin',
      'weld_margin_day',
      'weld_sample',
    ])

    const report = await handler(EVENT)
    expect(report).toEqual({
      relabelled: planted.length,
      wireBatches: withWire.length,
      worn: worn.length,
      margins: expect.any(Number) as number,
      closings: 1,
    })
    expect(differingTables(await contents(earlier), expected)).toEqual([])
    expect(await handler(EVENT)).toEqual(NOTHING)
  })

  it('AC16.8 gives every stored weld its wire batch, and a later run corrects only those that differ', async () => {
    expect(await count(earlier, 'weld WHERE wire_batch = $1', [PLANTED_BATCH])).toBeGreaterThan(0)
    expect(await count(earlier, 'weld WHERE wire_batch IS NULL')).toBe(generated.length - withWire.length)

    const [oldest] = withWire
    await earlier.query("UPDATE weld SET wire_batch = 'other' WHERE weld_no = $1", [oldest?.weldNo])
    expect(await handler(EVENT)).toEqual({ ...NOTHING, wireBatches: 1 })
    expect(await count(earlier, 'weld WHERE wire_batch = $1', [oldest?.wireBatch])).toBeGreaterThan(0)
    expect(differingTables(await contents(earlier), await contents(fresh))).toEqual([])
  })

  it('AC4.4 leaves the append-only triggers on', async () => {
    for (const table of ['weld_evaluation', 'weld_margin']) {
      await expect(earlier.query(`DELETE FROM ${table}`)).rejects.toThrow('is append-only')
    }
  })

  it('the nightly reset keeps the fixed cause', async () => {
    vi.stubEnv('DEMO_SIGN_IN', 'true')
    await resetDemoReviews(ownerUrl(LOADED_EARLIER))
    expect(differingTables(await contents(earlier), await contents(fresh))).toEqual([])
  })

  it('leaves a database alone that was loaded with another seed', async () => {
    const before = await contents(earlier)
    expect(await handler({ action: 'relabel', profile: 'ci', seed: 7 })).toEqual(NOTHING)
    expect(differingTables(await contents(earlier), before)).toEqual([])
  })

  it('leaves a worn record alone that has had another evaluation since', async () => {
    const weldNo = worn[0]?.weldNo
    await setAppendOnly(earlier, 'DISABLE', ['weld_evaluation'])
    await earlier.query(
      `UPDATE weld_evaluation SET samples_sha256 = 'other'
        WHERE weld_id = (SELECT id FROM weld WHERE weld_no = $1)`,
      [weldNo],
    )
    await setAppendOnly(earlier, 'ENABLE', ['weld_evaluation'])
    await earlier.query(
      `INSERT INTO weld_evaluation (tenant_id, weld_id, evaluation_no, rule_version, thresholds, windows,
         check_status, check_scope, longest_excursion_ms, samples_sha256)
       SELECT tenant_id, weld_id, 9, rule_version, thresholds, windows, check_status, check_scope,
              longest_excursion_ms, 'newer'
         FROM weld_evaluation WHERE weld_id = (SELECT id FROM weld WHERE weld_no = $1) LIMIT 1`,
      [weldNo],
    )
    await earlier.query('UPDATE weld SET evaluation_no = 9 WHERE weld_no = $1', [weldNo])
    const before = await contents(earlier)
    expect(await handler(EVENT)).toEqual(NOTHING)
    expect(differingTables(await contents(earlier), before)).toEqual([])
    expect(await count(earlier, `weld_evaluation WHERE samples_sha256 = 'other'`)).toBeGreaterThan(0)
  })
})

describe('the seeded fixed cause', () => {
  it('AC17.3 closes cell C-01 about 160 days before the newest record, with an audit event', async () => {
    const result = await fresh.query<Record<string, unknown>>(
      `SELECT p.status, p.dimension, c.name AS cell, p.closed_by, p.closed_by_id,
              round(extract(epoch FROM (SELECT max(started_at) FROM weld) - p.seen_until) / 86400)::int AS days,
              p.closed_at >= p.seen_until AS "isAfter",
              (SELECT count(*)::int FROM audit_event a
                WHERE a.action = 'pattern_closed' AND a.at = p.closed_at) AS events
         FROM pattern_closing p JOIN cell c ON c.id = p.value::int AND c.tenant_id = p.tenant_id`,
    )
    expect(result.rows).toEqual([
      {
        status: 'out_of_window',
        dimension: 'cell',
        cell: 'C-01',
        closed_by: 'qa.shift2',
        closed_by_id: 'seed:qa.shift2',
        days: 160,
        isAfter: true,
        events: 1,
      },
    ])
  })
})
