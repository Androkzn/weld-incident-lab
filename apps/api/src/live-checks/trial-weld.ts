import { randomUUID } from 'node:crypto'
import type { Parameter, ProcessWindow, RuleThresholds } from '@weld/contracts'
import type { ChunkReceipt, IngestSample, RecordStatus } from '@weld/contracts/ingest'
import { evaluateWeld, type Evaluation, type Sample } from '@weld/core'
import type pg from 'pg'
import type { Tenant, Transactions } from '../database.ts'
import { storeChunk } from '../ingest/chunk.ts'
import { closeRecord } from '../ingest/close.ts'
import { lockRecord, type LockedRecord } from '../ingest/lock.ts'
import { openRecord } from '../ingest/open.ts'
import { readSamples, readStateSpans } from '../queries/samples.ts'

const INTERVAL_MS = 50
const DURATION_MS = 12_000

/** The part of the weld the proofs are about: here the current drops, or the samples are missing. */
export const STRETCH = { startMs: 6000, endMs: 8000 }
export const inStretch = ({ tMs }: IngestSample) => tMs >= STRETCH.startMs && tMs <= STRETCH.endMs

type Shop = {
  cell: string
  hasStateTimeline: boolean
  code: string
  revision: number
  /** The steady window of each parameter. */
  limits: Record<Parameter, { min: number; max: number }>
  startedAt: Date
}

/**
 * The first cell of the shop that measures all four parameters, and a procedure with a window for each.
 * The weld starts when the newest one did: the partition of that month exists, and creating one locks
 * the sample table for everybody. In a demo older than a year it does not, but an older start is refused.
 */
async function shopOf(client: pg.PoolClient): Promise<Shop> {
  const result = await client.query<Shop>(
    `SELECT c.name AS cell, s.has_state_timeline AS "hasStateTimeline", p.code, p.revision,
            jsonb_object_agg(x.parameter, jsonb_build_object('min', x.min_value, 'max', x.max_value)) AS limits,
            (SELECT greatest(max(started_at), now() - interval '1 year') FROM weld) AS "startedAt"
       FROM cell c
       JOIN source_class s ON s.code = c.source_class
      CROSS JOIN wps p
       JOIN wps_window x ON x.wps_id = p.id AND x.state = 'steady' AND x.parameter = ANY(s.parameters)
      GROUP BY c.id, s.code, p.id
     HAVING count(*) = 4
      ORDER BY c.name, p.code, p.revision DESC
      LIMIT 1`,
  )
  const [shop] = result.rows
  if (!shop) throw new Error('No cell and procedure of this shop cover all four parameters')
  return shop
}

/** Every reading in the middle of its window. */
function normalSamples({ limits, hasStateTimeline }: Shop): IngestSample[] {
  const middle = ({ min, max }: { min: number; max: number }) => (min + max) / 2
  return Array.from({ length: DURATION_MS / INTERVAL_MS }, (_, index) => ({
    tMs: index * INTERVAL_MS,
    current: middle(limits.current),
    voltage: middle(limits.voltage),
    wireFeedSpeed: middle(limits.wire_feed_speed),
    travelSpeed: middle(limits.travel_speed),
    state: hasStateTimeline ? 'steady' : null,
  }))
}

/** What the database holds about the weld after a step. */
type Outcome = Pick<LockedRecord, 'status' | 'evaluationNo' | 'revisedAfterLateData'> &
  Pick<Evaluation, 'checks' | 'excursions'> & { samples: Sample[] }

/**
 * The ingestion login may write the results of an evaluation but not read them (AC6.5). So the status is
 * read from the weld, and place and reason come from D12: an evaluation can be repeated from what is
 * stored with it.
 */
async function outcomeOf(client: pg.PoolClient, record: LockedRecord): Promise<Outcome> {
  const stored = await client.query<{
    version: string
    thresholds: RuleThresholds
    windows: ProcessWindow[]
  }>(
    `SELECT rule_version AS version, thresholds, windows
       FROM weld_evaluation WHERE weld_id = $1 AND evaluation_no = $2`,
    [record.id, record.evaluationNo],
  )
  const [evaluation] = stored.rows
  if (!evaluation) throw new Error(`The trial weld has no stored evaluation ${record.evaluationNo}`)
  const { windows, ...rule } = evaluation
  const samples = await readSamples(client, { weldId: record.id, recordedOn: record.recordedOn })
  const stateSpans = await readStateSpans(client, record.id)
  const input = { ...record, durationMs: DURATION_MS, samples, stateSpans, windows, rule }
  const { checks, excursions } = evaluateWeld(input)
  const { status, evaluationNo, revisedAfterLateData } = record
  return { status, evaluationNo, revisedAfterLateData, checks, excursions, samples }
}

export type TrialWeld = {
  /** Every reading inside its window. */
  normal: IngestSample[]
  /** The same, but in the stretch the current is below its limit by the width of the window. */
  dropped: IngestSample[]
  send(samples: IngestSample[]): Promise<ChunkReceipt>
  close(): Promise<RecordStatus>
  outcome(): Promise<Outcome>
}

/** Opens a made-up weld of this shop through the real ingestion, inside the transaction of `client`. */
export async function openTrialWeld(client: pg.PoolClient, tenant: Tenant): Promise<TrialWeld> {
  const shop = await shopOf(client)
  // openRecord opens two transactions and commits both. Here they join the one that is rolled back.
  const joined: Transactions = { withTenant: (_slug, _mode, work) => work(client, tenant) }
  const cell = { sub: 'live-check', tenant: tenant.slug, cell: shop.cell }
  const { uid } = await openRecord(joined, cell, {
    weldNo: `LIVE-${randomUUID().slice(0, 8).toUpperCase()}`,
    procedure: { code: shop.code, revision: shop.revision },
    job: 'LIVE-CHECK',
    part: 'LIVE-CHECK',
    joint: 'LIVE-CHECK',
    pass: 1,
    operator: null,
    softwareVersion: 'live-check',
    wireBatch: 'WB-9001',
    startedAt: shop.startedAt.toISOString(),
    sampleIntervalMs: INTERVAL_MS,
    video: null,
  })
  // As for a real cell, every call reads the state of the weld again.
  const locked = () => lockRecord(client, { tenantId: tenant.id, uid, cell: shop.cell })

  const normal = normalSamples(shop)
  const { min, max } = shop.limits.current
  const lowCurrent = min - (max - min)
  return {
    normal,
    dropped: normal.map((sample) => (inStretch(sample) ? { ...sample, current: lowCurrent } : sample)),
    send: async (samples) => storeChunk(client, await locked(), { seq: 0, samples }),
    close: async () =>
      closeRecord(client, await locked(), {
        durationMs: DURATION_MS,
        stateSpans: shop.hasStateTimeline ? [{ state: 'steady', startMs: 0, endMs: DURATION_MS }] : null,
      }),
    outcome: async () => outcomeOf(client, await locked()),
  }
}
