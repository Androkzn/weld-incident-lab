import { FilterOptions, Summary, Totals, WeldListPage } from '@weld/contracts'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { dropDatabase } from './database.ts'
import { TIME_ZONE, buildFixture, queueOrder, type Fixture, type FixtureWeld } from './fixture.ts'
import { startApp, walkQueue, type Harness, errorCode } from './harness.ts'

let fixture: Fixture
let harness: Harness
let qa: string

beforeAll(async () => {
  fixture = await buildFixture()
  harness = await startApp()
  qa = await harness.token('qa')
})
afterAll(async () => {
  await harness.app.close()
  await fixture.close()
  await dropDatabase()
})

/** A decision counts only while it is about the current evaluation (AC4.5). */
const decided = (w: FixtureWeld) => w.reviewEvaluationNo === w.evaluationNo

/** The calendar day in the shop's zone. */
const localDay = (w: FixtureWeld) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(new Date(w.startedAt))

const alpha = () => fixture.welds.filter((weld) => weld.tenant === 'alpha')
const expected = (matches: (weld: FixtureWeld) => boolean) =>
  queueOrder(alpha().filter(matches)).map((weld) => weld.uid)

async function page(query: string) {
  const response = await harness.get(`/v1/welds?${query}`, qa)
  expect(response.statusCode).toBe(200)
  return WeldListPage.parse(response.json())
}

describe('review queue', () => {
  it('AC1.1 orders by status, then longest excursion, then newest', async () => {
    const result = await page('limit=100')
    expect(result.items.map((item) => item.uid)).toEqual(expected(() => true).slice(0, 100))
    expect(result.items[0]?.uid).toBe(fixture.special.revised.uid)
  })

  const filters: [string, () => string, (weld: FixtureWeld) => boolean][] = [
    ['one status', () => 'status=not_verifiable', (w) => w.status === 'not_verifiable'],
    ['two statuses', () => 'status=out_of_window,in_window', (w) => w.status !== 'not_verifiable'],
    [
      'a repeated status',
      () => 'status=out_of_window&status=in_window',
      (w) => w.status !== 'not_verifiable',
    ],
    ['cell', () => `cellId=${fixture.cells.sensor.id}`, (w) => w.cellId === fixture.cells.sensor.id],
    ['WPS', () => `wpsId=${fixture.wps.b}`, (w) => w.wpsId === fixture.wps.b],
    ['from', () => 'from=2026-10-03T00:00:00Z', (w) => w.startedAt >= '2026-10-03'],
    ['to', () => 'to=2026-10-02T23:59:59Z', (w) => w.startedAt < '2026-10-03'],
    ['reviewed', () => 'review=reviewed', decided],
    ['unreviewed', () => 'review=unreviewed', (w) => !decided(w)],
    ['job number', () => 'find=JOB-3', (w) => w.job === 'JOB-3'],
    ['weld number', () => 'find=%20W-1004%20', (w) => w.weldNo === 'W-1004'],
    ['with video', () => 'hasVideo=true', (w) => w.hasVideo],
    ['without video', () => 'hasVideo=false', (w) => !w.hasVideo],
    ['partial scope', () => 'scope=partial', (w) => w.scope === 'partial'],
    ['a linked procedure', () => 'procedureLinked=true', (w) => w.wpsId !== null],
    ['no linked procedure', () => 'procedureLinked=false', (w) => w.wpsId === null],
  ]

  it.each(filters)('AC1.2 filters by %s across pages', async (_name, query, matches) => {
    const uids = await walkQueue(harness, qa, `${query()}&limit=7`)
    expect(uids.length).toBeGreaterThan(0)
    expect(uids).toEqual(expected(matches))
  })

  it('AC1.2 combines every filter', async () => {
    const query = [
      'status=out_of_window',
      `cellId=${fixture.cells.robot.id}`,
      `wpsId=${fixture.wps.a}`,
      'from=2026-10-01T00:00:00Z',
      'to=2026-10-04T23:00:00%2B00:00',
      'review=unreviewed',
      'hasVideo=true',
      'find=JOB-0',
      'limit=2',
    ].join('&')
    const matches = (w: FixtureWeld) =>
      w.status === 'out_of_window' &&
      w.cellId === fixture.cells.robot.id &&
      w.wpsId === fixture.wps.a &&
      w.startedAt < '2026-10-05' &&
      !decided(w) &&
      w.hasVideo &&
      w.job === 'JOB-0'
    expect(expected(matches).length).toBeGreaterThan(0)
    expect(await walkQueue(harness, qa, query)).toEqual(expected(matches))
  })

  it.each([1, 3, 50])(
    'AC1.3 walks every page of size %i without a repeat or a gap, across ties',
    async (limit) => {
      const uids = await walkQueue(harness, qa, `limit=${limit}`)
      expect(new Set(uids).size).toBe(uids.length)
      expect(uids).toEqual(expected(() => true))
    },
  )

  it('AC1.3 gives no cursor when the last page is exactly full', async () => {
    const total = alpha().filter((weld) => weld.hasVideo).length
    const result = await page(`hasVideo=true&limit=${total}`)
    expect(result.items).toHaveLength(total)
    expect(result.nextCursor).toBeNull()
  })

  it.each([
    'not-base64!',
    Buffer.from('{}').toString('base64url'),
    Buffer.from('[1,0,"2026-13-45T00:00:00Z","5"]').toString('base64url'),
    Buffer.from('[1,0,"2026-10-01T00:00:00Z","1 OR 1=1"]').toString('base64url'),
  ])('AC10.1 rejects the cursor %s', async (cursor) => {
    const response = await harness.get(`/v1/welds?cursor=${encodeURIComponent(cursor)}`, qa)
    expect(response.statusCode).toBe(400)
    expect(errorCode(response)).toBe('invalid_request')
  })

  it('AC1.5 does not list records still being received, under any filter', async () => {
    const uids = await walkQueue(harness, qa, 'limit=100')
    for (const record of fixture.open) {
      expect(uids).not.toContain(record.uid)
      expect((await page(`find=${record.weldNo}`)).items).toEqual([])
    }
  })

  it('AC4.5 marks a decision on an earlier evaluation as outdated and lists the weld as unreviewed', async () => {
    const outdated = alpha().filter((w) => w.review && !decided(w))
    expect(outdated.length).toBeGreaterThan(0)
    const unreviewed = await walkQueue(harness, qa, 'review=unreviewed&limit=100')
    const items = (await page('review=unreviewed&limit=100')).items
    for (const weld of outdated) expect(unreviewed).toContain(weld.uid)
    for (const item of items) expect(item.review?.outdated ?? true).toBe(true)
    for (const item of (await page('review=reviewed')).items) expect(item.review?.outdated).toBe(false)
  })

  it('AC1.4 each row states why it is listed', async () => {
    const result = await page('limit=100')
    for (const item of result.items) {
      if (item.status === 'out_of_window') expect(item.flagged).toEqual(['current'])
      else expect(item.flagged).toEqual([])
      expect(item.maxOutsidePct).toBe(item.status === 'out_of_window' ? 12.5 : 0)
      if (item.status === 'not_verifiable') {
        expect(item.notVerifiable).toEqual([{ parameter: 'voltage', reason: 'telemetry_gap' }])
      }
    }
    const reviewed = result.items.find((item) => item.review)
    expect(reviewed?.review).toMatchObject({ decision: 'accept', reviewer: 'Earlier reviewer' })
  })

  it('AC1.4 completes a page with the same number of statements whatever its size', async () => {
    // Counted at the driver: every statement of the API goes through it.
    const spy = vi.spyOn(pg.Client.prototype, 'query')
    const statements = async (limit: number) => {
      spy.mockClear()
      await page(`limit=${limit}`)
      return spy.mock.calls.length
    }
    try {
      // The first request also checks the database role, so it is not counted.
      await statements(2)
      expect(await statements(100)).toBe(await statements(2))
    } finally {
      spy.mockRestore()
    }
  })
})

describe('filters and summary', () => {
  it('AC0.2 a weld just after midnight UTC belongs to the previous day in the shop', async () => {
    // 2026-09-01T03:00Z is still 31 August in Edmonton.
    await fixture.owner.query(`UPDATE weld SET started_at = '2026-09-01T03:00:00Z' WHERE id = $1`, [
      fixture.special.expired.id,
    ])
    const summary = Summary.parse((await harness.get('/v1/summary?to=2026-09-02T00:00:00Z', qa)).json())
    expect(summary.byDay.map((day) => day.date)).toEqual(['2026-08-31'])
    await fixture.owner.query(`UPDATE weld SET started_at = $2 WHERE id = $1`, [
      fixture.special.expired.id,
      fixture.special.expired.startedAt,
    ])
  })

  it('AC11.2 the filter options carry the tenant data and the last ingestion time', async () => {
    const response = await harness.get('/v1/filters', qa)
    const options = FilterOptions.parse(response.json())
    expect(options.cells.map((cell) => cell.name)).toEqual(['Cell 1', 'Cell 2', 'Cell 3'])
    expect(options.procedures.map((wps) => `${wps.code}/${wps.revision}`)).toEqual(['WPS-A/1', 'WPS-B/2'])
    expect(options.range).toEqual({ from: '2026-09-01T10:00:00.000Z', to: '2026-11-04T12:00:00.000Z' })
    expect(options.lastIngestedAt).toBe('2026-11-30T12:00:00.000Z')
  })

  it('AC0.2 the summary counts by status, cell, procedure and day in the shop time zone', async () => {
    const response = await harness.get('/v1/summary', qa)
    const summary = Summary.parse(response.json())
    const count = (welds: FixtureWeld[]) => ({
      out_of_window: welds.filter((w) => w.status === 'out_of_window').length,
      not_verifiable: welds.filter((w) => w.status === 'not_verifiable').length,
      in_window: welds.filter((w) => w.status === 'in_window').length,
    })
    expect(summary.totals).toEqual(count(alpha()))
    expect(summary.awaitingReview).toBe(alpha().filter((w) => w.status !== 'in_window' && !decided(w)).length)
    expect(summary.partialScope).toBe(alpha().filter((w) => w.scope === 'partial').length)
    for (const entry of summary.byCell) {
      expect(entry.counts).toEqual(count(alpha().filter((w) => w.cellId === entry.cell.id)))
    }
    expect(summary.byCell).toHaveLength(3)
    for (const entry of summary.byProcedure) {
      expect(entry.counts).toEqual(count(alpha().filter((w) => w.wpsId === (entry.procedure?.id ?? null))))
    }
    expect(summary.byProcedure.map((entry) => entry.procedure?.code ?? null)).toEqual([
      'WPS-A',
      'WPS-B',
      null,
    ])
    const days = [...new Set(alpha().map(localDay))].sort()
    expect(summary.byDay.map((day) => day.date)).toEqual(days)
    for (const day of summary.byDay) {
      expect(day.counts).toEqual(count(alpha().filter((w) => localDay(w) === day.date)))
    }
  })

  it.each([
    ['all time', ''],
    ['a period', '?from=2026-10-02T00:00:00Z&to=2026-10-04T00:00:00Z'],
    ['a period without welds', '?from=2030-01-01T00:00:00Z'],
  ])('AC1.6 the totals of the queue are those of the summary: %s', async (_name, query) => {
    const summary = Summary.parse((await harness.get(`/v1/summary${query}`, qa)).json())
    const response = await harness.get(`/v1/totals${query}`, qa)
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual(
      Totals.parse({ totals: summary.totals, awaitingReview: summary.awaitingReview }),
    )
  })

  it('AC1.2 the summary respects a time range, including an empty one', async () => {
    const response = await harness.get('/v1/summary?from=2030-01-01T00:00:00Z', qa)
    expect(Summary.parse(response.json())).toMatchObject({
      from: '2030-01-01T00:00:00Z',
      to: null,
      totals: { out_of_window: 0, not_verifiable: 0, in_window: 0 },
      awaitingReview: 0,
      byCell: [],
      byProcedure: [],
      byDay: [],
    })
  })
})

describe('overload', () => {
  it('AC8.3 a request that gets no database connection in time is asked to come back', async () => {
    // One connection for everybody, held by a request that waits for a table somebody else has locked.
    const small = await startApp({ DB_POOL_MAX: '1' })
    const token = await small.token('qa')
    await fixture.owner.query('BEGIN')
    try {
      await fixture.owner.query('LOCK TABLE weld IN ACCESS EXCLUSIVE MODE')
      const served = small.get('/v1/totals', token).then((response) => response)
      await vi.waitFor(async () => {
        const waiting = await fixture.owner.query(
          `SELECT 1 FROM pg_locks WHERE relation = 'weld'::regclass AND NOT granted`,
        )
        expect(waiting.rowCount).toBe(1)
      })
      const refused = await small.get('/v1/welds', token)
      expect(refused.statusCode).toBe(503)
      expect(errorCode(refused)).toBe('overloaded')
      expect(refused.headers['retry-after']).toBe('2')
      await fixture.owner.query('ROLLBACK')
      expect((await served).statusCode).toBe(200)
      expect((await small.get('/v1/welds', token)).statusCode).toBe(200)
    } finally {
      await fixture.owner.query('ROLLBACK')
      await small.app.close()
    }
  }, 15_000)
})
