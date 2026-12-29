import pg from 'pg'
import { migrate } from '../migrate.ts'

const SERVER = process.env.TEST_PG_SERVER ?? '127.0.0.1:5433'
const DATABASE = 'weld_db_test'
const APP_LOGIN = { role: 'weld_app', user: 'weld_db_test_app', password: 'dev_only_test' } as const
const INGEST_LOGIN = { role: 'weld_ingest', user: 'weld_db_test_ingest', password: 'dev_only_test' } as const
export const LOGINS = [APP_LOGIN, INGEST_LOGIN] as const

const urlOf = (user: string, password: string, database: string): string =>
  `postgres://${user}:${password}@${SERVER}/${database}`

export const ownerUrl = (database: string): string => urlOf('weld_owner', 'dev_only_owner', database)
export const OWNER_URL = ownerUrl(DATABASE)
const APP_URL = urlOf(APP_LOGIN.user, APP_LOGIN.password, DATABASE)
const INGEST_URL = urlOf(INGEST_LOGIN.user, INGEST_LOGIN.password, DATABASE)

export async function asAdmin(sql: string): Promise<void> {
  const client = new pg.Client({ connectionString: ownerUrl('postgres') })
  await client.connect()
  try {
    await client.query(sql)
  } finally {
    await client.end()
  }
}

export type TestDatabase = {
  owner: pg.Client
  /** Connected as the review service login, subject to row-level security. */
  app: pg.Client
  /** Connected as the ingestion login, subject to row-level security. */
  ingest: pg.Client
  drop: () => Promise<void>
}

export async function createTestDatabase(): Promise<TestDatabase> {
  await asAdmin(`DROP DATABASE IF EXISTS ${DATABASE} WITH (FORCE)`)
  await asAdmin(`CREATE DATABASE ${DATABASE}`)
  await migrate(OWNER_URL, LOGINS)
  const clients = [OWNER_URL, APP_URL, INGEST_URL].map((url) => new pg.Client({ connectionString: url }))
  for (const client of clients) await client.connect()
  const [owner, app, ingest] = clients as [pg.Client, pg.Client, pg.Client]
  return {
    owner,
    app,
    ingest,
    drop: async () => {
      for (const client of clients) await client.end()
      await asAdmin(`DROP DATABASE IF EXISTS ${DATABASE} WITH (FORCE)`)
    },
  }
}

/** Runs `work` as a service login with a tenant set, then rolls everything back. */
export async function asTenant<T>(app: pg.Client, tenantId: number, work: () => Promise<T>): Promise<T> {
  await app.query('BEGIN')
  try {
    await app.query("SELECT set_config('app.tenant_id', $1, true)", [String(tenantId)])
    return await work()
  } finally {
    await app.query('ROLLBACK')
  }
}

export async function count(client: pg.Client, from: string, values: unknown[] = []): Promise<number> {
  const result = await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${from}`, values)
  return result.rows[0]?.n ?? 0
}
