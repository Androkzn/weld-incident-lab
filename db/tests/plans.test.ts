import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadRecords } from '../load.ts'
import { planNodes, QUEUE_PAGE_SQL, WELD_SAMPLES_SQL } from '../plans.ts'
import { asTenant, createTestDatabase, type TestDatabase } from './database.ts'
import { FAKE_REFERENCE, fakeEvaluate, fakeWeld, sample } from './fakes.ts'

/** Enough rows that a sequential scan or a sort would cost more than the index. */
const WELDS = 6000

function* records() {
  for (let index = 0; index < WELDS; index += 1) {
    const startedAt = new Date(Date.UTC(2026, 8, 1) + index * 20 * 60_000)
    // One weld in 300 of this tenant matches the filters that have an index of their own.
    const rare = index % 600 === 0
    yield fakeWeld(index, {
      // Three months, so there is more than one partition to prune.
      startedAt,
      ...(rare && {
        procedure: null,
        wireBatch: 'WB-1',
        video: { key: 'clip.mp4', offsetMs: null },
        reviews: [
          {
            decision: 'accept' as const,
            note: '',
            reviewer: 'Test',
            at: new Date(startedAt.getTime() + 60_000),
          },
        ],
      }),
      samples: [sample(0, index % 7 === 0 ? 250 : 150), sample(50, 150), sample(100, 150), sample(150, 150)],
    })
  }
}

let database: TestDatabase
let tenantId: number
let weld: { id: string; recorded_on: string }

beforeAll(async () => {
  database = await createTestDatabase()
  await loadRecords(database.owner, FAKE_REFERENCE, records(), fakeEvaluate, { seed: 1 })
  const tenant = await database.owner.query<{ id: number }>("SELECT id FROM tenant WHERE slug = 'alpha'")
  tenantId = tenant.rows[0]?.id ?? 0
  const found = await database.owner.query<{ id: string; recorded_on: string }>(
    'SELECT id, recorded_on::text FROM weld WHERE tenant_id = $1 ORDER BY id LIMIT 1',
    [tenantId],
  )
  weld = found.rows[0] ?? { id: '0', recorded_on: '2026-09-01' }
})
afterAll(async () => database.drop())

const cursor = () => [tenantId, 1, 0, '2026-10-15T00:00:00Z', 1000]

describe.each(['owner', 'application'])('query plans as the %s', (who) => {
  const explain = (sql: string, values: unknown[]) =>
    who === 'owner'
      ? planNodes(database.owner, sql, values)
      : asTenant(database.app, tenantId, () => planNodes(database.app, sql, values))

  it('AC1.3 a queue page is an index scan on weld_queue without a Sort', async () => {
    const nodes = await explain(QUEUE_PAGE_SQL, cursor())
    // Index Only Scan when the page needs no column outside the index, which is the case for ids.
    const scan = nodes.find((node) => node['Index Name'] === 'weld_queue')
    expect(['Index Scan', 'Index Only Scan']).toContain(scan?.['Node Type'])
    expect(nodes.filter((node) => node['Node Type'].includes('Sort'))).toEqual([])
  })

  // Without these indexes a scan in queue order passes over every weld that does not match.
  it.each([
    ['reviewed', 'NOT needs_review', 'weld_queue_reviewed'],
    ['not linked to a procedure', 'wps_id IS NULL', 'weld_queue_unlinked'],
    ['has video', 'video_key IS NOT NULL', 'weld_queue_video'],
    ['one wire batch', "wire_batch = 'WB-1'", 'weld_queue_by_wire'],
  ])('AC1.3 the filter "%s" matches few welds and finds them through its own index', async (...row) => {
    const [, condition, index] = row
    const nodes = await explain(
      `SELECT * FROM weld WHERE tenant_id = $1 AND closed_at IS NOT NULL AND ${condition}
        ORDER BY urgency DESC, severity DESC, started_at DESC, id DESC LIMIT 51`,
      [tenantId],
    )
    expect(nodes.flatMap((node) => node['Index Name'] ?? [])).toEqual([index])
    expect(nodes.filter((node) => node['Node Type'] === 'Seq Scan')).toEqual([])
  })

  it('AC8.1 reading the samples of one weld touches exactly one partition', async () => {
    const nodes = await explain(WELD_SAMPLES_SQL, [tenantId, weld.recorded_on, weld.id])
    const relations = nodes.flatMap((node) => node['Relation Name'] ?? [])
    expect(relations).toEqual(['weld_sample_2026_09'])
  })
})
