import type { ChunkReceipt, IngestSample, SampleChunk } from '@weld/contracts/ingest'
import type pg from 'pg'
import { invalidRequest, recordConflict } from '../errors.ts'
import { STATES, type SampleLocation } from '../queries/samples.ts'
import { appendEvaluation } from './evaluation.ts'
import type { LockedRecord } from './lock.ts'

/** One reading as it will be stored. */
type Reading = {
  tMs: number
  current: number | null
  voltage: number | null
  wireFeedSpeed: number | null
  travelSpeed: number | null
  state: number | null
}

export type NewRow = Reading & { variant: number }

/** The samples are stored with 32-bit precision, so they are compared with it. */
function single(value: number | null): number | null {
  if (value === null) return null
  const rounded = Math.fround(value)
  if (!Number.isFinite(rounded)) throw invalidRequest('A reading is out of range.')
  return rounded
}

function toReading(sample: IngestSample): Reading {
  return {
    tMs: sample.tMs,
    current: single(sample.current),
    voltage: single(sample.voltage),
    wireFeedSpeed: single(sample.wireFeedSpeed),
    travelSpeed: single(sample.travelSpeed),
    state: sample.state === null ? null : STATES.indexOf(sample.state),
  }
}

const identity = (reading: Reading) =>
  JSON.stringify([
    reading.current,
    reading.voltage,
    reading.wireFeedSpeed,
    reading.travelSpeed,
    reading.state,
  ])

/** What is already held for one instant. */
type Instant = { readings: Set<string>; nextVariant: number }

/**
 * AC7.1: an identical reading is dropped, a different one for the same instant becomes the next
 * variant. The same rule applies inside a chunk as against what is stored.
 */
export function mergeReadings(
  held: ReadonlyMap<number, Instant>,
  samples: readonly IngestSample[],
): { rows: NewRow[]; stored: number; repeated: number; conflicting: number } {
  const instants = new Map(
    [...held].map(([tMs, instant]) => [tMs, { ...instant, readings: new Set(instant.readings) }]),
  )
  const rows: NewRow[] = []
  let repeated = 0
  let conflicting = 0
  for (const reading of samples.map(toReading)) {
    const instant = instants.get(reading.tMs) ?? { readings: new Set<string>(), nextVariant: 0 }
    instants.set(reading.tMs, instant)
    const key = identity(reading)
    if (instant.readings.has(key)) {
      repeated += 1
      continue
    }
    if (instant.readings.size > 0) conflicting += 1
    instant.readings.add(key)
    rows.push({ ...reading, variant: instant.nextVariant })
    instant.nextVariant += 1
  }
  return { rows, stored: rows.length - conflicting, repeated, conflicting }
}

async function heldInstants(
  client: pg.PoolClient,
  location: SampleLocation,
  times: number[],
): Promise<Map<number, Instant>> {
  const result = await client.query<Reading & { variant: number }>(
    `SELECT t_ms AS "tMs", variant, current_a AS current, voltage_v AS voltage,
            wire_feed_mpm AS "wireFeedSpeed", travel_mm_s AS "travelSpeed", state
       FROM weld_sample
      WHERE recorded_on = $1::date AND weld_id = $2 AND t_ms = ANY($3::int[])`,
    [location.recordedOn, location.weldId, times],
  )
  const held = new Map<number, Instant>()
  for (const row of result.rows) {
    const instant = held.get(row.tMs) ?? { readings: new Set<string>(), nextVariant: 0 }
    held.set(row.tMs, instant)
    // What the database prints is the shortest form of the float; rounding brings it back.
    instant.readings.add(
      identity({
        ...row,
        current: single(row.current),
        voltage: single(row.voltage),
        wireFeedSpeed: single(row.wireFeedSpeed),
        travelSpeed: single(row.travelSpeed),
      }),
    )
    instant.nextVariant = Math.max(instant.nextVariant, row.variant + 1)
  }
  return held
}

async function insertRows(client: pg.PoolClient, record: LockedRecord, rows: NewRow[]): Promise<void> {
  const column = <K extends keyof NewRow>(name: K) => rows.map((row) => row[name])
  await client.query(
    `INSERT INTO weld_sample (tenant_id, recorded_on, weld_id, t_ms, variant, current_a, voltage_v,
                              wire_feed_mpm, travel_mm_s, state)
     SELECT $1, $2::date, $3, *
       FROM unnest($4::int[], $5::smallint[], $6::real[], $7::real[], $8::real[], $9::real[], $10::smallint[])`,
    [
      record.tenantId,
      record.recordedOn,
      record.id,
      column('tMs'),
      column('variant'),
      column('current'),
      column('voltage'),
      column('wireFeedSpeed'),
      column('travelSpeed'),
      column('state'),
    ],
  )
}

/** Stores one chunk. The caller holds the lock on the weld row, so chunks of one weld queue up. */
export async function storeChunk(
  client: pg.PoolClient,
  record: LockedRecord,
  chunk: SampleChunk,
): Promise<ChunkReceipt> {
  // AC8.2: once the partition is dropped, a late sample could only produce a misleading evaluation.
  if (!record.rawAvailable) throw recordConflict('The raw data of this record has expired.')
  const location = { weldId: record.id, recordedOn: record.recordedOn }
  const held = await heldInstants(
    client,
    location,
    chunk.samples.map((sample) => sample.tMs),
  )
  const { rows, ...receipt } = mergeReadings(held, chunk.samples)
  if (rows.length === 0) return { ...receipt, reevaluated: false }

  await insertRows(client, record, rows)
  // AC7.2: something new after close means the stored result no longer describes the record.
  if (record.closed && record.durationMs !== null) {
    await appendEvaluation(client, record, { durationMs: record.durationMs, late: true })
    return { ...receipt, reevaluated: true }
  }
  await client.query('UPDATE weld SET last_ingested_at = clock_timestamp() WHERE id = $1', [record.id])
  return { ...receipt, reevaluated: false }
}
