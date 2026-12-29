import { createHash } from 'node:crypto'
import type pg from 'pg'
import { DEFAULT_RULE, type Rule } from '@weld/core'
import type { GeneratedWeld, ReferenceData } from '@weld/synth'
import { copyRows, type CopyValue } from './copy.ts'
import { prepareWeld, type Evaluate, type PreparedWeld } from './prepare.ts'
import { upsertPlaybooks } from './playbook.ts'
import { upsertReference, type ReferenceIds } from './reference.ts'
import { STATE_CODE } from './samples.ts'
import type { SeedReport } from './seed.ts'
import { weldUid } from './uid.ts'

export type LoadOptions = {
  seed: number
  /** The rule the injected evaluate function applies; stored with every check (D12). */
  rule?: Rule
  onProgress?: (done: { welds: number; samples: number }) => void
  /** A batch is one transaction. It closes at whichever limit is reached first. */
  batchWelds?: number
  batchSamples?: number
}

export type LoadReport = SeedReport & {
  /** Records that were already in the database and were left as they were. */
  skipped: number
}

type Counts = Omit<LoadReport, 'elapsedMs'>

type InsertedWeld = PreparedWeld & { id: string; tenantId: number; recordedOn: string }

type Context = {
  client: pg.ClientBase
  ids: ReferenceIds
  seed: number
  rule: Rule
  /** Months whose raw partition is known to exist. */
  months: Set<string>
}

const DEFAULT_BATCH_WELDS = 500
const DEFAULT_BATCH_SAMPLES = 200_000

const LOADED_TABLES = [
  'tenant',
  'source_class',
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
  'weld_margin_day',
  'review',
  'audit_event',
]

/** Never `demo:`, so that a demo reset leaves seeded decisions alone. */
const seededActorId = (reviewer: string): string => `seed:${reviewer}`

const recordedOn = (weld: GeneratedWeld): string => weld.startedAt.toISOString().slice(0, 10)

export async function inTransaction<T>(client: pg.ClientBase, work: () => Promise<T>): Promise<T> {
  await client.query('BEGIN')
  try {
    const result = await work()
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  }
}

function weldRow({ ids, seed }: Context, prepared: PreparedWeld) {
  const { weld, latest, closedAt } = prepared
  const { evaluation } = latest
  const review = prepared.reviews.at(-1)
  return {
    uid: weldUid(seed, weld.tenant, weld.weldNo),
    tenant_id: ids.tenant(weld.tenant),
    cell_id: ids.cell(weld.tenant, weld.cell),
    wps_id: weld.procedure ? ids.procedure(weld.tenant, weld.procedure.code, weld.procedure.revision) : null,
    weld_no: weld.weldNo,
    job: weld.job,
    part: weld.part,
    joint: weld.joint,
    pass: weld.pass,
    operator: weld.operator,
    software_version: weld.softwareVersion,
    wire_batch: weld.wireBatch,
    started_at: weld.startedAt.toISOString(),
    duration_ms: weld.durationMs,
    closed_at: closedAt.toISOString(),
    sample_interval_ms: weld.sampleIntervalMs,
    raw_available: weld.rawRetained,
    video_key: weld.video?.key ?? null,
    video_offset_ms: weld.video?.offsetMs ?? null,
    last_ingested_at: latest.computedAt.toISOString(),
    evaluation_no: latest.evaluationNo,
    check_status: evaluation.status,
    check_scope: evaluation.scope,
    longest_excursion_ms: evaluation.longestExcursionMs,
    severity: evaluation.severity,
    revised_after_late_data: weld.lateSamples.length > 0,
    review_decision: review?.decision ?? null,
    review_evaluation_no: review?.evaluationNo ?? null,
  }
}

const WELD_COLUMNS = `uid uuid, tenant_id int, cell_id int, wps_id int, weld_no text, job text, part text,
  joint text, pass smallint, operator text, software_version text, wire_batch text, started_at timestamptz,
  duration_ms int, closed_at timestamptz, sample_interval_ms smallint, raw_available boolean, video_key text,
  video_offset_ms int, last_ingested_at timestamptz, evaluation_no int, check_status text,
  check_scope text, longest_excursion_ms int, severity int, revised_after_late_data boolean, review_decision text,
  review_evaluation_no int`

/**
 * Inserts the weld rows and returns the ones that are new. A weld that already exists is skipped
 * with all of its children, so loading a slice twice never duplicates anything.
 */
async function insertWelds(context: Context, batch: PreparedWeld[]): Promise<InsertedWeld[]> {
  const rows = batch.map((prepared) => weldRow(context, prepared))
  const names = Object.keys(rows[0] ?? {}).join(', ')
  const result = await context.client.query<{ id: string; uid: string; tenant_id: number }>(
    `INSERT INTO weld (${names})
     SELECT ${names} FROM jsonb_to_recordset($1::jsonb) AS record(${WELD_COLUMNS})
     ON CONFLICT DO NOTHING
     RETURNING id, uid, tenant_id`,
    [JSON.stringify(rows)],
  )
  const added = new Map(result.rows.map((row) => [row.uid, row]))
  const inserted: InsertedWeld[] = []
  for (const prepared of batch) {
    const uid = weldUid(context.seed, prepared.weld.tenant, prepared.weld.weldNo)
    const row = added.get(uid)
    if (!row) continue
    added.delete(uid)
    inserted.push({
      ...prepared,
      id: row.id,
      tenantId: row.tenant_id,
      recordedOn: recordedOn(prepared.weld),
    })
  }
  return inserted
}

type SampledWeld = Pick<PreparedWeld, 'samples'> & { id: string; tenantId: number; recordedOn: string }

function* sampleRows(welds: Iterable<SampledWeld>): Generator<CopyValue[]> {
  for (const { id, tenantId, recordedOn: day, samples } of welds) {
    for (const sample of samples) {
      yield [
        tenantId,
        day,
        id,
        sample.tMs,
        sample.variant,
        sample.current,
        sample.voltage,
        sample.wireFeedSpeed,
        sample.travelSpeed,
        sample.state === null ? null : STATE_CODE[sample.state],
      ]
    }
  }
}

/** Stores the raw readings of welds that have none stored. */
export const copySamples = (client: pg.ClientBase, welds: Iterable<SampledWeld>): Promise<number> =>
  copyRows(
    client,
    'weld_sample',
    [
      'tenant_id',
      'recorded_on',
      'weld_id',
      't_ms',
      'variant',
      'current_a',
      'voltage_v',
      'wire_feed_mpm',
      'travel_mm_s',
      'state',
    ],
    sampleRows(welds),
  )

function* stateSpanRows(welds: InsertedWeld[]): Generator<CopyValue[]> {
  for (const { id, tenantId, weld } of welds) {
    for (const span of weld.stateSpans ?? []) {
      yield [tenantId, id, span.state, span.startMs, span.endMs]
    }
  }
}

function* evaluationRows(welds: InsertedWeld[], rule: Rule): Generator<CopyValue[]> {
  const thresholds = JSON.stringify(rule.thresholds)
  for (const { id, tenantId, evaluations } of welds) {
    for (const { evaluationNo, computedAt, evaluation, windows, samplesSha256 } of evaluations) {
      yield [
        tenantId,
        id,
        evaluationNo,
        rule.version,
        thresholds,
        JSON.stringify(windows),
        evaluation.status,
        evaluation.scope,
        evaluation.longestExcursionMs,
        samplesSha256,
        computedAt,
      ]
    }
  }
}

function* checkRows(welds: InsertedWeld[]): Generator<CopyValue[]> {
  for (const { id, tenantId, evaluations } of welds) {
    for (const { evaluationNo, evaluation } of evaluations) {
      for (const check of evaluation.checks) {
        yield [
          tenantId,
          id,
          evaluationNo,
          check.parameter,
          check.status,
          check.reason,
          check.coveragePct,
          check.outsidePct,
          check.ticksExpected,
          check.ticksValid,
          check.conflictCount,
          check.longestGapMs,
          check.excursionCount,
          check.longestExcursionMs,
          check.worstDeviationPct,
        ]
      }
    }
  }
}

function* unverifiedSpanRows(welds: InsertedWeld[]): Generator<CopyValue[]> {
  for (const { id, tenantId, evaluations } of welds) {
    for (const { evaluationNo, evaluation } of evaluations) {
      for (const span of evaluation.unverifiedSpans) {
        yield [tenantId, id, evaluationNo, span.parameter, span.startMs, span.endMs, span.reason]
      }
    }
  }
}

function* excursionRows(welds: InsertedWeld[]): Generator<CopyValue[]> {
  for (const { id, tenantId, evaluations } of welds) {
    for (const { evaluationNo, evaluation } of evaluations) {
      for (const excursion of evaluation.excursions) {
        yield [
          tenantId,
          id,
          evaluationNo,
          excursion.parameter,
          excursion.state,
          excursion.startMs,
          excursion.endMs,
          excursion.direction,
          excursion.extreme,
          excursion.limit,
        ]
      }
    }
  }
}

/** D14 looks at recent days only, so records past raw retention store no margins. */
function* marginRows(welds: InsertedWeld[]): Generator<CopyValue[]> {
  for (const { id, tenantId, weld, evaluations } of welds) {
    if (!weld.rawRetained) continue
    for (const { evaluationNo, evaluation } of evaluations) {
      for (const { parameter, abovePct, belowPct } of evaluation.margins) {
        yield [tenantId, id, evaluationNo, parameter, abovePct, belowPct]
      }
    }
  }
}

function* reviewRows(welds: InsertedWeld[], seed: number): Generator<CopyValue[]> {
  for (const { id, tenantId, weld, reviews } of welds) {
    for (const [position, review] of reviews.entries()) {
      const revision = position + 1
      const body = JSON.stringify({ decision: review.decision, note: review.note })
      yield [
        tenantId,
        id,
        revision,
        review.evaluationNo,
        review.decision,
        review.note,
        review.reviewer,
        seededActorId(review.reviewer),
        `seed:${weldUid(seed, weld.tenant, weld.weldNo)}:${revision}`,
        createHash('sha256').update(body).digest('hex'),
        review.at,
      ]
    }
  }
}

function* auditRows(welds: InsertedWeld[]): Generator<CopyValue[]> {
  for (const { id, tenantId, reviews } of welds) {
    for (const [position, review] of reviews.entries()) {
      const detail = {
        revision: position + 1,
        evaluationNo: review.evaluationNo,
        decision: review.decision,
        synthetic: true,
      }
      yield [
        tenantId,
        review.reviewer,
        seededActorId(review.reviewer),
        'qa',
        'review_recorded',
        id,
        JSON.stringify(detail),
        review.at,
      ]
    }
  }
}

async function ensurePartitions(context: Context, batch: PreparedWeld[]): Promise<void> {
  for (const { weld, samples } of batch) {
    if (!samples.length) continue
    const month = `${recordedOn(weld).slice(0, 7)}-01`
    if (context.months.has(month)) continue
    await context.client.query('SELECT ensure_sample_partition($1::date)', [month])
    context.months.add(month)
  }
}

async function loadBatch(context: Context, batch: PreparedWeld[], counts: Counts): Promise<void> {
  const { client, rule, seed } = context
  await ensurePartitions(context, batch)
  await inTransaction(client, async () => {
    const welds = await insertWelds(context, batch)
    counts.welds += welds.length
    counts.skipped += batch.length - welds.length
    counts.samples += await copySamples(client, welds)
    await copyRows(
      client,
      'weld_state_span',
      ['tenant_id', 'weld_id', 'state', 'start_ms', 'end_ms'],
      stateSpanRows(welds),
    )
    await copyRows(
      client,
      'weld_evaluation',
      [
        'tenant_id',
        'weld_id',
        'evaluation_no',
        'rule_version',
        'thresholds',
        'windows',
        'check_status',
        'check_scope',
        'longest_excursion_ms',
        'samples_sha256',
        'computed_at',
      ],
      evaluationRows(welds, rule),
    )
    counts.checks += await copyRows(
      client,
      'weld_check',
      [
        'tenant_id',
        'weld_id',
        'evaluation_no',
        'parameter',
        'status',
        'reason',
        'coverage_pct',
        'outside_pct',
        'ticks_expected',
        'ticks_valid',
        'conflict_count',
        'longest_gap_ms',
        'excursion_count',
        'longest_excursion_ms',
        'worst_deviation_pct',
      ],
      checkRows(welds),
    )
    await copyRows(
      client,
      'weld_unverified_span',
      ['tenant_id', 'weld_id', 'evaluation_no', 'parameter', 'start_ms', 'end_ms', 'reason'],
      unverifiedSpanRows(welds),
    )
    await copyRows(
      client,
      'weld_margin',
      ['tenant_id', 'weld_id', 'evaluation_no', 'parameter', 'above_pct', 'below_pct'],
      marginRows(welds),
    )
    await client.query('SELECT refresh_margin_days($1::bigint[])', [welds.map(({ id }) => id)])
    counts.excursions += await copyRows(
      client,
      'weld_excursion',
      [
        'tenant_id',
        'weld_id',
        'evaluation_no',
        'parameter',
        'state',
        'start_ms',
        'end_ms',
        'direction',
        'extreme_value',
        'limit_value',
      ],
      excursionRows(welds),
    )
    counts.reviews += await copyRows(
      client,
      'review',
      [
        'tenant_id',
        'weld_id',
        'revision',
        'evaluation_no',
        'decision',
        'note',
        'reviewer',
        'reviewer_id',
        'idempotency_key',
        'body_hash',
        'created_at',
      ],
      reviewRows(welds, seed),
    )
    await copyRows(
      client,
      'audit_event',
      ['tenant_id', 'actor', 'actor_id', 'role', 'action', 'weld_id', 'detail', 'at'],
      auditRows(welds),
    )
  })
}

/** The reference rows alone: names, descriptions, cells, new revisions and playbooks. Records stay as they are. */
export const loadReference = (client: pg.ClientBase, reference: ReferenceData): Promise<ReferenceIds> =>
  inTransaction(client, async () => {
    const ids = await upsertReference(client, reference)
    await upsertPlaybooks(client, reference, ids)
    return ids
  })

/**
 * Loads records into a migrated database. `client` must belong to the schema owner. Records are
 * consumed one batch at a time, so memory does not grow with the size of the load. A batch is
 * atomic; a load that stopped half way can be run again and continues where it left off.
 */
export async function loadRecords(
  client: pg.ClientBase,
  reference: ReferenceData,
  records: Iterable<GeneratedWeld>,
  evaluate: Evaluate,
  options: LoadOptions,
): Promise<LoadReport> {
  const started = performance.now()
  const batchWelds = options.batchWelds ?? DEFAULT_BATCH_WELDS
  const batchSamples = options.batchSamples ?? DEFAULT_BATCH_SAMPLES
  const context: Context = {
    client,
    ids: await loadReference(client, reference),
    seed: options.seed,
    rule: options.rule ?? DEFAULT_RULE,
    months: new Set(),
  }
  const counts: Counts = { welds: 0, samples: 0, checks: 0, excursions: 0, reviews: 0, skipped: 0 }
  let batch: PreparedWeld[] = []
  let buffered = 0

  const flush = async (): Promise<void> => {
    if (!batch.length) return
    await loadBatch(context, batch, counts)
    batch = []
    buffered = 0
    options.onProgress?.({ welds: counts.welds, samples: counts.samples })
  }

  for (const record of records) {
    const prepared = prepareWeld(record, evaluate)
    batch.push(prepared)
    buffered += prepared.samples.length
    if (batch.length >= batchWelds || buffered >= batchSamples) await flush()
  }
  await flush()
  // The planner needs statistics, and index-only scans need the visibility map, before the first query
  // and not whenever autovacuum gets to them.
  await client.query(`VACUUM (ANALYZE) ${LOADED_TABLES.join(', ')}`)
  return { ...counts, elapsedMs: Math.round(performance.now() - started) }
}
