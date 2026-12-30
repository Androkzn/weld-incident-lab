/**
 * Operations function: migrations, seed, relabel, status and the nightly demo reset, run inside the VPC because the database has no
 * public address. Invoked by deploy.sh, and by a daily schedule for the demo reset.
 */
import pg from 'pg'
import { resetDemoReviews } from '@weld/db/demo-reset'
import { migrate, type AppLogin } from '@weld/db/migrate'
import { relabelSoftware, seed, seedReference } from '@weld/db/seed'
import { PROFILE_PLAN, type SeedProfile } from '@weld/synth'

type OpsEvent =
  | { action: 'migrate' }
  | { action: 'reset-demo' }
  | { action: 'status'; profile: SeedProfile }
  | { action: 'relabel'; profile: SeedProfile; seed?: number; now?: Date }
  | { action: 'seed'; profile: SeedProfile; seed?: number; now?: Date; range: { from: number; to: number } }

export async function handler(input: unknown): Promise<unknown> {
  const event = parseEvent(input)
  switch (event.action) {
    case 'migrate': {
      const applied = await migrate(env('DATABASE_URL'), logins())
      // Every deployment migrates, but a loaded database is not seeded again: changed names arrive here.
      await seedReference(env('DATABASE_URL'))
      return { applied }
    }
    case 'reset-demo': {
      const report = await resetDemoReviews(env('DATABASE_URL'))
      console.log(JSON.stringify({ action: event.action, ...report }))
      return report
    }
    case 'status':
      return status(env('DATABASE_URL'), event.profile)
    case 'relabel':
      return relabelSoftware({
        connectionString: env('DATABASE_URL'),
        profile: event.profile,
        seed: event.seed,
        now: event.now,
      })
    case 'seed':
      return seed({
        connectionString: env('DATABASE_URL'),
        profile: event.profile,
        seed: event.seed,
        now: event.now,
        range: event.range,
        onProgress: (done) => console.log(JSON.stringify({ range: event.range, ...done })),
      })
  }
}

function logins(): AppLogin[] {
  return [
    { role: 'weld_app', user: env('APP_DB_USER'), password: env('APP_DB_PASSWORD') },
    { role: 'weld_ingest', user: env('INGEST_DB_USER'), password: env('INGEST_DB_PASSWORD') },
  ]
}

async function status(connectionString: string, profile: SeedProfile) {
  const client = new pg.Client({ connectionString })
  await client.connect()
  try {
    const welds = await client.query<{ count: number }>('SELECT count(*)::int AS count FROM weld')
    // An estimate from the planner statistics: counting 20 million rows would take too long.
    const samples = await client.query<{ count: string }>(
      `SELECT coalesce(sum(greatest(c.reltuples, 0)), 0)::bigint AS count
         FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
        WHERE i.inhparent = 'weld_sample'::regclass`,
    )
    const size = await client.query<{ size: string }>(
      'SELECT pg_size_pretty(pg_database_size(current_database())) AS size',
    )
    return {
      welds: welds.rows[0]?.count ?? 0,
      target: PROFILE_PLAN[profile].welds,
      estimatedSamples: Number(samples.rows[0]?.count ?? 0),
      databaseSize: size.rows[0]?.size ?? 'unknown',
    }
  } finally {
    await client.end()
  }
}

function env(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is not set`)
  return value
}

function parseEvent(input: unknown): OpsEvent {
  const event = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>
  if (event.action === 'migrate') return { action: 'migrate' }
  if (event.action === 'reset-demo') return { action: 'reset-demo' }
  if (event.action === 'status') return { action: 'status', profile: parseProfile(event.profile) }
  if (event.action === 'relabel') {
    return { action: 'relabel', profile: parseProfile(event.profile), ...parseOrigin(event) }
  }
  if (event.action !== 'seed') {
    throw new Error('action must be migrate, seed, relabel, status or reset-demo')
  }

  const from = parseInteger(event.from, 'from')
  const to = parseInteger(event.to, 'to')
  if (from < 0 || to <= from) throw new Error('from and to must describe a non-empty range')
  return {
    action: 'seed',
    profile: parseProfile(event.profile),
    ...parseOrigin(event),
    range: { from, to },
  }
}

/** What the records are generated from. Left out, the defaults of the seed apply. */
function parseOrigin(event: Record<string, unknown>): { seed?: number; now?: Date } {
  return {
    seed: event.seed === undefined ? undefined : parseInteger(event.seed, 'seed'),
    now: event.now === undefined ? undefined : parseInstant(event.now),
  }
}

function parseProfile(value: unknown): SeedProfile {
  if (value === 'ci' || value === 'dev' || value === 'full') return value
  throw new Error('profile must be ci, dev or full')
}

function parseInteger(value: unknown, name: string): number {
  if (typeof value === 'number' && Number.isSafeInteger(value)) return value
  throw new Error(`${name} must be an integer`)
}

function parseInstant(value: unknown): Date {
  const instant = new Date(typeof value === 'string' ? value : Number.NaN)
  if (Number.isNaN(instant.getTime())) throw new Error('now must be an ISO 8601 instant')
  return instant
}
