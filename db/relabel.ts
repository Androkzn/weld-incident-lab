import pg from 'pg'
import {
  generateWelds,
  isWorn,
  PLANTED_LAST_PART,
  PLANTED_VERSION,
  PROFILE_PLAN,
  referenceData,
  type GeneratedWeld,
  type SeedProfile,
} from '@weld/synth'
import { setAppendOnly } from './append-only.ts'
import { addSeededClosing } from './closing.ts'
import { evaluatorFor } from './evaluate.ts'
import { copySamples, inTransaction } from './load.ts'
import { prepareWeld, type PreparedWeld } from './prepare.ts'
import { weldUid } from './uid.ts'

export type RelabelOptions = {
  /** Connection string of the schema owner. */
  connectionString: string
  profile: SeedProfile
  /** The seed the database was loaded with. Default 2026. */
  seed?: number
  /** Moves only the times of the generated records, which are not used, so any instant gives the same result. */
  now?: Date
}

export type RelabelReport = {
  /** Welds that got the planted software version. */
  relabelled: number
  /** Welds that got another wire batch than they had, or their first. */
  wireBatches: number
  /** Rows added to weld_margin for welds whose readings stay as they are. */
  margins: number
  /** Welds that got the readings of the planted wear. */
  worn: number
  /** 1 when the seeded closing was missing. */
  closings: number
}

type Stored = {
  id: string
  uid: string
  tenantId: number
  recordedOn: string
  evaluationNo: number
  rawAvailable: boolean
  softwareVersion: string
  /** One per evaluation, oldest first. */
  digests: string[]
  lacksMargins: boolean
}

type Changed = { stored: Stored; prepared: PreparedWeld }

/** Records looked at together. */
const CHUNK_WELDS = 1_000
/** Welds whose readings change in one transaction, because writers wait for it. */
const WORN_BATCH_WELDS = 250
const REPLACED_TABLES = ['weld_evaluation', 'weld_margin']

/** All but the wire batch can change in the newest records only: the planted version and what keeps raw samples. */
function firstIndex(profile: SeedProfile): number {
  const { welds, days, rawRetentionDays } = PROFILE_PLAN[profile]
  // One day more, because the age of a record only roughly follows from its index.
  const part = Math.max(PLANTED_LAST_PART, (rawRetentionDays + 1) / days)
  return Math.floor(welds * (1 - Math.min(1, part)))
}

function* inChunks<T>(items: Iterable<T>, size: number): Generator<T[]> {
  let chunk: T[] = []
  for (const item of items) {
    chunk.push(item)
    if (chunk.length === size) {
      yield chunk
      chunk = []
    }
  }
  if (chunk.length) yield chunk
}

async function readStored(client: pg.ClientBase, uids: string[]): Promise<Map<string, Stored>> {
  // A signal in window has a margin, so one without says that the evaluation was stored before 0015.
  const result = await client.query<Stored>(
    `SELECT w.id, w.uid, w.tenant_id AS "tenantId", w.recorded_on::text AS "recordedOn",
            w.evaluation_no AS "evaluationNo", w.raw_available AS "rawAvailable",
            w.software_version AS "softwareVersion",
            ARRAY(SELECT e.samples_sha256 FROM weld_evaluation e
                   WHERE e.weld_id = w.id ORDER BY e.evaluation_no) AS digests,
            EXISTS (SELECT 1 FROM weld_check k
                     WHERE k.weld_id = w.id AND k.status = 'in_window'
                       AND NOT EXISTS (SELECT 1 FROM weld_margin m
                                        WHERE m.weld_id = k.weld_id AND m.evaluation_no = k.evaluation_no
                                          AND m.parameter = k.parameter)) AS "lacksMargins"
       FROM weld w WHERE w.uid = ANY($1::uuid[])`,
    [uids],
  )
  return new Map(result.rows.map((row) => [row.uid, row]))
}

async function insertMargins(client: pg.ClientBase, welds: readonly Changed[]): Promise<number> {
  const rows = welds.flatMap(({ stored, prepared }) =>
    prepared.evaluations.flatMap(({ evaluationNo, evaluation }) =>
      evaluation.margins.map((margin) => ({
        tenant_id: stored.tenantId,
        weld_id: stored.id,
        evaluation_no: evaluationNo,
        parameter: margin.parameter,
        above_pct: margin.abovePct,
        below_pct: margin.belowPct,
      })),
    ),
  )
  if (!rows.length) return 0
  const result = await client.query(
    `INSERT INTO weld_margin (tenant_id, weld_id, evaluation_no, parameter, above_pct, below_pct)
     SELECT * FROM jsonb_to_recordset($1::jsonb) AS margin(
       tenant_id int, weld_id bigint, evaluation_no int, parameter text, above_pct real, below_pct real)
     ON CONFLICT DO NOTHING`,
    [JSON.stringify(rows)],
  )
  await client.query('SELECT refresh_margin_days($1::bigint[])', [welds.map(({ stored }) => stored.id)])
  return result.rowCount ?? 0
}

/**
 * Every record has a wire batch, not only the newest. One short statement per chunk, so that ingestion and
 * decisions wait for a moment at most. Rows that are right already are not written.
 */
async function updateWireBatches(
  client: pg.ClientBase,
  uids: readonly string[],
  chunk: readonly GeneratedWeld[],
): Promise<number> {
  const result = await client.query(
    `UPDATE weld w SET wire_batch = g.wire_batch
       FROM unnest($1::uuid[], $2::text[]) AS g(uid, wire_batch)
      WHERE w.uid = g.uid AND w.wire_batch IS DISTINCT FROM g.wire_batch`,
    [uids, chunk.map((weld) => weld.wireBatch)],
  )
  return result.rowCount ?? 0
}

/** Locks the welds against ingestion and decisions, and drops those with a new evaluation since they were read. */
async function lockUnchanged(client: pg.ClientBase, batch: readonly Changed[]): Promise<Changed[]> {
  const result = await client.query<{ id: string; evaluation_no: number }>(
    'SELECT id, evaluation_no FROM weld WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE',
    [batch.map(({ stored }) => stored.id)],
  )
  const evaluationNo = new Map(result.rows.map((row) => [row.id, row.evaluation_no]))
  return batch.filter(({ stored }) => evaluationNo.get(stored.id) === stored.evaluationNo)
}

/**
 * Gives worn records their readings. The wear changes no result (AC18.4), so of an evaluation only the digest
 * of what it read and its margins change. Readers see the old weld or the new one, never a mixture.
 */
async function replaceReadings(client: pg.ClientBase, batch: readonly Changed[]): Promise<number> {
  return inTransaction(client, async () => {
    await client.query("SET LOCAL lock_timeout = '10s'")
    const welds = await lockUnchanged(client, batch)
    const ids = welds.map(({ stored }) => stored.id)
    // The days let the server skip the other partitions and use the primary key.
    await client.query(
      'DELETE FROM weld_sample WHERE recorded_on = ANY($1::date[]) AND weld_id = ANY($2::bigint[])',
      [[...new Set(welds.map(({ stored }) => stored.recordedOn))], ids],
    )
    await copySamples(
      client,
      welds.map(({ stored, prepared }) => ({ ...stored, samples: prepared.samples })),
    )
    const digests = welds.flatMap(({ stored, prepared }) =>
      prepared.evaluations.map(({ evaluationNo, samplesSha256 }) => ({
        weld_id: stored.id,
        evaluation_no: evaluationNo,
        sha256: samplesSha256,
      })),
    )
    // As late as possible: from here on every other writer of these tables waits.
    await setAppendOnly(client, 'DISABLE', REPLACED_TABLES)
    await client.query(
      `UPDATE weld_evaluation e SET samples_sha256 = d.sha256
         FROM jsonb_to_recordset($1::jsonb) AS d(weld_id bigint, evaluation_no int, sha256 text)
        WHERE e.weld_id = d.weld_id AND e.evaluation_no = d.evaluation_no`,
      [JSON.stringify(digests)],
    )
    await client.query('DELETE FROM weld_margin WHERE weld_id = ANY($1::bigint[])', [ids])
    await insertMargins(client, welds)
    await setAppendOnly(client, 'ENABLE', REPLACED_TABLES)
    return welds.length
  })
}

/** Whether every stored evaluation is one of the generated record. Late data from anyone else adds another. */
function isAsGenerated(weld: GeneratedWeld, { evaluationNo, digests }: Stored): boolean {
  const generated = weld.lateSamples.length > 0 ? 2 : 1
  return evaluationNo === generated && digests.length === generated
}

/**
 * Brings the records of a seeded database to what the generator gives today, without loading them again:
 * the planted software version (spec D13), the wire batches (AC16.8), the margins (D14), the planted wear and
 * the seeded closing (AC18.4). No result or decision changes. Safe on a live site and safe to repeat: a run that stopped half
 * way is continued by the next one.
 */
export async function relabel(options: RelabelOptions): Promise<RelabelReport> {
  const { profile } = options
  const seed = options.seed ?? 2026
  const evaluate = evaluatorFor(referenceData())
  const records = generateWelds({ profile, seed, now: options.now ?? new Date() })
  const newestFrom = firstIndex(profile)
  const report: RelabelReport = { relabelled: 0, wireBatches: 0, margins: 0, worn: 0, closings: 0 }

  const client = new pg.Client({ connectionString: options.connectionString })
  await client.connect()
  try {
    for (const chunk of inChunks(records, CHUNK_WELDS)) {
      const uidOf = (weld: GeneratedWeld) => weldUid(seed, weld.tenant, weld.weldNo)
      const uids = chunk.map(uidOf)
      report.wireBatches += await updateWireBatches(client, uids, chunk)
      if ((chunk.at(-1)?.index ?? 0) < newestFrom) continue

      const storedByUid = await readStored(client, uids)
      const toRelabel: string[] = []
      const toMeasure: Changed[] = []
      const toWear: Changed[] = []
      for (const weld of chunk) {
        const stored = storedByUid.get(uidOf(weld))
        if (!stored) continue
        if (weld.softwareVersion === PLANTED_VERSION && stored.softwareVersion !== PLANTED_VERSION) {
          toRelabel.push(stored.id)
        }
        if (!stored.rawAvailable || !isAsGenerated(weld, stored)) continue
        const worn = isWorn(profile, weld)
        if (!worn && !stored.lacksMargins) continue
        // The database decided at the load which records keep their samples, not the instant of this run.
        const prepared = prepareWeld({ ...weld, rawRetained: true }, evaluate)
        const isSame = prepared.evaluations.every(
          ({ samplesSha256 }, position) => samplesSha256 === stored.digests[position],
        )
        if (worn && !isSame) toWear.push({ stored, prepared })
        // Margins of other readings than the stored ones would be wrong.
        else if (isSame && stored.lacksMargins) toMeasure.push({ stored, prepared })
      }

      if (toRelabel.length) {
        const result = await client.query(
          'UPDATE weld SET software_version = $1 WHERE id = ANY($2::bigint[])',
          [PLANTED_VERSION, toRelabel],
        )
        report.relabelled += result.rowCount ?? 0
      }
      report.margins += await inTransaction(client, () => insertMargins(client, toMeasure))
      for (const batch of inChunks(toWear, WORN_BATCH_WELDS)) {
        report.worn += await replaceReadings(client, batch)
      }
    }
    report.closings = await addSeededClosing(client, seed)
    // Every weld may have been written again: remove the old rows, and let index-only scans work at once.
    if (report.relabelled || report.wireBatches) await client.query('VACUUM (ANALYZE) weld')
    if (report.margins || report.worn) await client.query('VACUUM (ANALYZE) weld_margin, weld_margin_day')
    return report
  } finally {
    await client.end()
  }
}
