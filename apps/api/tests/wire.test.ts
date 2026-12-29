import { randomUUID } from 'node:crypto'
import {
  FilterOptions,
  PatternReport,
  ROUTES,
  Session,
  type CheckStatus,
  type ClosePattern,
} from '@weld/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { dropDatabase } from './database.ts'
import { buildFixture, type Fixture, type FixtureCell } from './fixture.ts'
import { errorCode, startApp, walkQueue, type Harness } from './harness.ts'

const PLANTED = 'WB-7741'

let fixture: Fixture
let harness: Harness
let qa: string

type Welds = {
  cell: FixtureCell
  batch: string
  startedAt: string
  /** How many of each status. Those out of window start first and have a low voltage. */
  out?: number
  notVerifiable?: number
  inWindow?: number
}

/** Closed welds of one cell and one batch, one second apart. */
async function weld({ cell, batch, startedAt, out = 0, notVerifiable = 0, inWindow = 0 }: Welds) {
  const statuses: CheckStatus[] = [
    ...Array.from({ length: out }, () => 'out_of_window' as const),
    ...Array.from({ length: notVerifiable }, () => 'not_verifiable' as const),
    ...Array.from({ length: inWindow }, () => 'in_window' as const),
  ]
  await fixture.owner.query(
    `WITH added AS (
       INSERT INTO weld (tenant_id, cell_id, wps_id, weld_no, job, part, joint, pass, software_version, wire_batch,
                         started_at, duration_ms, closed_at, sample_interval_ms, check_status, check_scope,
                         longest_excursion_ms, severity, evaluation_no)
       SELECT c.tenant_id, c.id, p.id, $2 || i, 'J', 'P', 'J1', 1, '1.0.0', $3, $4::timestamptz + i * interval '1 second',
              10000, now(), 50, s.status, 'partial', 0,
              -- The oldest is the most severe, so the order of the queue is not that of time.
              CASE s.status WHEN 'out_of_window' THEN 1000 - i ELSE 0 END, 1
         FROM cell c
        CROSS JOIN LATERAL (SELECT min(id) AS id FROM wps WHERE tenant_id = c.tenant_id) p
        CROSS JOIN unnest($5::text[]) WITH ORDINALITY AS s(status, i)
        WHERE c.id = $1
       RETURNING id, tenant_id, check_status),
     evaluated AS (
       INSERT INTO weld_evaluation (tenant_id, weld_id, evaluation_no, rule_version, thresholds, windows,
                                    check_status, check_scope, longest_excursion_ms, samples_sha256)
       SELECT tenant_id, id, 1, 'r', '{}', '[]', check_status, 'partial', 0, 'x' FROM added
       RETURNING tenant_id, weld_id, check_status)
     INSERT INTO weld_check (tenant_id, weld_id, evaluation_no, parameter, status, reason)
     SELECT tenant_id, weld_id, 1, 'voltage', check_status,
            CASE check_status WHEN 'not_verifiable' THEN 'telemetry_gap' END
       FROM evaluated`,
    [cell.id, `${randomUUID().slice(0, 8)}-`, batch, startedAt, statuses],
  )
}

const alphaCells = () => [fixture.cells.robot, fixture.cells.sensor, fixture.cells.cobot]

/** Every cell uses both batches equally. The welds out of window are nearly all of the one batch. */
beforeAll(async () => {
  fixture = await buildFixture()
  harness = await startApp()
  qa = await harness.token('qa')
  for (const cell of alphaCells()) {
    await weld({ cell, batch: 'WB-6002', startedAt: '2026-11-10T06:00:00Z', out: 1, inWindow: 119 })
    await weld({ cell, batch: PLANTED, startedAt: '2026-11-10T08:00:00Z', out: 12, inWindow: 48 })
  }
  // Another shop uses the same number, and nothing about it stands out.
  await weld({ cell: fixture.cells.beta, batch: PLANTED, startedAt: '2026-11-12T08:00:00Z', inWindow: 5 })
})
afterAll(async () => {
  await harness.app.close()
  await fixture.close()
  await dropDatabase()
})

const report = async (token = qa) => PatternReport.parse((await harness.get(ROUTES.patterns, token)).json())
const low = async (token = qa) =>
  (await report(token)).patterns.filter(({ findings }) => findings.includes('voltage'))
const filters = async (token = qa) => FilterOptions.parse((await harness.get(ROUTES.filters, token)).json())

const post = (token: string, payload: object) =>
  harness.app.inject({
    method: 'POST',
    url: ROUTES.patternClosings,
    headers: { authorization: `Bearer ${token}` },
    payload,
  })

const closing = async (overrides: Partial<ClosePattern> = {}): Promise<ClosePattern> => ({
  status: 'out_of_window',
  factor: { dimension: 'wire', value: PLANTED },
  seenUntil: (await report()).newest ?? '',
  note: 'Spools of this batch taken off the cells',
  idempotencyKey: randomUUID(),
  ...overrides,
})

async function visitor(): Promise<string> {
  const response = await harness.app.inject({
    method: 'POST',
    url: ROUTES.demoSession,
    payload: { tenant: 'alpha', role: 'qa' },
  })
  return Session.parse(response.json()).accessToken
}

describe('wire batch', () => {
  it('AC16.1 AC16.8 names the batch that several cells share, and none of the cells', async () => {
    const found = await low()
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({
      status: 'out_of_window',
      factor: { dimension: 'wire', batch: PLANTED },
      findings: ['voltage'],
      flagged: 36,
      welds: 180,
      returned: null,
    })
    expect(found[0]?.cells.map(({ cell }) => cell.id).sort()).toEqual(alphaCells().map(({ id }) => id))
  })

  it('AC16.3 the filters of the link open exactly the welds the pattern counts', async () => {
    const [found] = await low()
    const link = `wire=${PLANTED}&status=out_of_window&finding=voltage&limit=25`
    const uids = await walkQueue(harness, qa, link)
    expect(uids).toHaveLength(found?.flagged ?? 0)
    expect(new Set(uids).size).toBe(uids.length)
    expect(await walkQueue(harness, qa, `wire=${PLANTED}&limit=100`)).toHaveLength(found?.welds ?? 0)
  })

  it('AC1.2 filters by wire batch, exactly', async () => {
    expect(await walkQueue(harness, qa, 'wire=WB-6002&limit=100')).toHaveLength(360)
    expect(await walkQueue(harness, qa, 'wire=WB-774&limit=100')).toEqual([])
    expect((await harness.get(`${ROUTES.welds}?wire=`, qa)).statusCode).toBe(400)
  })

  it('AC19.5 counts the batches compared, without the welds that have none', async () => {
    expect((await report()).compared.batches).toBe(2)
  })

  it('AC1.2 lists the batches by their newest weld, whatever its status', async () => {
    expect((await filters()).wireBatches).toEqual([PLANTED, 'WB-6002'])
    const cell = fixture.cells.robot
    const day = '2026-11-01'
    // Each is newer than the one before by its last weld alone.
    await weld({ cell, batch: 'WB-6005', startedAt: `${day}T08:00:00Z`, inWindow: 2 })
    await weld({ cell, batch: 'WB-6003', startedAt: `${day}T07:00:00Z`, inWindow: 1 })
    await weld({ cell, batch: 'WB-6003', startedAt: `${day}T09:00:00Z`, out: 2 })
    await weld({ cell, batch: 'WB-6004', startedAt: `${day}T06:00:00Z`, out: 1, inWindow: 1 })
    await weld({ cell, batch: 'WB-6004', startedAt: `${day}T10:00:00Z`, notVerifiable: 2 })
    expect((await filters()).wireBatches).toEqual([PLANTED, 'WB-6002', 'WB-6004', 'WB-6003', 'WB-6005'])
  })

  it('AC6.2 another shop sees, filters and closes only its own batches', async () => {
    const beta = await harness.token('qa', 'beta')
    expect((await filters(beta)).wireBatches).toEqual([PLANTED])
    expect((await report(beta)).patterns).toEqual([])
    expect(await walkQueue(harness, beta, `wire=${PLANTED}&limit=100`)).toHaveLength(5)
    expect(await walkQueue(harness, beta, 'wire=WB-6002&limit=100')).toEqual([])
    const foreign = await closing({
      factor: { dimension: 'wire', value: 'WB-6002' },
      seenUntil: '2026-01-01T00:00:00Z',
    })
    const refused = await post(beta, foreign)
    expect([refused.statusCode, errorCode(refused)]).toEqual([400, 'invalid_request'])
  })
})

describe('a fixed cause about wire', () => {
  it('AC17.1 refuses a batch nobody used, and a version given as a batch', async () => {
    for (const value of ['WB-0000', '1.0.0']) {
      const refused = await post(qa, await closing({ factor: { dimension: 'wire', value } }))
      expect([refused.statusCode, errorCode(refused)]).toEqual([400, 'invalid_request'])
    }
  })

  it('AC17.1 closes the batch, AC17.3 for this visitor alone, and AC17.2 is back when it returns', async () => {
    const mine = await visitor()
    const other = await visitor()
    const body = await closing()
    expect((await post(mine, body)).statusCode).toBe(201)
    expect((await post(mine, body)).statusCode).toBe(200)
    const audited = await fixture.owner.query<{ detail: unknown }>(
      "SELECT detail FROM audit_event WHERE action = 'pattern_closed'",
    )
    expect(audited.rows).toMatchObject([{ detail: { dimension: 'wire', value: PLANTED } }])

    expect(await low(mine)).toEqual([])
    expect((await report(mine)).closed).toMatchObject([
      { factor: { dimension: 'wire', batch: PLANTED }, weldsSince: 0, flaggedSince: 0, hasReturned: false },
    ])
    expect(await low(other)).toMatchObject([{ factor: { dimension: 'wire', batch: PLANTED } }])
    expect((await report(other)).closed).toEqual([])

    for (const cell of alphaCells()) {
      await weld({ cell, batch: PLANTED, startedAt: '2026-11-20T08:00:00Z', out: 10, inWindow: 30 })
    }
    expect(await low(mine)).toMatchObject([
      {
        factor: { dimension: 'wire', batch: PLANTED },
        flagged: 30,
        welds: 120,
        returned: { note: body.note },
      },
    ])
    expect((await report(mine)).closed).toMatchObject([
      { weldsSince: 120, flaggedSince: 30, hasReturned: true },
    ])
  })

  it('AC19.4 shows what was done about another batch, and not about a cell', async () => {
    const mine = await visitor()
    const seenUntil = '2026-09-15T00:00:00Z'
    const batch = await closing({
      factor: { dimension: 'wire', value: 'WB-6002' },
      seenUntil,
      note: 'Batch sent back',
    })
    const cell = await closing({
      factor: { dimension: 'cell', value: fixture.cells.robot.id },
      seenUntil,
      note: 'Contact tip replaced',
    })
    expect((await post(mine, batch)).statusCode).toBe(201)
    expect((await post(mine, cell)).statusCode).toBe(201)
    const [found] = await low(mine)
    expect(found?.fixedBefore).toMatchObject([
      { factor: { dimension: 'wire', batch: 'WB-6002' }, note: 'Batch sent back' },
    ])
  })
})
