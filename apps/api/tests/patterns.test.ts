import { randomUUID } from 'node:crypto'
import { PatternReport, ROUTES, Session, WeldListPage, type ClosePattern } from '@weld/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { dropDatabase } from './database.ts'
import { buildFixture, type Fixture } from './fixture.ts'
import { errorCode, startApp, type Harness } from './harness.ts'

let fixture: Fixture
let harness: Harness
let qa: string

/** `count` closed welds of the sensor cell, one second apart. The first `out` have a low current. */
async function weld(prefix: string, startedAt: string, count: number, out: number): Promise<void> {
  await fixture.owner.query(
    `WITH added AS (
       INSERT INTO weld (tenant_id, cell_id, wps_id, weld_no, job, part, joint, pass, software_version, started_at,
                         duration_ms, closed_at, sample_interval_ms, check_status, check_scope,
                         longest_excursion_ms, severity, evaluation_no)
       SELECT c.tenant_id, c.id, $2, $3 || i, 'J', 'P', 'J1', 1, '1.0.0', $4::timestamptz + i * interval '1 second',
              10000, now(), 50, CASE WHEN i <= $6 THEN 'out_of_window' ELSE 'in_window' END, 'partial', 0, 0, 1
         FROM cell c, generate_series(1, $5::int) i WHERE c.id = $1
       RETURNING id, tenant_id, check_status),
     evaluated AS (
       INSERT INTO weld_evaluation (tenant_id, weld_id, evaluation_no, rule_version, thresholds, windows,
                                    check_status, check_scope, longest_excursion_ms, samples_sha256)
       SELECT tenant_id, id, 1, 'r', '{}', '[]', check_status, 'partial', 0, 'x' FROM added
       RETURNING tenant_id, weld_id, check_status)
     INSERT INTO weld_check (tenant_id, weld_id, evaluation_no, parameter, status)
     SELECT tenant_id, weld_id, 1, 'voltage', check_status FROM evaluated`,
    [fixture.cells.sensor.id, fixture.wps.a, prefix, startedAt, count, out],
  )
}

/** The fixture spreads its findings evenly; here the sensor cell gets low voltages on top. */
beforeAll(async () => {
  fixture = await buildFixture()
  harness = await startApp()
  qa = await harness.token('qa')
  await weld('P1-', '2026-11-10T08:00:00Z', 200, 60)
})
afterAll(async () => {
  await harness.app.close()
  await fixture.close()
  await dropDatabase()
})

const report = async (token = qa, query = '') =>
  PatternReport.parse((await harness.get(`${ROUTES.patterns}${query}`, token)).json())
const low = async (token = qa) => (await report(token)).patterns.find((p) => p.findings.includes('voltage'))

const post = (token: string, payload: object) =>
  harness.app.inject({
    method: 'POST',
    url: ROUTES.patternClosings,
    headers: { authorization: `Bearer ${token}` },
    payload,
  })

const closing = async (overrides: Partial<ClosePattern> = {}): Promise<ClosePattern> => ({
  status: 'out_of_window',
  factor: { dimension: 'cell', value: fixture.cells.sensor.id },
  seenUntil: (await report()).newest ?? '',
  note: 'Contact tip replaced',
  idempotencyKey: randomUUID(),
  ...overrides,
})

describe('patterns', () => {
  it('AC16.1 names the cell, and AC16.3 its link opens exactly the welds it counts', async () => {
    const found = await low()
    expect(found).toMatchObject({
      status: 'out_of_window',
      factor: { dimension: 'cell', cell: { id: fixture.cells.sensor.id } },
      findings: ['voltage'],
      flagged: 60,
      returned: null,
    })
    const query = `status=out_of_window&cellId=${fixture.cells.sensor.id}&finding=voltage&limit=100`
    const page = WeldListPage.parse((await harness.get(`${ROUTES.welds}?${query}`, qa)).json())
    expect(page.items).toHaveLength(60)
    expect(page.items.every((item) => item.flagged.includes('voltage'))).toBe(true)
  })

  it('AC1.2 filters by software version', async () => {
    const count = async (version: string) =>
      WeldListPage.parse((await harness.get(`${ROUTES.welds}?software=${version}&limit=100`, qa)).json())
        .items.length
    expect(await count('1.0.0')).toBe(100)
    expect(await count('9.9.9')).toBe(0)
  })

  it('AC16.4 counts the period it is asked for', async () => {
    const october = await report(qa, '?from=2026-10-01T00:00:00Z&to=2026-10-31T00:00:00Z')
    expect(october.patterns).toEqual([])
    expect(october.flagged).toBeGreaterThan(0)
  })

  it('AC19.5 says how many welds, cells, versions and procedures of the period were compared', async () => {
    const inOctober = fixture.welds.filter(
      ({ tenant, startedAt }) => tenant === 'alpha' && startedAt.startsWith('2026-10-'),
    )
    const october = await report(qa, '?from=2026-10-01T00:00:00Z&to=2026-10-31T00:00:00Z')
    expect(october.compared).toEqual({
      welds: inOctober.length,
      cells: 3,
      versions: 1,
      procedures: 2,
      batches: 0,
    })
    // One weld, and it has no linked procedure.
    const { startedAt } = fixture.special.bare
    const single = await report(qa, `?from=${startedAt}&to=${startedAt}`)
    expect(single.compared).toEqual({ welds: 1, cells: 1, versions: 1, procedures: 0, batches: 0 })
    const none = await report(qa, '?from=2020-01-01T00:00:00Z&to=2020-01-02T00:00:00Z')
    expect(none.compared).toEqual({ welds: 0, cells: 0, versions: 0, procedures: 0, batches: 0 })
  })

  it('AC6.2 shows and closes nothing of another shop', async () => {
    const beta = await harness.token('qa', 'beta')
    expect((await report(beta)).patterns).toEqual([])
    const refused = await post(beta, await closing({ seenUntil: '2026-01-01T00:00:00Z' }))
    expect(refused.statusCode).toBe(400)
  })
})

describe('fixed causes', () => {
  it.each(['manager', 'auditor'] as const)('AC17.1 a %s may not close', async (role) => {
    expect((await post(await harness.token(role), await closing())).statusCode).toBe(403)
  })

  it('AC17.1 refuses welds that are not there yet and a note without words', async () => {
    const early = await post(qa, await closing({ seenUntil: '2030-01-01T00:00:00Z' }))
    expect([early.statusCode, errorCode(early)]).toEqual([400, 'invalid_request'])
    expect((await post(qa, await closing({ note: '  ' }))).statusCode).toBe(400)
  })

  it('AC17.1 closes once, AC17.3 for this visitor alone, and AC17.2 is back when the fault returns', async () => {
    const waiting = (await report()).flagged
    const body = await closing()
    expect((await post(qa, body)).statusCode).toBe(201)
    expect((await post(qa, body)).statusCode).toBe(200)
    const reused = await post(qa, { ...body, note: 'Something else' })
    expect([reused.statusCode, errorCode(reused)]).toEqual([409, 'idempotency_conflict'])
    const stored = await fixture.owner.query('SELECT 1 FROM pattern_closing')
    const audited = await fixture.owner.query("SELECT 1 FROM audit_event WHERE action = 'pattern_closed'")
    expect([stored.rowCount, audited.rowCount]).toEqual([1, 1])

    expect(await low()).toBeUndefined()
    const after = await report()
    expect(after.flagged).toBeLessThanOrEqual(waiting - 60)
    expect(after.closed).toMatchObject([
      { note: 'Contact tip replaced', weldsSince: 0, flaggedSince: 0, hasReturned: false },
    ])

    // Someone else in the demo still has it open.
    const response = await harness.app.inject({
      method: 'POST',
      url: ROUTES.demoSession,
      payload: { tenant: 'alpha', role: 'qa' },
    })
    expect(await low(Session.parse(response.json()).accessToken)).toBeDefined()

    await weld('P2-', '2026-11-20T08:00:00Z', 100, 2)
    expect(await low()).toBeUndefined()
    expect((await report()).closed).toMatchObject([{ weldsSince: 100, flaggedSince: 2, hasReturned: false }])
    await weld('P3-', '2026-11-21T08:00:00Z', 100, 40)
    expect(await low()).toMatchObject({ flagged: 42, welds: 200, returned: { note: 'Contact tip replaced' } })
    expect((await report()).closed).toMatchObject([{ hasReturned: true }])
  })

  it('AC19.4 shows what was done about the same kind of pattern elsewhere, newest first', async () => {
    const response = await harness.app.inject({
      method: 'POST',
      url: ROUTES.demoSession,
      payload: { tenant: 'alpha', role: 'qa' },
    })
    const visitor = Session.parse(response.json()).accessToken
    const { robot, cobot } = fixture.cells
    const fixes: Partial<ClosePattern>[] = [
      { factor: { dimension: 'cell', value: robot.id }, note: 'Older fix' },
      { factor: { dimension: 'cell', value: cobot.id }, note: 'Newer fix' },
      { factor: { dimension: 'cell', value: robot.id }, status: 'not_verifiable', note: 'Another result' },
      { factor: { dimension: 'procedure', value: fixture.wps.b }, note: 'Another dimension' },
    ]
    // Before the welds of this pattern, so that they are still compared with those of the other cells.
    const seenUntil = '2026-09-15T00:00:00Z'
    for (const fix of fixes) {
      expect((await post(visitor, await closing({ seenUntil, ...fix }))).statusCode).toBe(201)
    }
    expect((await low(visitor))?.fixedBefore).toMatchObject([
      {
        factor: { dimension: 'cell', cell: { id: cobot.id } },
        note: 'Newer fix',
        closedBy: 'Quality engineer',
      },
      { factor: { dimension: 'cell', cell: { id: robot.id } }, note: 'Older fix' },
    ])
  })

  it('AC17.3 a visitor stays the same person in every role', async () => {
    const visitor = randomUUID()
    const enter = async (role: string) => {
      const response = await harness.app.inject({
        method: 'POST',
        url: ROUTES.demoSession,
        payload: { tenant: 'alpha', role, visitor },
      })
      return Session.parse(response.json()).accessToken
    }
    expect((await post(await enter('qa'), await closing({ note: 'Seen by the auditor' }))).statusCode).toBe(
      201,
    )
    expect((await report(await enter('auditor'))).closed[0]?.note).toBe('Seen by the auditor')
  })
})
