import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import pg from 'pg'
import { PROFILE_PLAN } from '@weld/synth'

export type ExpiredPartition = {
  name: string
  /** First day covered. */
  from: string
  /** First day no longer covered. */
  to: string
  /** Welds whose raw telemetry this run marked as expired. */
  welds: number
}

/** The default matches the raw retention period of the full profile. */
const DEFAULT_KEEP_DAYS = PROFILE_PLAN.full.rawRetentionDays

/** Monthly partitions of weld_sample whose every day lies before `cutoff`. */
async function partitionsBefore(client: pg.ClientBase, cutoff: Date) {
  const result = await client.query<{ name: string; from: string; to: string }>(
    `SELECT name, bound[1] AS "from", bound[2] AS "to"
     FROM (
       SELECT child.relname AS name,
              regexp_match(pg_get_expr(child.relpartbound, child.oid),
                           'FROM \\(''([0-9-]+)''\\) TO \\(''([0-9-]+)''\\)') AS bound
       FROM pg_inherits
       JOIN pg_class child ON child.oid = pg_inherits.inhrelid
       WHERE pg_inherits.inhparent = 'weld_sample'::regclass
     ) partition
     WHERE bound[2]::date <= ($1::timestamptz AT TIME ZONE 'UTC')::date
     ORDER BY bound[1]`,
    [cutoff],
  )
  return result.rows
}

/**
 * Raw retention as a partition drop (spec AC8.2). The drop and the raw_available flag change in one
 * transaction, so no weld ever claims samples that are gone. Check results are not touched.
 * `connectionString` must belong to the schema owner.
 */
export async function expireRawSamples(connectionString: string, cutoff: Date): Promise<ExpiredPartition[]> {
  const client = new pg.Client({ connectionString })
  await client.connect()
  try {
    await client.query('BEGIN')
    try {
      // Dropping a partition locks the parent. Give up rather than queue every reader behind us.
      await client.query("SET LOCAL lock_timeout = '10s'")
      const expired: ExpiredPartition[] = []
      for (const partition of await partitionsBefore(client, cutoff)) {
        const updated = await client.query(
          'UPDATE weld SET raw_available = false WHERE recorded_on >= $1 AND recorded_on < $2 AND raw_available',
          [partition.from, partition.to],
        )
        await client.query(`DROP TABLE ${client.escapeIdentifier(partition.name)}`)
        expired.push({ ...partition, welds: updated.rowCount ?? 0 })
      }
      await client.query('COMMIT')
      return expired
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    }
  } finally {
    await client.end()
  }
}

function cutoffFrom(before: string | undefined, keepDays: string | undefined): Date {
  if (before !== undefined && keepDays !== undefined)
    throw new Error('Give --before or --keep-days, not both')
  if (before !== undefined) {
    const cutoff = new Date(before)
    if (Number.isNaN(cutoff.getTime())) throw new Error('--before must be an ISO date')
    return cutoff
  }
  const days = keepDays === undefined ? DEFAULT_KEEP_DAYS : Number(keepDays)
  if (!Number.isSafeInteger(days) || days < 1) throw new Error('--keep-days must be a positive integer')
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000)
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      'database-url': { type: 'string' },
      before: { type: 'string' },
      'keep-days': { type: 'string' },
    },
  })
  const url = values['database-url'] ?? process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set and --database-url was not given')
  const cutoff = cutoffFrom(values.before, values['keep-days'])
  const expired = await expireRawSamples(url, cutoff)
  for (const { name, welds } of expired)
    console.log(`Dropped ${name}: ${welds} welds now show raw telemetry as expired`)
  console.log(`${expired.length} partitions wholly older than ${cutoff.toISOString().slice(0, 10)} dropped`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main()
