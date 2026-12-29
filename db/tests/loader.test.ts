import { createHash } from 'node:crypto'
import { canonicalSamples, type Sample } from '@weld/core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadRecords, type LoadReport } from '../load.ts'
import { toStoredSamples } from '../samples.ts'
import { weldUid } from '../uid.ts'
import { count, createTestDatabase, type TestDatabase } from './database.ts'
import { FAKE_REFERENCE, fakeEvaluate, fakeWeld, sample } from './fakes.ts'

const OPTIONS = { seed: 7, batchWelds: 2 }

const records = () => [
  fakeWeld(0, {
    samples: [
      sample(50, 150, 'tack'),
      sample(0, 150, 'gap'),
      sample(50, 150, 'tack'),
      sample(50, 199, 'tack'),
    ],
  }),
  fakeWeld(1, {
    lateSamples: [sample(150, 250, null)],
    stateSpans: null,
    video: { key: 'clip.mp4', offsetMs: null },
    reviews: [
      {
        decision: 'needs_data',
        note: 'first\tline\nsecond \\ line',
        reviewer: 'QA one',
        at: new Date('2026-11-02T10:00:00Z'),
      },
      { decision: 'accept', note: '', reviewer: 'QA two', at: new Date('2026-11-03T10:00:00Z') },
    ],
  }),
  fakeWeld(2, {
    rawRetained: false,
    procedure: null,
    startedAt: new Date('2026-09-15T08:00:00Z'),
    samples: [sample(0, 150), sample(50, null)],
  }),
  // Index 3 with late data: decided before the data arrived, whatever the generator said.
  fakeWeld(3, {
    lateSamples: [sample(150, 250)],
    reviews: [{ decision: 'inspect', note: '', reviewer: 'QA one', at: new Date('2026-11-02T10:00:00Z') }],
  }),
]

let database: TestDatabase
let report: LoadReport
const progress: { welds: number; samples: number }[] = []

beforeAll(async () => {
  database = await createTestDatabase()
  report = await loadRecords(database.owner, FAKE_REFERENCE, records(), fakeEvaluate, {
    ...OPTIONS,
    onProgress: (done) => progress.push(done),
  })
})
afterAll(async () => database.drop())

async function rows(sql: string): Promise<Record<string, unknown>[]> {
  return (await database.owner.query<Record<string, unknown>>(sql)).rows
}

describe('loader', () => {
  it('reports what it wrote, batch by batch', () => {
    expect(report).toMatchObject({ welds: 4, samples: 11, checks: 12, excursions: 2, reviews: 3, skipped: 0 })
    expect(progress).toEqual([
      { welds: 2, samples: 7 },
      { welds: 4, samples: 11 },
    ])
  })

  it('writes the reference rows once and maps them by natural key', async () => {
    expect(await count(database.owner, 'tenant')).toBe(2)
    expect(await count(database.owner, 'source_class')).toBe(1)
    expect(await count(database.owner, 'cell')).toBe(2)
    expect(await count(database.owner, 'wps')).toBe(2)
    expect(await count(database.owner, 'wps_window')).toBe(2)
    const mismatched = `weld w JOIN cell c ON c.id = w.cell_id LEFT JOIN wps p ON p.id = w.wps_id
      WHERE c.tenant_id <> w.tenant_id OR p.tenant_id <> w.tenant_id`
    expect(await count(database.owner, mismatched)).toBe(0)
  })

  it('writes the derived columns from the latest evaluation and the latest review', async () => {
    const welds = await rows(`SELECT uid, weld_no, wps_id IS NULL AS unlinked, check_status, urgency,
      check_scope, longest_excursion_ms, severity, evaluation_no, revised_after_late_data, review_decision,
      review_evaluation_no, needs_review, raw_available, video_key, video_offset_ms, recorded_on::text,
      closed_at, last_ingested_at FROM weld ORDER BY weld_no`)
    expect(welds[0]).toMatchObject({
      uid: weldUid(7, 'alpha', 'W-0'),
      check_status: 'in_window',
      urgency: 0,
      check_scope: 'partial',
      evaluation_no: 1,
      revised_after_late_data: false,
      review_decision: null,
      review_evaluation_no: null,
      needs_review: true,
      closed_at: new Date('2026-11-01T00:00:02.000Z'),
      raw_available: true,
      recorded_on: '2026-11-01',
    })
    expect(welds[1]).toMatchObject({
      check_status: 'out_of_window',
      urgency: 2,
      longest_excursion_ms: 250,
      severity: 40,
      evaluation_no: 2,
      revised_after_late_data: true,
      review_decision: 'accept',
      review_evaluation_no: 2,
      needs_review: false,
      closed_at: new Date('2026-11-01T00:01:02.000Z'),
      video_key: 'clip.mp4',
      video_offset_ms: null,
      last_ingested_at: new Date('2026-11-01T00:16:02.000Z'),
    })
    expect(welds[2]).toMatchObject({ unlinked: true, raw_available: false, recorded_on: '2026-09-15' })
  })

  it('AC4.5 a late record decided before its late data is open again', async () => {
    const weld = await rows(`SELECT review_decision, review_evaluation_no, evaluation_no, needs_review
      FROM weld WHERE weld_no = 'W-3'`)
    expect(weld).toEqual([
      { review_decision: 'accept', review_evaluation_no: 1, evaluation_no: 2, needs_review: true },
    ])
    const early = await rows(`SELECT r.evaluation_no, r.created_at < e.computed_at AS before_late_data
      FROM review r JOIN weld w ON w.id = r.weld_id
      JOIN weld_evaluation e ON e.weld_id = w.id AND e.evaluation_no = 2 WHERE w.weld_no = 'W-3'`)
    expect(early).toEqual([{ evaluation_no: 1, before_late_data: true }])
  })

  it('AC2.9 a second evaluation adds rows and the first stays', async () => {
    const evaluations = await rows(`SELECT e.evaluation_no, rule_version, thresholds, e.check_status,
      computed_at, jsonb_array_length(windows) AS windows
      FROM weld_evaluation e JOIN weld w ON w.id = e.weld_id WHERE w.weld_no = 'W-1'
      ORDER BY e.evaluation_no`)
    expect(evaluations).toMatchObject([
      { evaluation_no: 1, check_status: 'in_window', computed_at: new Date('2026-11-01T00:01:02.000Z') },
      { evaluation_no: 2, check_status: 'out_of_window', computed_at: new Date('2026-11-01T00:16:02.000Z') },
    ])
    expect(evaluations[0]).toMatchObject({ rule_version: '2026.1', windows: 1 })
    expect(evaluations[0]?.thresholds).toMatchObject({ minExcursionMs: 200, maxOutsidePct: 5 })
    const checks = await rows(`SELECT c.evaluation_no, status, outside_pct FROM weld_check c
      JOIN weld w ON w.id = c.weld_id WHERE w.weld_no = 'W-1' AND parameter = 'current' ORDER BY 1`)
    expect(checks).toEqual([
      { evaluation_no: 1, status: 'in_window', outside_pct: 0 },
      { evaluation_no: 2, status: 'out_of_window', outside_pct: 33.5 },
    ])
    const excursions = await rows(`SELECT x.evaluation_no, start_ms, direction, limit_value
      FROM weld_excursion x JOIN weld w ON w.id = x.weld_id WHERE w.weld_no = 'W-1'`)
    expect(excursions).toEqual([{ evaluation_no: 2, start_ms: 150, direction: 'above', limit_value: 200 }])
  })

  it('AC2.15 writes each unverified span with its parameter, position and reason', async () => {
    expect(
      await rows('SELECT evaluation_no, parameter, start_ms, end_ms, reason FROM weld_unverified_span'),
    ).toEqual([{ evaluation_no: 1, parameter: 'current', start_ms: 50, end_ms: 50, reason: 'telemetry_gap' }])
  })

  it('AC18.1 writes the margins of every evaluation, only for records that keep their raw samples', async () => {
    expect(
      await rows(
        `SELECT w.weld_no, m.evaluation_no, m.parameter, m.above_pct, m.below_pct
           FROM weld_margin m JOIN weld w ON w.id = m.weld_id ORDER BY 1, 2, 3`,
      ),
    ).toEqual(
      [
        ['W-0', 1, 'current'],
        ['W-0', 1, 'voltage'],
        ['W-1', 1, 'current'],
        ['W-1', 1, 'voltage'],
        ['W-1', 2, 'voltage'],
        ['W-3', 1, 'current'],
        ['W-3', 1, 'voltage'],
        ['W-3', 2, 'voltage'],
      ].map(([weld_no, evaluation_no, parameter]) => ({
        weld_no,
        evaluation_no,
        parameter,
        above_pct: 40.5,
        below_pct: 25.25,
      })),
    )
  })

  it('AC5.3 each evaluation keeps the digest of the samples it read, stored or not', async () => {
    const digests = await rows(`SELECT samples_sha256 AS digest FROM weld_evaluation e
      JOIN weld w ON w.id = e.weld_id WHERE w.weld_no IN ('W-1', 'W-2') ORDER BY w.weld_no, e.evaluation_no`)
    const [, late, expired] = records()
    const sha256 = (samples: Sample[]) => createHash('sha256').update(canonicalSamples(samples)).digest('hex')
    expect(digests.map((row) => row.digest)).toEqual([
      sha256(late?.samples ?? []),
      sha256([...(late?.samples ?? []), ...(late?.lateSamples ?? [])]),
      sha256(expired?.samples ?? []),
    ])
  })

  it('stops when a revision already has different window limits', async () => {
    const changed = structuredClone(FAKE_REFERENCE)
    changed.procedures[0]?.windows.splice(0, 1, {
      state: 'steady',
      parameter: 'current',
      min: 100,
      max: 201,
    })
    await expect(loadRecords(database.owner, changed, [], fakeEvaluate, OPTIONS)).rejects.toThrow(
      'already has different window limits',
    )
    expect(await rows('SELECT DISTINCT max_value FROM wps_window')).toEqual([{ max_value: 200 }])
  })

  it('AC7.1 identical repeated readings are stored once, differing ones as variants', async () => {
    const stored = await rows(`SELECT t_ms, variant, current_a, wire_feed_mpm, state FROM weld_sample s
      JOIN weld w ON w.id = s.weld_id WHERE w.weld_no = 'W-0' ORDER BY t_ms, variant`)
    expect(stored).toEqual([
      { t_ms: 0, variant: 0, current_a: 150, wire_feed_mpm: null, state: 2 },
      { t_ms: 50, variant: 0, current_a: 150, wire_feed_mpm: null, state: 1 },
      { t_ms: 50, variant: 1, current_a: 199, wire_feed_mpm: null, state: 1 },
    ])
    expect(
      toStoredSamples([sample(0, 1), sample(0, 2), sample(0, 1), sample(0, 3)]).map((s) => s.variant),
    ).toEqual([0, 1, 2])
  })

  it('stores late samples with the rest, and no samples past retention', async () => {
    const perWeld =
      await rows(`SELECT w.weld_no, count(s.weld_id)::int AS samples, count(s.state)::int AS states
      FROM weld w LEFT JOIN weld_sample s ON s.weld_id = w.id GROUP BY w.weld_no ORDER BY w.weld_no`)
    expect(perWeld).toEqual([
      { weld_no: 'W-0', samples: 3, states: 3 },
      { weld_no: 'W-1', samples: 4, states: 3 },
      { weld_no: 'W-2', samples: 0, states: 0 },
      { weld_no: 'W-3', samples: 4, states: 4 },
    ])
  })

  it('writes state spans, review revisions and one audit event per review', async () => {
    expect(await count(database.owner, 'weld_state_span')).toBe(3)
    const reviews = await rows(`SELECT revision, r.evaluation_no, decision, note, reviewer, reviewer_id
      FROM review r JOIN weld w ON w.id = r.weld_id WHERE w.weld_no = 'W-1' ORDER BY revision`)
    expect(reviews).toEqual([
      {
        revision: 1,
        evaluation_no: 2,
        decision: 'needs_data',
        note: 'first\tline\nsecond \\ line',
        reviewer: 'QA one',
        reviewer_id: 'seed:QA one',
      },
      {
        revision: 2,
        evaluation_no: 2,
        decision: 'accept',
        note: '',
        reviewer: 'QA two',
        reviewer_id: 'seed:QA two',
      },
    ])
    const events = await rows(`SELECT actor, actor_id, a.role, action, detail FROM audit_event a
      JOIN weld w ON w.id = a.weld_id WHERE w.weld_no = 'W-1' ORDER BY at`)
    expect(events).toMatchObject([
      { actor: 'QA one', actor_id: 'seed:QA one', role: 'qa', action: 'review_recorded' },
      { actor: 'QA two', actor_id: 'seed:QA two', detail: { revision: 2, evaluationNo: 2 } },
    ])
  })

  it('loading the same records again changes nothing', async () => {
    const tables = [
      'tenant',
      'cell',
      'wps',
      'wps_window',
      'weld',
      'weld_sample',
      'weld_state_span',
      'weld_evaluation',
      'weld_check',
      'weld_excursion',
      'weld_unverified_span',
      'weld_margin',
      'review',
      'audit_event',
    ]
    // One at a time: a pg client runs one query at once.
    const sizes = async () => {
      const found: number[] = []
      for (const table of tables) found.push(await count(database.owner, table))
      return found
    }
    const before = await sizes()
    const again = await loadRecords(database.owner, FAKE_REFERENCE, records(), fakeEvaluate, OPTIONS)
    expect(again).toMatchObject({ welds: 0, samples: 0, checks: 0, reviews: 0, skipped: 4 })
    expect(await sizes()).toEqual(before)
  })

  it('a batch that fails leaves nothing behind', async () => {
    const broken = [fakeWeld(10), fakeWeld(11, { stateSpans: [{ state: 'steady', startMs: 5, endMs: 5 }] })]
    await expect(
      loadRecords(database.owner, FAKE_REFERENCE, broken, fakeEvaluate, { seed: 7 }),
    ).rejects.toThrow(/check constraint/)
    expect(await count(database.owner, "weld WHERE weld_no IN ('W-10', 'W-11')")).toBe(0)
    expect(await count(database.owner, 'weld_sample')).toBe(11)
  })
})
