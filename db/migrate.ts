import { readdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

const MIGRATIONS_DIR = fileURLToPath(new URL('./migrations/', import.meta.url))

/** Any constant: it only has to be the same in every process that migrates. */
const MIGRATION_LOCK = 7_301_944

/** A database login for one of the two application roles created by the first migration. */
export type AppLogin = { role: 'weld_app' | 'weld_ingest'; user: string; password: string }

/**
 * Applies pending migrations in file-name order, each in its own transaction.
 * `connectionString` must belong to the schema owner. Each entry of `logins` is created or updated as
 * a login that is a member of its role, so no service ever connects as the owner.
 */
export async function migrate(connectionString: string, logins: readonly AppLogin[] = []): Promise<string[]> {
  const client = new pg.Client({ connectionString })
  await client.connect()
  try {
    // Released when the connection closes. Two deployments at once must not apply the same file.
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK])
    await client.query(
      'CREATE TABLE IF NOT EXISTS schema_migration (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
    )
    const recorded = await client.query<{ name: string }>('SELECT name FROM schema_migration')
    const done = new Set(recorded.rows.map((row) => row.name))
    const files = (await readdir(MIGRATIONS_DIR)).filter((file) => file.endsWith('.sql')).sort()
    const applied: string[] = []
    for (const file of files) {
      if (done.has(file)) continue
      const sql = await readFile(MIGRATIONS_DIR + file, 'utf8')
      await client.query('BEGIN')
      try {
        await client.query(sql)
        await client.query('INSERT INTO schema_migration (name) VALUES ($1)', [file])
        await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK')
        throw new Error(`Migration ${file} failed: ${(error as Error).message}`, { cause: error })
      }
      applied.push(file)
    }
    for (const login of logins) await ensureLogin(client, login)
    return applied
  } finally {
    await client.end()
  }
}

/** Codes PostgreSQL reports when two databases of one cluster change the same role at once. */
const ROLE_RACE = new Set(['23505', '42710', 'XX000'])

/** Roles are cluster-wide, so this is safe to repeat from any database. Role DDL takes no parameters. */
async function ensureLogin(client: pg.Client, login: AppLogin, attempt = 1): Promise<void> {
  const name = client.escapeIdentifier(login.user)
  const secret = client.escapeLiteral(login.password)
  try {
    const exists = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [login.user])
    await client.query(`${exists.rowCount ? 'ALTER' : 'CREATE'} ROLE ${name} LOGIN PASSWORD ${secret}`)
    await client.query(`GRANT ${client.escapeIdentifier(login.role)} TO ${name}`)
  } catch (error) {
    if (attempt >= 5 || !ROLE_RACE.has((error as pg.DatabaseError).code ?? '')) throw error
    await new Promise((resolve) => setTimeout(resolve, 50 * attempt))
    await ensureLogin(client, login, attempt + 1)
  }
}

// Command line: DATABASE_URL is required; the logins are optional.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = process.env
  if (!env.DATABASE_URL) {
    console.error('DATABASE_URL is not set')
    process.exit(2)
  }
  const logins: AppLogin[] = []
  if (env.APP_DB_USER && env.APP_DB_PASSWORD) {
    logins.push({ role: 'weld_app', user: env.APP_DB_USER, password: env.APP_DB_PASSWORD })
  }
  if (env.INGEST_DB_USER && env.INGEST_DB_PASSWORD) {
    logins.push({ role: 'weld_ingest', user: env.INGEST_DB_USER, password: env.INGEST_DB_PASSWORD })
  }
  const applied = await migrate(env.DATABASE_URL, logins)
  console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Nothing to apply')
}
