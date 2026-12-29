import { DemoDataset, ROUTES } from '@weld/contracts'
import pg from 'pg'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { dropDatabase } from './database.ts'
import { buildFixture, type Fixture } from './fixture.ts'
import { startApp } from './harness.ts'

const TEN_MINUTES_MS = 10 * 60_000

let fixture: Fixture

beforeAll(async () => {
  fixture = await buildFixture()
  // Samples come from the planner's statistics, which a new database does not have yet.
  await fixture.owner.query('ANALYZE weld_sample')
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})
afterAll(async () => {
  await fixture.close()
  await dropDatabase()
})

/** A new server for each test, because each server remembers its last answer. */
async function serve(environment: Record<string, string> = {}) {
  const harness = await startApp(environment)
  const request = () => harness.get(ROUTES.demoDataset)
  const read = async () => {
    const response = await request()
    expect(response.statusCode).toBe(200)
    return DemoDataset.parse(response.json())
  }
  return { request, read, close: () => harness.app.close() }
}

/** Counted from the fixture, which lists closed records only. */
function counts(slug: 'alpha' | 'beta', cells: number) {
  const welds = fixture.welds.filter((weld) => weld.tenant === slug)
  const flagged = welds.filter((weld) => weld.status !== 'in_window')
  return { slug, cells, welds: welds.length, flagged: flagged.length }
}

describe('GET /v1/demo-dataset', () => {
  it('AC13.1 counts each tenant without a token and leaves open records out', async () => {
    const server = await serve()
    const { rows } = await fixture.owner.query<{ samples: number }>(
      'SELECT count(*)::int AS samples FROM weld_sample',
    )
    expect(fixture.open.length).toBeGreaterThan(0)
    expect(await server.read()).toEqual({
      tenants: [counts('alpha', 3), counts('beta', 1)],
      samples: rows[0]?.samples,
    })
    await server.close()
  })

  it('AC13.1 answers from memory for ten minutes, then counts again', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const server = await serve()
    const before = await server.read()
    await fixture.owner.query(
      `INSERT INTO cell (tenant_id, name, site, source_class)
       SELECT id, 'Added later', 'Test site', 'pipe_cobot' FROM tenant WHERE slug = 'beta'`,
    )

    const query = vi.spyOn(pg.Client.prototype, 'query')
    vi.setSystemTime(Date.now() + TEN_MINUTES_MS - 1)
    expect(await server.read()).toEqual(before)
    expect(query).not.toHaveBeenCalled()

    vi.setSystemTime(Date.now() + 1)
    expect((await server.read()).tenants).toEqual([counts('alpha', 3), counts('beta', 2)])
    await server.close()
  })

  it('AC6.1 is absent when demo sign-in is off', async () => {
    const server = await serve({ DEMO_SIGN_IN: 'false' })
    expect((await server.request()).statusCode).toBe(404)
    await server.close()
  })
})
