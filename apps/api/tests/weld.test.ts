import { createHash } from 'node:crypto'
import { Review, Signals, SignedEvidencePackage, WeldDetail, type EvidenceItem } from '@weld/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { dropDatabase } from './database.ts'
import { CONFLICT_CANONICAL, SPIKE, buildFixture, type Fixture, type FixtureWeld } from './fixture.ts'
import { startApp, type Harness, errorCode } from './harness.ts'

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

async function detail(weld: FixtureWeld) {
  const response = await harness.get(`/v1/welds/${weld.uid}`, qa)
  expect(response.statusCode).toBe(200)
  return WeldDetail.parse(response.json())
}

async function signals(weld: FixtureWeld, query = '') {
  const response = await harness.get(`/v1/welds/${weld.uid}/signals${query}`, qa)
  expect(response.statusCode).toBe(200)
  return Signals.parse(response.json())
}

async function evidenceStates(weld: FixtureWeld) {
  const { evidence } = await detail(weld)
  return Object.fromEntries(evidence.map((entry) => [entry.item, entry.state])) as Record<
    EvidenceItem,
    string
  >
}

function post(weld: FixtureWeld, token: string, body: object) {
  return harness.app.inject({
    method: 'POST',
    url: `/v1/welds/${weld.uid}/reviews`,
    headers: { authorization: `Bearer ${token}` },
    payload: { evaluationNo: weld.evaluationNo, ...body },
  })
}

async function count(statement: string, values: unknown[]): Promise<number> {
  const result = await fixture.owner.query<{ n: number }>(`SELECT count(*)::int AS n ${statement}`, values)
  return result.rows[0]?.n ?? 0
}

describe('weld detail', () => {
  it('AC3.4 the checklist reflects what each record holds', async () => {
    const { spike, conflict, expired, sensor, unknownClock, bare } = fixture.special
    expect(await evidenceStates(spike)).toEqual({
      telemetry: 'present',
      state_timeline: 'present',
      video: 'present',
      clock_alignment: 'present',
      procedure: 'present',
      operator: 'present',
      travel_speed: 'present',
    })
    expect(await evidenceStates(conflict)).toMatchObject({ clock_alignment: 'estimated' })
    expect(await evidenceStates(expired)).toMatchObject({ telemetry: 'expired', video: 'absent' })
    expect(await evidenceStates(sensor)).toMatchObject({ state_timeline: 'absent', travel_speed: 'absent' })
    expect(await evidenceStates(unknownClock)).toMatchObject({ video: 'present', clock_alignment: 'absent' })
    expect(await evidenceStates(bare)).toMatchObject({ procedure: 'absent', operator: 'absent' })
  })

  it('AC3.5 gives the measured camera offset, or null when unknown', async () => {
    const { conflict, unknownClock, sensor } = fixture.special
    expect((await detail(conflict)).video).toMatchObject({ offsetMs: 250 })
    expect((await detail(unknownClock)).video?.offsetMs).toBeNull()
    expect((await detail(unknownClock)).video?.url).toMatch(/^\/media\/clips\/w-\d+\.mp4$/)
    expect((await detail(sensor)).video).toBeNull()
  })

  it('AC3.6 lists every evaluation, oldest first, with what was replaced', async () => {
    const result = await detail(fixture.special.revised)
    expect(result.evaluationHistory).toEqual([
      { evaluationNo: 1, ruleVersion: '2026.1', status: 'in_window', computedAt: '2026-12-01T00:00:00.000Z' },
      {
        evaluationNo: 2,
        ruleVersion: '2026.1',
        status: 'out_of_window',
        computedAt: '2026-12-02T00:00:00.000Z',
      },
    ])
    expect(result.evaluation.evaluationNo).toBe(2)
    expect(result.checks.map((check) => check.parameter)).toEqual([
      'current',
      'voltage',
      'wire_feed_speed',
      'travel_speed',
    ])
    expect(result.checks[0]?.status).toBe('out_of_window')
  })

  it('AC3.4 carries windows, excursions, state spans and reviews', async () => {
    const result = await detail(fixture.special.spike)
    expect(result.windows).toEqual([{ state: 'steady', parameter: 'current', min: 150, max: 210 }])
    expect(result.excursions).toHaveLength(1)
    expect(result.stateSpans).toEqual([{ state: 'steady', startMs: 0, endMs: SPIKE.durationMs }])
    expect(result.reviews).toEqual([])
    expect((await detail(fixture.special.sensor)).stateSpans).toBeNull()
    expect((await detail(fixture.special.bare)).procedure).toBeNull()
  })
})

describe('signals', () => {
  it.each([50, 51, 97, 800, 1200, 4000])(
    'AC3.2 keeps the one-sample spike with %i points',
    async (points) => {
      const result = await signals(fixture.special.spike, `?points=${points}`)
      const current = result.series.find((series) => series.parameter === 'current')
      expect(Math.max(...(current?.max ?? []).map((value) => value ?? 0))).toBe(SPIKE.value)
      expect(current?.t.length).toBeLessThanOrEqual(points)
      expect(Math.min(...(current?.min ?? []).map((value) => value ?? Infinity))).toBe(180)
      const index = current?.max.indexOf(SPIKE.value) ?? -1
      const start = current?.t[index] ?? -1
      expect(start).toBeLessThanOrEqual(SPIKE.atMs)
      expect(SPIKE.atMs - start).toBeLessThan(Math.max(result.bucketMs ?? 0, 1))
    },
  )

  it('AC3.2 returns samples as recorded when they fit, with both readings of a conflict', async () => {
    const result = await signals(fixture.special.conflict)
    expect(result.bucketMs).toBeNull()
    expect(result.series[0]).toEqual({
      parameter: 'current',
      unit: 'A',
      t: [0, 50],
      min: [180, 181],
      max: [180, 195.5],
    })
  })

  it('AC3.2 marks a bucket without readings as null', async () => {
    const { conflict } = fixture.special
    await fixture.owner.query(
      `INSERT INTO weld_sample (tenant_id, recorded_on, weld_id, t_ms, current_a)
       SELECT tenant_id, recorded_on, id, t, 182 FROM weld, generate_series(1000, 1590, 10) AS t WHERE id = $1`,
      [conflict.id],
    )
    const result = await signals(conflict, '?points=50')
    expect(result.bucketMs).toBe(40)
    expect(result.series[0]?.t).toHaveLength(50)
    expect(result.series[0]?.max[10]).toBeNull()
    expect(result.series[0]?.min[10]).toBeNull()
    expect(result.series[0]?.max[25]).toBe(182)
  })

  it('AC3.4 expired raw data gives no series, and unmeasured parameters have none', async () => {
    expect((await signals(fixture.special.expired)).series).toEqual([])
    const sensor = await signals(fixture.special.sensor)
    expect(sensor.series.map((series) => series.parameter)).toEqual(['current', 'voltage', 'wire_feed_speed'])
  })
})

describe('review decisions', () => {
  it('AC4.5 refuses a decision on an evaluation that was replaced, but still answers a replay', async () => {
    const { revised } = fixture.special
    const stale = { decision: 'accept', evaluationNo: 1, idempotencyKey: 'ac45-key-001' }
    const response = await post(revised, qa, stale)
    expect(response.statusCode).toBe(409)
    expect(errorCode(response)).toBe('stale_evaluation')
    expect((await post(revised, qa, { ...stale, evaluationNo: 9 })).statusCode).toBe(400)
    expect(await count('FROM review WHERE weld_id = $1', [revised.id])).toBe(0)
  })

  it('AC4.1 records a decision with a note, and only for qa', async () => {
    const { sensor } = fixture.special
    const body = { decision: 'inspect', note: 'check the root', idempotencyKey: 'ac41-key-001' }
    for (const role of ['manager', 'auditor'] as const) {
      expect((await post(sensor, await harness.token(role), body)).statusCode).toBe(403)
    }
    const response = await post(sensor, qa, body)
    expect(response.statusCode).toBe(201)
    expect(Review.parse(response.json())).toMatchObject({
      revision: 1,
      decision: 'inspect',
      note: 'check the root',
      reviewer: 'Demo quality engineer',
    })
    expect((await detail(sensor)).review?.decision).toBe('inspect')
  })

  it.each([
    { decision: 'approve', idempotencyKey: 'ac41-key-002' },
    { decision: 'accept', note: 'x'.repeat(501), idempotencyKey: 'ac41-key-003' },
    { decision: 'accept', idempotencyKey: 'short' },
    { decision: 'accept', note: 'a\u0000b', idempotencyKey: 'ac41-key-004' },
  ])('AC10.1 rejects an invalid decision %#', async (body) => {
    expect((await post(fixture.special.bare, qa, body)).statusCode).toBe(400)
    expect(await count('FROM review WHERE weld_id = $1', [fixture.special.bare.id])).toBe(0)
  })

  it('AC4.2 adds revisions and keeps the earlier ones', async () => {
    const { unknownClock } = fixture.special
    await post(unknownClock, qa, { decision: 'needs_data', idempotencyKey: 'ac42-key-001' })
    await post(unknownClock, qa, { decision: 'accept', idempotencyKey: 'ac42-key-002' })
    const result = await detail(unknownClock)
    expect(result.reviews.map((review) => [review.revision, review.decision])).toEqual([
      [1, 'needs_data'],
      [2, 'accept'],
    ])
    expect(result.review?.decision).toBe('accept')
  })

  it('AC4.3 a repeat returns the original, a changed body conflicts', async () => {
    const { conflict, revised } = fixture.special
    const body = { decision: 'accept', note: 'ok', idempotencyKey: 'ac43-key-001' }
    const first = await post(conflict, qa, body)
    const second = await post(conflict, qa, body)
    expect([first.statusCode, second.statusCode]).toEqual([201, 200])
    expect(second.json()).toEqual(first.json())
    for (const changed of [
      { ...body, note: 'other' },
      { ...body, decision: 'inspect' },
    ]) {
      const response = await post(conflict, qa, changed)
      expect(response.statusCode).toBe(409)
      expect(errorCode(response)).toBe('idempotency_conflict')
    }
    expect((await post(revised, qa, body)).statusCode).toBe(409)
    expect(await count('FROM review WHERE weld_id = $1', [conflict.id])).toBe(1)
    expect(
      await count(`FROM audit_event WHERE weld_id = $1 AND action = 'review_recorded'`, [conflict.id]),
    ).toBe(1)
  })

  it('AC4.3 concurrent repeats store one decision', async () => {
    const { revised } = fixture.special
    const body = { decision: 'inspect', idempotencyKey: 'ac43-key-002' }
    const responses = await Promise.all(Array.from({ length: 6 }, () => post(revised, qa, body)))
    expect(responses.map((response) => response.statusCode).sort()).toEqual([200, 200, 200, 200, 200, 201])
    expect(new Set(responses.map((response) => response.body)).size).toBe(1)
    expect(await count('FROM review WHERE weld_id = $1', [revised.id])).toBe(1)
  })

  it('AC4.2 two concurrent different decisions become consecutive revisions', async () => {
    const { expired } = fixture.special
    const responses = await Promise.all([
      post(expired, qa, { decision: 'accept', idempotencyKey: 'ac42-key-101' }),
      post(expired, qa, { decision: 'inspect', idempotencyKey: 'ac42-key-102' }),
    ])
    expect(responses.map((response) => response.statusCode)).toEqual([201, 201])
    expect(responses.map((response) => Review.parse(response.json()).revision).sort()).toEqual([1, 2])
    const stored = await detail(expired)
    expect(stored.review?.decision).toBe(stored.reviews[1]?.decision)
  })

  it('AC4.3 one key used on two welds at once stores one and conflicts the other', async () => {
    const { spike, betaWeld } = fixture.special
    const other = fixture.welds.find((weld) => weld.tenant === 'alpha' && weld !== spike) ?? betaWeld
    const body = { decision: 'accept', idempotencyKey: 'ac43-key-003' }
    const responses = await Promise.all([post(spike, qa, body), post(other, qa, body)])
    expect(responses.map((response) => response.statusCode).sort()).toEqual([201, 409])
  })
})

describe('evidence package', () => {
  async function exportPackage(weld: FixtureWeld, role: 'qa' | 'auditor' = 'auditor') {
    const response = await harness.get(`/v1/welds/${weld.uid}/evidence-package`, await harness.token(role))
    expect(response.statusCode).toBe(200)
    return { response, ...SignedEvidencePackage.parse(response.json()) }
  }

  it('AC5.1 exports the record, results, history, audit trail and the digest, as a download', async () => {
    const { conflict } = fixture.special
    await fixture.owner.query('DELETE FROM weld_sample WHERE weld_id = $1 AND t_ms >= 1000', [conflict.id])
    const { response, document } = await exportPackage(conflict, 'qa')
    expect(response.headers['content-disposition']).toBe(
      `attachment; filename="weld-${conflict.uid}-evidence.json"`,
    )
    const digest = createHash('sha256').update(CONFLICT_CANONICAL).digest('hex')
    expect(document.weld.evaluation.samplesSha256).toBe(digest)
    expect(document.rawSamplesMatchDigest).toBe(true)
    expect(document.schemaVersion).toBe('1')
    expect(document.generatedBy).toBe('Demo quality engineer')
    expect(document.weld.uid).toBe(conflict.uid)
    expect(document.weld.evaluation.thresholds.minExcursionMs).toBe(200)
    expect(document.weld.checks).toHaveLength(4)
    expect(document.weld.unverifiedSpans).toEqual([
      { parameter: 'current', startMs: 500, endMs: 700, reason: 'conflicting_samples' },
    ])
    expect(document.auditTrail.at(-1)).toMatchObject({ action: 'evidence_exported', role: 'qa' })
  })

  it('AC5.1 says when the samples held no longer match, and nothing once they expired', async () => {
    const { spike, expired } = fixture.special
    expect((await exportPackage(spike)).document.rawSamplesMatchDigest).toBe(true)
    await fixture.owner.query(
      `INSERT INTO weld_sample (tenant_id, recorded_on, weld_id, t_ms, variant, current_a)
       SELECT tenant_id, recorded_on, id, 0, 1, 181 FROM weld WHERE id = $1`,
      [spike.id],
    )
    expect((await exportPackage(spike)).document.rawSamplesMatchDigest).toBe(false)
    expect((await exportPackage(expired)).document.rawSamplesMatchDigest).toBeNull()
  })

  it('AC5.2 states what the document is and is not', async () => {
    const { document } = await exportPackage(fixture.special.spike)
    expect(document.statement).toMatch(/Supporting process evidence for one weld ID/)
    expect(document.statement).toMatch(/not a code-compliant weld record/)
    expect(document.statement).toMatch(/synthetic/)
  })

  it('AC6.4 sign-in, decisions and exports each write an audit event', async () => {
    const before = await count(`FROM audit_event WHERE action = $1`, ['signed_in'])
    await harness.app.inject({
      method: 'POST',
      url: '/v1/auth/demo-session',
      payload: { tenant: 'alpha', role: 'auditor' },
    })
    expect(await count(`FROM audit_event WHERE action = $1`, ['signed_in'])).toBe(before + 1)

    const { bare } = fixture.special
    await post(bare, qa, { decision: 'needs_data', idempotencyKey: 'ac64-key-001' })
    const { document } = await exportPackage(bare)
    expect(document.auditTrail.map((event) => event.action)).toEqual(['review_recorded', 'evidence_exported'])
  })
})
