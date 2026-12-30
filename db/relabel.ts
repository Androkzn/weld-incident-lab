import pg from 'pg'
import { generateWelds, PLANTED_VERSION, type SeedProfile } from '@weld/synth'
import { weldUid } from './uid.ts'

export type RelabelOptions = {
  /** Connection string of the schema owner. */
  connectionString: string
  profile: SeedProfile
  /** The seed the database was loaded with. Default 2026. */
  seed?: number
  /** Moves only the times of the records, never their versions, so any instant gives the same result. */
  now?: Date
}

const BATCH = 5_000

/**
 * Gives the welds of a seeded database the planted software version (spec D13) without loading them again.
 * The generator chooses that version apart from everything else in a record, so nothing else can differ: no
 * sample, result, digest or decision is read or written. Safe to repeat.
 */
export async function relabelSoftware(options: RelabelOptions): Promise<{ relabelled: number }> {
  const seed = options.seed ?? 2026
  const uids: string[] = []
  for (const weld of generateWelds({ profile: options.profile, seed, now: options.now ?? new Date() })) {
    if (weld.softwareVersion === PLANTED_VERSION) uids.push(weldUid(seed, weld.tenant, weld.weldNo))
  }

  const client = new pg.Client({ connectionString: options.connectionString })
  await client.connect()
  try {
    let relabelled = 0
    for (let from = 0; from < uids.length; from += BATCH) {
      const result = await client.query(
        `UPDATE weld SET software_version = $1
          WHERE uid = ANY($2::uuid[]) AND software_version IS DISTINCT FROM $1`,
        [PLANTED_VERSION, uids.slice(from, from + BATCH)],
      )
      relabelled += result.rowCount ?? 0
    }
    return { relabelled }
  } finally {
    await client.end()
  }
}
