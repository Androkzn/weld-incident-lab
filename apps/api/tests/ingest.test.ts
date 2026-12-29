import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  ROUTES,
  Review,
  Signals,
  SignedEvidencePackage,
  Summary,
  WeldDetail,
  WeldListPage,
  type StateSpan,
  type WeldState,
} from '@weld/contracts'
import {
  CellSession,
  ChunkReceipt,
  INGEST_ROUTES,
  RecordRef,
  RecordStatus,
  type IngestSample,
} from '@weld/contracts/ingest'
import { SignJWT, compactVerify, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { HIDDEN_NOTE } from '../src/domain/notes.ts'
import { APP_URL, INGEST_URL, dropDatabase } from './database.ts'
import { buildFixture, type Fixture } from './fixture.ts'
import { errorCode, startApp, type Harness } from './harness.ts'

let fixture: Fixture
let harness: Harness
let qa: string
let cell: string

/** Yesterday, so that the start is always inside the accepted range. */
const STARTED_AT = new Date(Date.now() - 86_400_000).toISOString()

beforeAll(async () => {
  fixture = await buildFixture()
  harness = await startApp()
  qa = await harness.token('qa')
  cell = await cellToken()
  await addFullProcedure()
})
afterAll(async () => {
  await harness.app.close()
  await fixture.close()
  await dropDatabase()
})

/** A procedure with a window for every parameter in every state, so that a record can be in window. */
async function addFullProcedure(): Promise<void> {
  await fixture.owner.query(
    `WITH procedure AS (
       INSERT INTO wps (tenant_id, code, revision, process)
       SELECT id, 'WPS-FULL', 1, 'GMAW' FROM tenant WHERE slug = 'alpha'
       RETURNING id, tenant_id)
     INSERT INTO wps_window (wps_id, tenant_id, state, parameter, min_value, max_value)
     SELECT procedure.id, procedure.tenant_id, state, parameter, low, high
       FROM procedure,
            unnest(ARRAY['steady', 'tack', 'gap']) AS state,
            (VALUES ('current', 150, 210), ('voltage', 20, 25), ('wire_feed_speed', 7, 9),
                    ('travel_speed', 5, 7)) AS limits(parameter, low, high)`,
  )
}

async function cellToken(tenant = 'alpha', name = 'Cell 1', app: Harness = harness): Promise<string> {
  const response = await app.app.inject({
    method: 'POST',
    url: INGEST_ROUTES.cellSession,
    payload: { tenant, cell: name },
  })
  expect(response.statusCode).toBe(200)
  return CellSession.parse(response.json()).accessToken
}

function send(url: string, payload: object, token: string) {
  return harness.app.inject({
    method: 'POST',
    url,
    payload,
    headers: { authorization: `Bearer ${token}` },
  })
}

const record = (weldNo: string) => ({
  weldNo,
  procedure: { code: 'WPS-FULL', revision: 1 },
  job: 'JOB-INGEST',
  part: 'PART-9',
  joint: 'J2',
  pass: 1,
  operator: 'Synthetic operator',
  softwareVersion: '2.0.0',
  startedAt: STARTED_AT,
  sampleIntervalMs: 100,
  video: null,
})

const DURATION_MS = 4000
const span = (state: WeldState, startMs: number, endMs: number): StateSpan => ({ state, startMs, endMs })
const CLOSE = { durationMs: DURATION_MS, stateSpans: [span('steady', 0, DURATION_MS)] }

/** Every reading inside its window, except a current of 230 A between 2000 and 2400 ms when `spike`. */
function samples(options: { spike?: boolean; from?: number; to?: number } = {}): IngestSample[] {
  const { spike = false, from = 0, to = DURATION_MS } = options
  return Array.from({ length: DURATION_MS / 100 + 1 }, (_, index) => index * 100)
    .filter((tMs) => tMs >= from && tMs <= to)
    .map((tMs) => ({
      tMs,
      current: spike && tMs >= 2000 && tMs <= 2400 ? 230 : 180.3,
      voltage: 22.4,
      wireFeedSpeed: 8.1,
      travelSpeed: 6.2,
      state: 'steady',
    }))
}

/** One valid reading to build variations from. */
function firstSample(): IngestSample {
  const [first] = samples()
  if (!first) throw new Error('no samples')
  return first
}

async function open(weldNo: string, token = cell): Promise<string> {
  const response = await send(INGEST_ROUTES.open, record(weldNo), token)
  expect(response.statusCode).toBe(200)
  return RecordRef.parse(response.json()).uid
}

async function chunk(uid: string, list: IngestSample[], seq = 0) {
  const url = INGEST_ROUTES.chunks.replace(':uid', uid)
  const response = await send(url, { seq, samples: list }, cell)
  expect(response.statusCode).toBe(200)
  return ChunkReceipt.parse(response.json())
}

const closeUrl = (uid: string) => INGEST_ROUTES.close.replace(':uid', uid)

async function close(uid: string, stateSpans: StateSpan[] | null = CLOSE.stateSpans) {
  const response = await send(closeUrl(uid), { ...CLOSE, stateSpans }, cell)
  expect(response.statusCode).toBe(200)
  return RecordStatus.parse(response.json())
}

async function detail(uid: string, token = qa) {
  const response = await harness.get(`/v1/welds/${uid}`, token)
  expect(response.statusCode).toBe(200)
  return WeldDetail.parse(response.json())
}

async function queue(query: string) {
  return WeldListPage.parse((await harness.get(`${ROUTES.welds}?${query}`, qa)).json()).items
}

const review = (uid: string, body: object, token = qa) =>
  send(ROUTES.reviews.replace(':uid', uid), body, token)

async function exportPackage(uid: string, token = qa, app = harness) {
  const response = await app.get(ROUTES.evidencePackage.replace(':uid', uid), token)
  expect(response.statusCode).toBe(200)
  return SignedEvidencePackage.parse(response.json())
}

async function publishedKeys(app = harness) {
  const response = await app.get('/.well-known/jwks.json')
  const keys = z.object({ keys: z.array(z.record(z.string(), z.string())) }).parse(response.json())
  return createLocalJWKSet(keys)
}

describe('a record from cell to queue', () => {
  it('AC18.1 counts the day of a weld again when it closes and when late data arrives', async () => {
    const day = async () =>
      (
        await fixture.owner.query<{ parameter: string; welds: number; cell_welds: number; below: number }>(
          `SELECT d.parameter, d.welds, d.cell_welds, d.below_pct AS below
             FROM weld_margin_day d JOIN weld w ON w.tenant_id = d.tenant_id AND w.cell_id = d.cell_id
             JOIN tenant t ON t.id = w.tenant_id AND (w.started_at AT TIME ZONE t.time_zone)::date = d.day
            WHERE w.uid = $1 ORDER BY d.parameter`,
          [uid],
        )
      ).rows
    const uid = await open('E2E-MARGIN-DAY')
    const before = await day()
    await chunk(uid, samples({ to: 1900 }), 0)
    await chunk(uid, samples({ from: 2500 }), 1)
    // Not verifiable: no signal has a margin yet, so the day stays as it was.
    expect(await close(uid)).toMatchObject({ evaluationNo: 1 })
    expect(await day()).toEqual(before)

    await chunk(uid, samples({ from: 2000, to: 2400 }), 2)
    const after = await day()
    const weldsBefore = before.find(({ parameter }) => parameter === 'current')?.welds ?? 0
    expect(after.map(({ parameter }) => parameter)).toContain('current')
    expect(after.find(({ parameter }) => parameter === 'current')?.welds).toBe(weldsBefore + 1)
    expect(after[0]?.cell_welds).toBe((before[0]?.cell_welds ?? 0) + 1)
  })

  it('AC18.1 stores the margin of every signal in window, for each evaluation', async () => {
    const margins = async (uid: string) =>
      (
        await fixture.owner.query<{ evaluation_no: number; parameter: string; above: number; below: number }>(
          `SELECT m.evaluation_no, m.parameter, m.above_pct AS above, m.below_pct AS below
             FROM weld_margin m JOIN weld w ON w.id = m.weld_id AND w.tenant_id = m.tenant_id
            WHERE w.uid = $1 ORDER BY m.evaluation_no, m.parameter`,
          [uid],
        )
      ).rows
    const uid = await open('E2E-MARGIN')
    await chunk(uid, samples({ to: 1900 }), 0)
    await chunk(uid, samples({ from: 2500 }), 1)
    expect(await close(uid)).toMatchObject({ status: 'not_verifiable', evaluationNo: 1 })
    expect(await margins(uid)).toEqual([])

    await chunk(uid, samples({ from: 2000, to: 2400 }), 2)
    const stored = await margins(uid)
    expect(stored.map(({ evaluation_no, parameter }) => [evaluation_no, parameter])).toEqual([
      [2, 'current'],
      [2, 'travel_speed'],
      [2, 'voltage'],
      [2, 'wire_feed_speed'],
    ])
    // 180.3 A in a window from 150 to 210 A.
    expect(stored[0]?.above).toBeCloseTo(49.5, 1)
    expect(stored[0]?.below).toBeCloseTo(50.5, 1)

    const out = await open('E2E-MARGIN-OUT')
    await chunk(out, samples({ spike: true }))
    expect(await close(out)).toMatchObject({ status: 'out_of_window' })
    expect((await margins(out)).map(({ parameter }) => parameter)).toEqual([
      'travel_speed',
      'voltage',
      'wire_feed_speed',
    ])
  })

  it('AC7.2 is listed once closed, and late data reopens it after a decision', async () => {
    const uid = await open('E2E-001')
    expect(await queue('find=E2E-001')).toEqual([])
    expect((await harness.get(`/v1/welds/${uid}`, qa)).statusCode).toBe(404)

    // The readings from 2000 to 2400 ms are lost on the way.
    await chunk(uid, samples({ to: 1900 }), 0)
    await chunk(uid, samples({ from: 2500 }), 1)
    expect(await close(uid)).toMatchObject({ status: 'not_verifiable', evaluationNo: 1 })
    const [listed] = await queue('find=E2E-001&review=unreviewed')
    expect(listed).toMatchObject({ uid, status: 'not_verifiable', revisedAfterLateData: false })
    expect(listed?.notVerifiable[0]?.reason).toBe('telemetry_gap')
    const before = await detail(uid)
    expect(before.unverifiedSpans[0]).toEqual({
      parameter: 'current',
      startMs: 2000,
      endMs: 2400,
      reason: 'telemetry_gap',
    })

    const decision = { decision: 'accept', evaluationNo: 1, idempotencyKey: 'e2e-key-001' }
    const stored = await review(uid, decision)
    expect(stored.statusCode).toBe(201)
    expect(await queue('find=E2E-001&review=unreviewed')).toEqual([])

    const signals = async () => Signals.parse((await harness.get(`/v1/welds/${uid}/signals`, qa)).json())
    const incomplete = await signals()
    expect(incomplete.evaluationNo).toBe(1)

    const late = samples({ spike: true, from: 2000, to: 2400 })
    expect(await chunk(uid, late, 2)).toEqual({ stored: 5, repeated: 0, conflicting: 0, reevaluated: true })

    // AC4.5: a chart says which evaluation it belongs to.
    const complete = await signals()
    expect(complete.evaluationNo).toBe(2)
    expect(complete.series[0]?.t.length).toBeGreaterThan(incomplete.series[0]?.t.length ?? 0)

    const [reopened] = await queue('find=E2E-001&review=unreviewed')
    expect(reopened).toMatchObject({
      status: 'out_of_window',
      flagged: ['current'],
      longestExcursionMs: 400,
      revisedAfterLateData: true,
      review: { decision: 'accept', outdated: true },
    })
    expect(reopened?.maxOutsidePct).toBeGreaterThan(5)
    // 230 against a limit of 210, in a window 60 wide.
    expect(reopened?.worstDeviationPct).toBeCloseTo(33.33, 1)
    const after = await detail(uid)
    expect(after.evaluationHistory.map((entry) => [entry.evaluationNo, entry.status])).toEqual([
      [1, 'not_verifiable'],
      [2, 'out_of_window'],
    ])
    expect(after.excursions).toEqual([
      {
        parameter: 'current',
        state: 'steady',
        startMs: 2000,
        endMs: 2400,
        direction: 'above',
        extreme: 230,
        limit: 210,
      },
    ])
    expect(after.unverifiedSpans).toEqual([])
    expect(after.reviews[0]?.evaluationNo).toBe(1)
    expect(after.evaluation.samplesSha256).not.toBe(before.evaluation.samplesSha256)

    // AC4.5: the old screen cannot decide, the replay still answers, a new decision settles it.
    const stale = await review(uid, { ...decision, idempotencyKey: 'e2e-key-002' })
    expect([stale.statusCode, errorCode(stale)]).toEqual([409, 'stale_evaluation'])
    const replay = await review(uid, decision)
    expect(replay.statusCode).toBe(200)
    expect(Review.parse(replay.json())).toEqual(Review.parse(stored.json()))
    const next = { decision: 'inspect', evaluationNo: 2, idempotencyKey: 'e2e-key-003' }
    expect((await review(uid, next)).statusCode).toBe(201)
    expect((await queue('find=E2E-001&review=reviewed'))[0]?.review?.outdated).toBe(false)

    // A resend of the late chunk changes nothing.
    expect(await chunk(uid, late, 2)).toEqual({ stored: 0, repeated: 5, conflicting: 0, reevaluated: false })
    expect((await detail(uid)).evaluation.evaluationNo).toBe(2)
  })
})

describe('ingestion', () => {
  const rows = async (uid: string) => {
    const result = await fixture.owner.query<{ t: number; variant: number; current: number }>(
      `SELECT t_ms AS t, variant, current_a AS current
         FROM weld_sample s JOIN weld w ON w.id = s.weld_id AND w.recorded_on = s.recorded_on
        WHERE w.uid = $1 ORDER BY t_ms, variant`,
      [uid],
    )
    return result.rows
  }

  it('AC7.1 opening twice gives the same record; different content conflicts', async () => {
    const first = await send(INGEST_ROUTES.open, record('OPEN-001'), cell)
    const second = await send(INGEST_ROUTES.open, record('OPEN-001'), cell)
    expect(first.json()).toMatchObject({ created: true })
    expect(second.json()).toEqual({ ...RecordRef.parse(first.json()), created: false })
    const changed = await send(INGEST_ROUTES.open, { ...record('OPEN-001'), pass: 2 }, cell)
    expect([changed.statusCode, errorCode(changed)]).toEqual([409, 'record_conflict'])
    const other = await send(INGEST_ROUTES.open, record('OPEN-001'), await cellToken('alpha', 'Cell 3'))
    expect(other.statusCode).toBe(409)

    const together = await Promise.all(
      Array.from({ length: 5 }, () => send(INGEST_ROUTES.open, record('OPEN-002'), cell)),
    )
    const refs = together.map((response) => RecordRef.parse(response.json()))
    expect(new Set(refs.map((ref) => ref.uid)).size).toBe(1)
    expect(refs.filter((ref) => ref.created)).toHaveLength(1)
  })

  it('AC16.9 keeps the wire batch of a record, and accepts one without it', async () => {
    const batchOf = async (weldNo: string, wire: object) => {
      const opened = await send(INGEST_ROUTES.open, { ...record(weldNo), ...wire }, cell)
      expect(opened.statusCode).toBe(200)
      const { uid } = RecordRef.parse(opened.json())
      await chunk(uid, samples())
      await close(uid)
      // AC5.1: the evidence package carries it too.
      const { document } = await exportPackage(uid)
      expect(document.weld.wireBatch).toBe((await detail(uid)).wireBatch)
      return document.weld.wireBatch
    }
    expect(await batchOf('WIRE-001', { wireBatch: 'WB-6001' })).toBe('WB-6001')
    expect(await batchOf('WIRE-002', {})).toBeNull()
    expect(await batchOf('WIRE-003', { wireBatch: null })).toBeNull()

    // AC7.1: leaving it out and sending null are the same record, another batch is not.
    const again = await send(INGEST_ROUTES.open, { ...record('WIRE-002'), wireBatch: null }, cell)
    expect(again.json()).toMatchObject({ created: false })
    const changed = await send(INGEST_ROUTES.open, { ...record('WIRE-001'), wireBatch: 'WB-6009' }, cell)
    expect([changed.statusCode, errorCode(changed)]).toEqual([409, 'record_conflict'])
  })

  it.each([
    ['an unknown procedure', { procedure: { code: 'NOPE', revision: 1 } }],
    ['a start years ago', { startedAt: '2001-01-01T00:00:00Z' }],
    ['a start in the future', { startedAt: '2090-01-01T00:00:00Z' }],
    ['a batch number without characters', { wireBatch: '' }],
    ['a bad weld number', { weldNo: "x'; DROP TABLE weld; --" }],
  ])('AC10.1 refuses to open a record with %s', async (_name, change) => {
    const response = await send(INGEST_ROUTES.open, { ...record('BAD-001'), ...change }, cell)
    expect([response.statusCode, errorCode(response)]).toEqual([400, 'invalid_request'])
  })

  it('AC7.1 chunks arrive in any order and repeats change nothing', async () => {
    const forward = await open('ORDER-001')
    const backward = await open('ORDER-002')
    const all = samples({ spike: true })
    await chunk(forward, all)
    await chunk(backward, all.slice(30).reverse(), 1)
    await chunk(backward, all.slice(0, 30), 0)
    expect(await chunk(backward, all.slice(10, 20))).toEqual({
      stored: 0,
      repeated: 10,
      conflicting: 0,
      reevaluated: false,
    })
    // The same reading twice inside one chunk is one reading.
    expect(await chunk(forward, [...all.slice(0, 2), ...all.slice(0, 2)])).toMatchObject({ repeated: 4 })
    expect(await rows(backward)).toEqual(await rows(forward))
    await close(forward)
    await close(backward)
    // AC5.3: the digest does not depend on the order or repetition of the samples.
    expect((await detail(backward)).evaluation.samplesSha256).toBe(
      (await detail(forward)).evaluation.samplesSha256,
    )
    expect((await exportPackage(backward)).document.rawSamplesMatchDigest).toBe(true)
  })

  it('AC7.1 a different reading for a stored instant is kept beside the first', async () => {
    const uid = await open('CONF-001')
    await chunk(uid, samples())
    const other = samples({ from: 1000, to: 1000 }).map((sample) => ({ ...sample, current: 190 }))
    expect(await chunk(uid, other)).toEqual({ stored: 0, repeated: 0, conflicting: 1, reevaluated: false })
    expect(await chunk(uid, other)).toMatchObject({ repeated: 1, conflicting: 0 })
    expect((await rows(uid)).filter((row) => row.t === 1000)).toEqual([
      { t: 1000, variant: 0, current: 180.3 },
      { t: 1000, variant: 1, current: 190 },
    ])
    expect(await close(uid)).toMatchObject({ status: 'not_verifiable' })
    const result = await detail(uid)
    expect(result.checks[0]).toMatchObject({ reason: 'conflicting_samples', conflictCount: 1 })
    expect((await exportPackage(uid)).document.rawSamplesMatchDigest).toBe(true)
  })

  it('AC7.1 concurrent chunks of one weld are stored once each', async () => {
    const uid = await open('RACE-001')
    const all = samples()
    const receipts = await Promise.all(Array.from({ length: 6 }, () => chunk(uid, all)))
    expect(receipts.reduce((sum, receipt) => sum + receipt.stored, 0)).toBe(all.length)
    expect(receipts.reduce((sum, receipt) => sum + receipt.repeated, 0)).toBe(5 * all.length)

    const readings = [185, 186, 187].map((current) => chunk(uid, [{ ...firstSample(), current }]))
    await Promise.all(readings)
    expect((await rows(uid)).filter((row) => row.t === 0).map((row) => row.variant)).toEqual([0, 1, 2, 3])
  })

  it('AC7.2 concurrent late chunks each add one evaluation', async () => {
    const uid = await open('RACE-002')
    await chunk(uid, samples({ to: 1900 }))
    await close(uid)
    const [left, right] = await Promise.all([
      chunk(uid, samples({ from: 2000, to: 2900 }), 1),
      chunk(uid, samples({ from: 3000 }), 2),
    ])
    expect([left.reevaluated, right.reevaluated]).toEqual([true, true])
    const result = await detail(uid)
    expect(result.evaluationHistory.map((entry) => entry.evaluationNo)).toEqual([1, 2, 3])
    expect(result).toMatchObject({ status: 'in_window', revisedAfterLateData: true })
  })

  it('AC7.2 closing twice with the same body answers the same; another body conflicts', async () => {
    const uid = await open('CLOSE-001')
    await chunk(uid, samples())
    const [first, second] = await Promise.all([close(uid), close(uid)])
    expect(second).toEqual(first)
    expect(first).toEqual({ uid, status: 'in_window', evaluationNo: 1, revisedAfterLateData: false })
    expect(await close(uid)).toEqual(first)
    for (const body of [
      { ...CLOSE, durationMs: 4100 },
      { ...CLOSE, stateSpans: null },
    ]) {
      expect((await send(closeUrl(uid), body, cell)).statusCode).toBe(409)
    }
    expect((await detail(uid)).stateSpans).toEqual(CLOSE.stateSpans)
  })

  it('AC2.16 a record whose timeline contradicts its samples is not verifiable', async () => {
    const uid = await open('STATE-001')
    await chunk(uid, samples())
    // Every sample says steady. The windows of this procedure are the same in every state.
    const timeline = [span('steady', 0, 2000), span('tack', 2000, DURATION_MS)]
    expect(await close(uid, timeline)).toMatchObject({ status: 'not_verifiable' })
    const { stateSpans, checks, unverifiedSpans } = await detail(uid)
    expect(stateSpans).toEqual(timeline)
    expect(checks.map((check) => check.reason)).toEqual(checks.map(() => 'conflicting_samples'))
    expect(unverifiedSpans.filter((unverified) => unverified.reason === 'conflicting_samples')).toEqual(
      checks.map(({ parameter }) => ({
        parameter,
        startMs: 2000,
        endMs: 3700,
        reason: 'conflicting_samples',
      })),
    )
  })

  it('AC2.16 late samples are held against the timeline sent with the close', async () => {
    const uid = await open('STATE-002')
    await chunk(uid, samples({ to: 1900 }))
    await close(uid)
    const late = samples({ from: 2000 }).map((sample) => ({ ...sample, state: 'tack' as const }))
    expect(await chunk(uid, late, 1)).toMatchObject({ stored: 21, reevaluated: true })
    const { status, evaluation, checks } = await detail(uid)
    expect([status, evaluation.evaluationNo]).toEqual(['not_verifiable', 2])
    expect(checks.map((check) => check.reason)).toEqual(checks.map(() => 'conflicting_samples'))
  })

  it.each([
    ['overlap', [span('steady', 0, 2100), span('tack', 2000, 4000)]],
    ['lie inside one another', [span('steady', 0, 4000), span('tack', 1000, 2000)]],
    ['start at the same time', [span('steady', 0, 2000), span('tack', 0, 4000)]],
    ['have no length', [span('steady', 0, 2000), span('tack', 2000, 2000)]],
    ['start before the record', [span('steady', -100, 4000)]],
    ['end after the record', [span('steady', 0, 4100)]],
  ])('AC7.4 refuses state spans that %s, and the record stays open', async (name, stateSpans) => {
    const uid = await open('SPANS-001')
    const response = await send(closeUrl(uid), { ...CLOSE, stateSpans }, cell)
    expect([name, response.statusCode, errorCode(response)]).toEqual([name, 400, 'invalid_request'])
    expect((await harness.get(`/v1/welds/${uid}`, qa)).statusCode).toBe(404)
  })

  it('AC7.4 accepts state spans that touch or leave a time out, in any order', async () => {
    const uid = await open('SPANS-002')
    await close(uid, [span('steady', 3000, 4000), span('tack', 1000, 2000), span('steady', 0, 1000)])
    expect((await detail(uid)).stateSpans?.map(({ startMs }) => startMs)).toEqual([0, 1000, 3000])
  })

  it('AC10.1 refuses state spans outside the record, and an oversized chunk', async () => {
    const uid = await open('CLOSE-002')
    const outside = { ...CLOSE, stateSpans: [{ state: 'gap', startMs: 0, endMs: 9000 }] }
    expect((await send(closeUrl(uid), outside, cell)).statusCode).toBe(400)
    const url = INGEST_ROUTES.chunks.replace(':uid', uid)
    const huge = { seq: 0, samples: samples(), padding: 'x'.repeat(260_000) }
    expect((await send(url, huge, cell)).statusCode).toBe(413)
    const tooLarge = { seq: 0, samples: [{ ...firstSample(), current: 1e39 }] }
    expect((await send(url, tooLarge, cell)).statusCode).toBe(400)
    // A full chunk is larger than the limit of the other routes, and accepted.
    const full = Array.from({ length: 500 }, (_, index) => ({ ...firstSample(), tMs: index }))
    expect((await send(url, { seq: 0, samples: full }, cell)).statusCode).toBe(200)
  })

  it('AC10.2 limits ingestion separately from everything else', async () => {
    const limited = await startApp({}, { rateLimit: { global: 100, signIn: 10, ingest: 2 } })
    const token = await cellToken('alpha', 'Cell 1', limited)
    const attempt = async () =>
      (
        await limited.app.inject({
          method: 'POST',
          url: INGEST_ROUTES.open,
          payload: record('LIMIT-001'),
          headers: { authorization: `Bearer ${token}` },
        })
      ).statusCode
    expect([await attempt(), await attempt(), await attempt()]).toEqual([200, 200, 429])
    expect((await limited.get(ROUTES.health)).statusCode).toBe(200)
    await limited.app.close()
  })
})

describe('access to ingestion', () => {
  const protectedRoutes = [ROUTES.me, ROUTES.filters, ROUTES.summary, ROUTES.welds]
  const weldRoutes = [ROUTES.weld, ROUTES.signals, ROUTES.evidencePackage]

  it('AC7.3 a cell token is refused by every other route', async () => {
    const uid = fixture.special.spike.uid
    for (const path of [...protectedRoutes, ...weldRoutes]) {
      const response = await harness.get(path.replace(':uid', uid), cell)
      expect([path, response.statusCode]).toEqual([path, 401])
    }
    const body = { decision: 'accept', evaluationNo: 1, idempotencyKey: 'cell-key-001' }
    expect((await review(uid, body, cell)).statusCode).toBe(401)
  })

  it('AC7.3 the token of a person is refused by every ingestion route', async () => {
    const uid = await open('ACCESS-001')
    const calls: [string, object][] = [
      [INGEST_ROUTES.open, record('ACCESS-002')],
      [INGEST_ROUTES.chunks.replace(':uid', uid), { seq: 0, samples: samples() }],
      [closeUrl(uid), CLOSE],
    ]
    for (const [url, body] of calls) {
      expect((await send(url, body, qa)).statusCode).toBe(401)
    }
    expect((await send(INGEST_ROUTES.open, record('ACCESS-002'), 'nonsense')).statusCode).toBe(401)
  })

  it('AC7.3 a cell cannot touch the record of another cell or tenant', async () => {
    const uid = await open('ACCESS-003')
    const strangers = [await cellToken('alpha', 'Cell 3'), await cellToken('beta', 'Cell 1')]
    for (const stranger of strangers) {
      const url = INGEST_ROUTES.chunks.replace(':uid', uid)
      expect((await send(url, { seq: 0, samples: samples() }, stranger)).statusCode).toBe(404)
      expect((await send(closeUrl(uid), CLOSE, stranger)).statusCode).toBe(404)
    }
    expect(
      await fixtureCount('SELECT 1 FROM weld_sample s JOIN weld w ON w.id = s.weld_id WHERE w.uid = $1', uid),
    ).toBe(0)
  })

  it('AC6.4 the sign-in of a cell is audited, and an unknown cell is not found', async () => {
    const count = () =>
      fixtureCount(`SELECT 1 FROM audit_event WHERE role = $1 AND action = 'signed_in'`, 'cell')
    const before = await count()
    await cellToken()
    expect(await count()).toBe(before + 1)
    const unknown = await harness.app.inject({
      method: 'POST',
      url: INGEST_ROUTES.cellSession,
      payload: { tenant: 'alpha', cell: 'Cell 99' },
    })
    expect(unknown.statusCode).toBe(404)
  })

  it.each([
    [
      'APP',
      `INSERT INTO weld (tenant_id, cell_id, weld_no, job, part, joint, pass, software_version, started_at, sample_interval_ms) VALUES (1, 1, 'X', 'j', 'p', 'j', 1, '1', now(), 50)`,
    ],
    ['APP', `INSERT INTO weld_sample (tenant_id, recorded_on, weld_id, t_ms) VALUES (1, '2026-11-02', 1, 1)`],
    ['APP', `INSERT INTO weld_evaluation SELECT * FROM weld_evaluation LIMIT 1`],
    ['APP', `UPDATE weld SET check_status = 'in_window'`],
    [
      'INGEST',
      `INSERT INTO review (tenant_id, weld_id, revision, evaluation_no, decision, reviewer, reviewer_id, idempotency_key, body_hash) VALUES (1, 1, 9, 1, 'accept', 'x', 'x', 'x', 'x')`,
    ],
    ['INGEST', `UPDATE weld SET review_decision = 'accept', review_evaluation_no = 1`],
    ['INGEST', `UPDATE weld_evaluation SET check_status = 'in_window'`],
  ])('AC6.5 the database refuses the %s login: %s', async (login, statement) => {
    const client = new pg.Client({ connectionString: login === 'APP' ? APP_URL : INGEST_URL })
    await client.connect()
    try {
      await expect(client.query(statement)).rejects.toMatchObject({ code: '42501' })
    } finally {
      await client.end()
    }
  })
})

async function fixtureCount(statement: string, value: string): Promise<number> {
  return (await fixture.owner.query(statement, [value])).rowCount ?? 0
}

describe('records and evidence', () => {
  it('AC1.5 an open record is not listed, counted or readable', async () => {
    const total = async () => {
      const { totals } = Summary.parse((await harness.get(ROUTES.summary, qa)).json())
      return totals.out_of_window + totals.not_verifiable + totals.in_window
    }
    const before = await total()
    const uid = await open('HIDDEN-001')
    await chunk(uid, samples())
    expect(await total()).toBe(before)
    expect(await queue('find=HIDDEN-001')).toEqual([])
    for (const path of [ROUTES.weld, ROUTES.signals, ROUTES.evidencePackage]) {
      expect((await harness.get(path.replace(':uid', uid), qa)).statusCode).toBe(404)
    }
    const body = { decision: 'accept', evaluationNo: 1, idempotencyKey: 'hidden-key-1' }
    expect((await review(uid, body)).statusCode).toBe(404)
    await close(uid)
    expect(await total()).toBe(before + 1)
  })

  it('AC3.4 what a cell can report is absent until it arrives', async () => {
    const evidence = async (uid: string) =>
      Object.fromEntries((await detail(uid)).evidence.map((entry) => [entry.item, entry.state]))
    const uid = await open('EMPTY-001')
    await close(uid, null)
    const absent = { telemetry: 'absent', state_timeline: 'absent', travel_speed: 'absent' }
    expect(await evidence(uid)).toMatchObject(absent)
    await chunk(uid, samples())
    expect(await evidence(uid)).toMatchObject({ ...absent, telemetry: 'present', travel_speed: 'present' })

    // Samples that all contradict the timeline cannot be checked, but they did arrive.
    const disputed = await open('EMPTY-002')
    await chunk(disputed, samples())
    await close(disputed, [span('tack', 0, DURATION_MS)])
    expect(await evidence(disputed)).toMatchObject({
      telemetry: 'present',
      state_timeline: 'present',
      travel_speed: 'absent',
    })
  })

  it('AC3.7 a part of the weld is returned at full detail', async () => {
    const uid = fixture.special.spike.uid
    const read = async (query: string) =>
      Signals.parse((await harness.get(`/v1/welds/${uid}/signals?${query}`, qa)).json())
    const zoomed = await read('points=50&fromMs=31000&toMs=32000')
    expect(zoomed.bucketMs).toBeNull()
    expect(zoomed.series[0]?.t).toHaveLength(21)
    expect([zoomed.series[0]?.t[0], zoomed.series[0]?.t.at(-1)]).toEqual([31_000, 32_000])
    const wide = await read('points=50&fromMs=30000&toMs=40000')
    expect(wide.bucketMs).toBe(200)
    expect([wide.series[0]?.t[0], wide.series[0]?.t.at(-1)]).toEqual([30_000, 39_800])
    expect(Math.max(...(wide.series[0]?.max ?? []).map((value) => value ?? 0))).toBe(999)
    for (const query of ['fromMs=500&toMs=500', 'fromMs=600&toMs=500', 'fromMs=60000']) {
      const response = await harness.get(`/v1/welds/${uid}/signals?${query}`, qa)
      expect([query, response.statusCode]).toEqual([query, 400])
    }
  })

  it('AC5.3 the package is signed with the published key and cannot be altered or reused', async () => {
    const uid = await open('SIGN-001')
    await chunk(uid, samples())
    await close(uid)
    const { document, jws } = await exportPackage(uid)
    const keys = await publishedKeys()
    const verified = await compactVerify(jws, keys, { algorithms: ['ES256'] })
    expect(JSON.parse(new TextDecoder().decode(verified.payload))).toEqual(document)
    expect(document.weld.windows).toHaveLength(12)

    const [header, , signature] = jws.split('.')
    const forged = Buffer.from(JSON.stringify({ ...document, generatedBy: 'Someone' })).toString('base64url')
    await expect(compactVerify(`${header}.${forged}.${signature}`, keys)).rejects.toThrow()
    expect((await harness.get(ROUTES.me, jws)).statusCode).toBe(401)
  })

  it('AC5.3 signs with its own published key when an external issuer verifies the logins', async () => {
    const provider = await generateKeyPair('ES256', { extractable: true })
    const jwk = { ...(await exportJWK(provider.publicKey)), alg: 'ES256' }
    const server: Server = createServer((_request, response) => {
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({ keys: [jwk] }))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo
    const external = await startApp({ JWT_JWKS_URL: `http://127.0.0.1:${port}/jwks` })
    try {
      const token = await new SignJWT({ name: 'External person', role: 'qa', tenant: 'alpha' })
        .setProtectedHeader({ alg: 'ES256' })
        .setSubject('external-1')
        .setIssuer(external.config.jwt.issuer)
        .setAudience(external.config.jwt.audience)
        .setExpirationTime('5m')
        .sign(provider.privateKey)
      const { jws } = await exportPackage(fixture.special.spike.uid, token, external)
      await expect(compactVerify(jws, await publishedKeys(external))).resolves.toBeDefined()
      expect((await external.get(ROUTES.demoOptions)).statusCode).toBe(404)
      const session = await external.app.inject({
        method: 'POST',
        url: INGEST_ROUTES.cellSession,
        payload: { tenant: 'alpha', cell: 'Cell 1' },
      })
      expect(session.statusCode).toBe(404)
    } finally {
      await external.app.close()
      server.close()
    }
  })

  it('AC7.3 a public demo does not hand out cell tokens unless asked to', async () => {
    const open = async (environment: Record<string, string>) => {
      const demo = await startApp(environment)
      const payload = { tenant: 'alpha', cell: 'Cell 1' }
      const { statusCode } = await demo.app.inject({
        method: 'POST',
        url: INGEST_ROUTES.cellSession,
        payload,
      })
      expect((await demo.get(ROUTES.demoOptions)).statusCode).toBe(200)
      await demo.app.close()
      return statusCode
    }
    expect(await open({ NODE_ENV: 'production' })).toBe(404)
    expect(await open({ DEMO_INGEST: 'false' })).toBe(404)
    expect(await open({ NODE_ENV: 'production', DEMO_INGEST: 'true' })).toBeLessThan(300)
  })

  it('AC4.2 a note by another demo visitor is hidden everywhere while the demo is on', async () => {
    const uid = await open('NOTE-001')
    await chunk(uid, samples())
    await close(uid)
    const signIn = async (app: Harness) => {
      const response = await app.app.inject({
        method: 'POST',
        url: ROUTES.demoSession,
        payload: { tenant: 'alpha', role: 'qa' },
      })
      return z.object({ accessToken: z.string() }).parse(response.json()).accessToken
    }
    const author = await signIn(harness)
    const visitor = await signIn(harness)
    const body = {
      decision: 'inspect',
      note: 'typed by a visitor',
      evaluationNo: 1,
      idempotencyKey: 'note-key-01',
    }
    expect((await review(uid, body, author)).statusCode).toBe(201)

    expect((await detail(uid, author)).reviews[0]?.note).toBe('typed by a visitor')
    expect((await detail(uid, visitor)).reviews[0]?.note).toBe(HIDDEN_NOTE)
    const { document, jws } = await exportPackage(uid, visitor)
    expect(document.weld.reviews[0]?.note).toBe(HIDDEN_NOTE)
    expect(Buffer.from(jws.split('.')[1] ?? '', 'base64url').toString()).not.toContain('typed by a visitor')
    // Seeded notes are shown to everyone.
    const seeded = fixture.welds.find((weld) => weld.tenant === 'alpha' && weld.review)
    expect((await detail(seeded?.uid ?? '', visitor)).reviews[0]?.note).toBe('seeded')

    const closedDemo = await startApp({ DEMO_SIGN_IN: 'false' })
    const real = await new SignJWT({ name: 'Real person', role: 'qa', tenant: 'alpha' })
      .setProtectedHeader({ alg: 'ES256' })
      .setSubject('person-1')
      .setIssuer(closedDemo.config.jwt.issuer)
      .setAudience(closedDemo.config.jwt.audience)
      .setExpirationTime('5m')
      .sign(closedDemo.signingKey)
    const seen = WeldDetail.parse((await closedDemo.get(`/v1/welds/${uid}`, real)).json())
    expect(seen.reviews[0]?.note).toBe('typed by a visitor')
    await closedDemo.app.close()
  })
})
