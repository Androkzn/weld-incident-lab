import {
  PARAMETER_UNIT,
  type Parameter,
  type SignalSeries,
  type Signals,
  type SignalsQuery,
} from '@weld/contracts'
import type pg from 'pg'
import { invalidRequest, notFound } from '../errors.ts'

const COLUMN: Record<Parameter, string> = {
  current: 'current_a',
  voltage: 'voltage_v',
  wire_feed_speed: 'wire_feed_mpm',
  travel_speed: 'travel_mm_s',
}
const PARAMETERS = Object.keys(COLUMN) as Parameter[]

/** min and max of every parameter. Conflicting variants of an instant both fall inside the envelope. */
const ENVELOPE = PARAMETERS.map(
  (name) => `min(${COLUMN[name]}) AS ${name}_min, max(${COLUMN[name]}) AS ${name}_max`,
).join(', ')

type EnvelopeRow = { t: number } & Record<`${Parameter}_${'min' | 'max'}`, number | null>

type Target = {
  id: string
  evaluation_no: number
  duration_ms: number
  sample_interval_ms: number
  recorded_on: string
  raw_available: boolean
  parameters: Parameter[]
}

/** The part of the weld asked for. `lastMs` is null when nothing limits the end. */
type Range = { fromMs: number; toMs: number; lastMs: number | null }

/** recorded_on is the partition key: passing it keeps the read inside one month. */
const IN_RANGE =
  'recorded_on = $1::date AND weld_id = $2 AND t_ms >= $3::int AND ($4::int IS NULL OR t_ms <= $4)'

const rangeValues = (weld: Target, range: Range) => [weld.recorded_on, weld.id, range.fromMs, range.lastMs]

async function asRecorded(client: pg.PoolClient, weld: Target, range: Range): Promise<EnvelopeRow[]> {
  const result = await client.query<EnvelopeRow>(
    `SELECT t_ms AS t, ${ENVELOPE} FROM weld_sample WHERE ${IN_RANGE} GROUP BY t_ms ORDER BY t_ms`,
    rangeValues(weld, range),
  )
  return result.rows
}

/** AC3.2: each bucket keeps its lowest and highest reading, so a one-sample spike survives. */
async function bucketed(
  client: pg.PoolClient,
  weld: Target,
  range: Range,
  points: number,
): Promise<EnvelopeRow[]> {
  const result = await client.query<EnvelopeRow>(
    `WITH bucket AS (
       SELECT least(width_bucket(t_ms::float8, $3::float8, $5::float8, $6::int), $6::int) AS number,
              ${ENVELOPE}
         FROM weld_sample
        WHERE ${IN_RANGE}
        GROUP BY 1
     )
     SELECT $3::float8 + (slot.number - 1) * ($5::float8 - $3::float8) / $6::int AS t, bucket.*
       FROM generate_series(1, $6::int) AS slot(number)
       LEFT JOIN bucket USING (number)
      ORDER BY slot.number`,
    [...rangeValues(weld, range), range.toMs, points],
  )
  return result.rows
}

function toSeries(parameter: Parameter, rows: readonly EnvelopeRow[]): SignalSeries {
  return {
    parameter,
    unit: PARAMETER_UNIT[parameter],
    t: rows.map((row) => row.t),
    min: rows.map((row) => row[`${parameter}_min`]),
    max: rows.map((row) => row[`${parameter}_max`]),
  }
}

/** AC3.7: the buckets cover the part asked for, so zooming in brings back detail. */
function rangeOf(query: SignalsQuery, durationMs: number): Range {
  const fromMs = query.fromMs ?? 0
  const toMs = query.toMs ?? durationMs
  if (toMs <= fromMs) throw invalidRequest('toMs must be greater than fromMs.')
  return { fromMs, toMs, lastMs: query.toMs ?? null }
}

export async function weldSignals(client: pg.PoolClient, uid: string, query: SignalsQuery): Promise<Signals> {
  const found = await client.query<Target>(
    `SELECT w.id, w.evaluation_no, w.duration_ms, w.sample_interval_ms, w.recorded_on::text, w.raw_available,
            s.parameters
       FROM weld w
       JOIN cell c ON c.id = w.cell_id
       JOIN source_class s ON s.code = c.source_class
      WHERE w.uid = $1 AND w.closed_at IS NOT NULL`,
    [uid],
  )
  const weld = found.rows[0]
  if (!weld) throw notFound('Weld')

  const range = rangeOf(query, weld.duration_ms)
  const signals = {
    weldUid: uid,
    evaluationNo: weld.evaluation_no,
    sampleIntervalMs: weld.sample_interval_ms,
  }
  if (!weld.raw_available) return { ...signals, bucketMs: null, series: [] }

  // Counting instants, not rows: a conflicting variant does not add a point.
  const count = await client.query<{ instants: number }>(
    `SELECT count(DISTINCT t_ms)::int AS instants FROM weld_sample WHERE ${IN_RANGE}`,
    rangeValues(weld, range),
  )
  const fits = (count.rows[0]?.instants ?? 0) <= query.points
  const rows = fits
    ? await asRecorded(client, weld, range)
    : await bucketed(client, weld, range, query.points)
  return {
    ...signals,
    bucketMs: fits ? null : (range.toMs - range.fromMs) / query.points,
    series: PARAMETERS.filter((name) => weld.parameters.includes(name)).map((name) => toSeries(name, rows)),
  }
}
