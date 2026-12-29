import pg from 'pg'
import { DEFAULT_RULE } from '@weld/core'
import { generateWelds, PROFILE_PLAN, referenceData, type SeedProfile } from '@weld/synth'
import { addSeededClosing } from './closing.ts'
import { evaluatorFor } from './evaluate.ts'
import { loadRecords, loadReference, type LoadReport } from './load.ts'

export { relabel } from './relabel.ts'

/**
 * Loads synthetic weld records into a migrated database.
 * The exported names and types here are a frozen contract: the deployment task calls them.
 */

export type SeedOptions = {
  /** Connection string of the schema owner. */
  connectionString: string
  profile: SeedProfile
  /** Default 2026. */
  seed?: number
  /** Reference instant for the newest record. Default: the start of the current UTC day. */
  now?: Date
  /** Half-open slice of record indexes, so a large load can run in parts. Default: every record. */
  range?: { from: number; to: number }
  onProgress?: (done: { welds: number; samples: number }) => void
}

export type SeedReport = {
  welds: number
  samples: number
  checks: number
  excursions: number
  reviews: number
  elapsedMs: number
}

export async function seed(options: SeedOptions): Promise<SeedReport> {
  const seedNumber = options.seed ?? 2026
  const reference = referenceData()
  const records = generateWelds({
    profile: options.profile,
    seed: seedNumber,
    now: options.now ?? startOfUtcDay(new Date()),
    range: options.range,
  })
  const client = new pg.Client({ connectionString: options.connectionString })
  await client.connect()
  try {
    const report: LoadReport = await loadRecords(client, reference, records, evaluatorFor(reference), {
      seed: seedNumber,
      rule: DEFAULT_RULE,
      onProgress: options.onProgress,
    })
    // Its time counts back from the newest record, so it waits for the last slice.
    if ((options.range?.to ?? Infinity) >= PROFILE_PLAN[options.profile].welds) {
      await addSeededClosing(client, seedNumber)
    }
    return report
  } finally {
    await client.end()
  }
}

/**
 * Brings shops, cells, procedures and standard playbooks up to date without loading records, so that a changed name reaches
 * a database that is already seeded. `connectionString` must belong to the schema owner.
 */
export async function seedReference(connectionString: string): Promise<void> {
  const client = new pg.Client({ connectionString })
  await client.connect()
  try {
    await loadReference(client, referenceData())
  } finally {
    await client.end()
  }
}

function startOfUtcDay(instant: Date): Date {
  return new Date(Date.UTC(instant.getUTCFullYear(), instant.getUTCMonth(), instant.getUTCDate()))
}
