import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { canonicalSamples, DEFAULT_RULE, evaluateWeld, type Sample } from '@weld/core'
import { generateWelds, PROFILE_PLAN, referenceData, toEvaluateInput } from '@weld/synth'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { handler } from '../../infra/src/ops.ts'
import { parseSeedArgs } from '../seed-cli.ts'
import { seed, type SeedReport } from '../seed.ts'
import { count, createTestDatabase, LOGINS, OWNER_URL, type TestDatabase } from './database.ts'

const NOW = new Date('2026-12-28T00:00:00Z')
const STATES = ['steady', 'tack', 'gap'] as const

/** The generator and the evaluator are built separately. Anything but a stub error must surface. */
function missingDependency(): string | null {
  try {
    const reference = referenceData()
    const first = generateWelds({ profile: 'ci', seed: 2026, now: NOW }).next()
    if (first.done) return null
    evaluateWeld(toEvaluateInput(first.value, reference, first.value.samples, DEFAULT_RULE))
    return null
  } catch (error) {
    if (error instanceof Error && error.message.includes('not implemented')) {
      return 'the generator (@weld/synth) or the evaluator (@weld/core) is not implemented yet'
    }
    throw error
  }
}

const missing = missingDependency()
if (missing) console.warn(`Skipping the end-to-end seed test: ${missing}`)

describe.skipIf(missing !== null)('seed({ profile: ci }) end to end', () => {
  let database: TestDatabase
  let report: SeedReport

  beforeAll(async () => {
    database = await createTestDatabase()
    report = await seed({ connectionString: OWNER_URL, profile: 'ci', now: NOW })
  })
  afterAll(async () => {
    vi.unstubAllEnvs()
    await database.drop()
  })

  it('AC1.7 the migration gives stored records the severity the rule gives', async () => {
    const sql = await readFile(new URL('../migrations/0012_queue_by_severity.sql', import.meta.url), 'utf8')
    const backfill = /^UPDATE weld w[^;]*;/m.exec(sql)?.[0]
    if (!backfill) throw new Error('The migration has no backfill')
    const severities = async () =>
      (await database.owner.query<{ severity: number }>('SELECT severity FROM weld ORDER BY id')).rows.map(
        (row) => row.severity,
      )
    const fromRule = await severities()
    expect(fromRule.filter((severity) => severity > 0).length).toBeGreaterThan(10)
    await database.owner.query('UPDATE weld SET severity = 0')
    await database.owner.query(backfill)
    const fromResults = await severities()
    // Results are stored with 32-bit precision, so a value half way can round to the other side.
    const furthest = fromRule.map((severity, index) => Math.abs(severity - (fromResults[index] ?? -1)))
    expect(Math.max(...furthest)).toBeLessThanOrEqual(1)
  })

  it('loads the whole profile and reports the rows it wrote', async () => {
    expect(report.welds).toBe(PROFILE_PLAN.ci.welds)
    expect(await count(database.owner, 'weld')).toBe(report.welds)
    expect(await count(database.owner, 'weld_sample')).toBe(report.samples)
    expect(await count(database.owner, 'weld_check')).toBe(report.checks)
    expect(await count(database.owner, 'weld_excursion')).toBe(report.excursions)
    expect(await count(database.owner, 'review')).toBe(report.reviews)
    // One more for the seeded closing of a pattern.
    expect(await count(database.owner, 'audit_event')).toBe(report.reviews + 1)
    expect(await count(database.owner, 'pattern_closing')).toBe(1)
    expect(await count(database.owner, 'weld_evaluation')).toBeGreaterThanOrEqual(report.welds)
    expect(await count(database.owner, 'weld WHERE closed_at IS NULL')).toBe(0)
  })

  it('AC4.5 some late records were decided before their late data and are open again', async () => {
    const reopened = 'weld WHERE revised_after_late_data AND needs_review AND review_evaluation_no = 1'
    expect(await count(database.owner, reopened)).toBeGreaterThan(0)
  })

  it('AC5.3 the stored digest matches the stored samples of every record that keeps them', async () => {
    const stored = await database.owner.query<
      Sample & { weld_id: string; code: number | null; digest: string }
    >(
      `SELECT s.weld_id, t_ms AS "tMs", current_a AS current, voltage_v AS voltage,
         wire_feed_mpm AS "wireFeedSpeed", travel_mm_s AS "travelSpeed", state AS code,
         e.samples_sha256 AS digest
       FROM weld w
       JOIN weld_evaluation e ON e.weld_id = w.id AND e.evaluation_no = w.evaluation_no
       JOIN weld_sample s ON s.weld_id = w.id AND s.recorded_on = w.recorded_on`,
    )
    const byWeld = new Map<string, { digest: string; samples: Sample[] }>()
    for (const { weld_id, code, digest, ...reading } of stored.rows) {
      const weld = byWeld.get(weld_id) ?? { digest, samples: [] }
      weld.samples.push({ ...reading, state: code === null ? null : (STATES[code] ?? null) })
      byWeld.set(weld_id, weld)
    }
    expect(byWeld.size).toBeGreaterThan(0)
    const different = [...byWeld].filter(
      ([, { digest, samples }]) =>
        createHash('sha256').update(canonicalSamples(samples)).digest('hex') !== digest,
    )
    expect(different).toEqual([])
  })

  it('stores the status the generator intends for every record', async () => {
    const stored = await database.owner.query<{ weld_no: string; slug: string; check_status: string }>(
      'SELECT w.weld_no, t.slug, w.check_status FROM weld w JOIN tenant t ON t.id = w.tenant_id',
    )
    const actual = new Map(stored.rows.map((row) => [`${row.slug}/${row.weld_no}`, row.check_status]))
    const different = [...generateWelds({ profile: 'ci', seed: 2026, now: NOW })]
      .filter((weld) => actual.get(`${weld.tenant}/${weld.weldNo}`) !== weld.expectedStatus)
      .map((weld) => `${weld.weldNo} ${weld.scenario}`)
    expect(different).toEqual([])
  })

  it('does nothing when the same slice is loaded again', async () => {
    const again = await seed({
      connectionString: OWNER_URL,
      profile: 'ci',
      now: NOW,
      range: { from: 0, to: 50 },
    })
    expect(again).toMatchObject({ welds: 0, samples: 0, checks: 0, excursions: 0, reviews: 0 })
    expect(await count(database.owner, 'weld')).toBe(report.welds)
  })

  it('the migrate step of a deployment brings changed names to a loaded database', async () => {
    const values = async (sql: string) =>
      (await database.owner.query<{ value: string }>(sql)).rows.map((row) => row.value).sort()
    const digestOfWelds = 'SELECT md5(string_agg(w::text, NULL ORDER BY id)) AS value FROM weld w'
    const welds = await values(digestOfWelds)
    await database.owner.query("UPDATE tenant SET name = 'Old name'")
    await database.owner.query("UPDATE wps SET description = 'Old description'")

    const [app, ingest] = LOGINS
    vi.stubEnv('DATABASE_URL', OWNER_URL)
    vi.stubEnv('APP_DB_USER', app.user)
    vi.stubEnv('APP_DB_PASSWORD', app.password)
    vi.stubEnv('INGEST_DB_USER', ingest.user)
    vi.stubEnv('INGEST_DB_PASSWORD', ingest.password)
    expect(await handler({ action: 'migrate' })).toEqual({ applied: [] })

    const { tenants, procedures } = referenceData()
    expect(await values('SELECT name AS value FROM tenant')).toEqual(tenants.map((row) => row.name).sort())
    expect(await values('SELECT description AS value FROM wps')).toEqual(
      procedures.map((row) => row.description).sort(),
    )
    expect(await values(digestOfWelds)).toEqual(welds)
  })
})

describe('seed command line', () => {
  const env = { DATABASE_URL: 'postgres://from-env' }

  it('takes the target from DATABASE_URL unless one is given', () => {
    expect(parseSeedArgs(['--profile', 'ci'], env)).toEqual({
      connectionString: 'postgres://from-env',
      profile: 'ci',
    })
    expect(parseSeedArgs(['--profile', 'ci', '--database-url', 'postgres://x'], env).connectionString).toBe(
      'postgres://x',
    )
  })

  it('reads the seed, the reference instant and a slice', () => {
    const args = ['--profile', 'dev', '--seed', '9', '--now', NOW.toISOString(), '--from', '100']
    expect(parseSeedArgs(args, env)).toMatchObject({
      seed: 9,
      now: NOW,
      range: { from: 100, to: PROFILE_PLAN.dev.welds },
    })
  })

  it.each([
    [['--profile', 'huge']],
    [['--profile', 'ci', '--seed', 'x']],
    [['--profile', 'ci', '--now', 'yesterday']],
    [['--profile', 'ci', '--from', '10', '--to', '10']],
    [['--profile', 'ci', '--to', String(PROFILE_PLAN.ci.welds + 1)]],
  ])('rejects %j', (args) => {
    expect(() => parseSeedArgs(args, env)).toThrow()
  })
})
