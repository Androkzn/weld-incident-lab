import { createHash } from 'node:crypto'
import type { StateSpan, WeldState } from '@weld/contracts'
import { canonicalSamples, type Sample } from '@weld/core'
import type pg from 'pg'

/** Index is the value of weld_sample.state. */
export const STATES: readonly WeldState[] = ['steady', 'tack', 'gap']

/** Where the raw readings of one weld are: recorded_on is the partition key. */
export type SampleLocation = { weldId: string; recordedOn: string }

type SampleRow = Omit<Sample, 'state'> & { state: number | null }

/** Every stored reading, conflicting variants included, in the order received per instant. */
export async function readSamples(client: pg.PoolClient, location: SampleLocation): Promise<Sample[]> {
  const result = await client.query<SampleRow>(
    `SELECT t_ms AS "tMs", current_a AS current, voltage_v AS voltage, wire_feed_mpm AS "wireFeedSpeed",
            travel_mm_s AS "travelSpeed", state
       FROM weld_sample
      WHERE recorded_on = $1::date AND weld_id = $2
      ORDER BY t_ms, variant`,
    [location.recordedOn, location.weldId],
  )
  return result.rows.map((row) => ({
    ...row,
    state: row.state === null ? null : (STATES[row.state] ?? null),
  }))
}

/** The states as the source declared them at close, in order of time. Empty when it declared none. */
export async function readStateSpans(client: pg.PoolClient, weldId: string): Promise<StateSpan[]> {
  const result = await client.query<StateSpan>(
    `SELECT state, start_ms AS "startMs", end_ms AS "endMs"
       FROM weld_state_span WHERE weld_id = $1 ORDER BY start_ms`,
    [weldId],
  )
  return result.rows
}

/** D12, AC5.3: independent of the order and repetition in which the samples arrived. */
export function samplesDigest(samples: readonly Sample[]): string {
  return createHash('sha256').update(canonicalSamples(samples)).digest('hex')
}
