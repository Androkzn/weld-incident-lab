import pg from 'pg'
import { unauthenticated } from './errors.ts'

export type Tenant = { id: number; slug: string; name: string; timeZone: string }

/**
 * `read`: one consistent snapshot, no writes. `export`: the same snapshot, may add an audit event.
 * `write`: read committed, so statements after a row lock see what the previous holder committed.
 * `trial`: a write that always ends in ROLLBACK, so that no row of it remains.
 */
export type TransactionMode = 'read' | 'export' | 'write' | 'trial'

const BEGIN: Record<TransactionMode, string> = {
  read: 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY',
  export: 'BEGIN ISOLATION LEVEL REPEATABLE READ',
  write: 'BEGIN ISOLATION LEVEL READ COMMITTED',
  trial: 'BEGIN ISOLATION LEVEL READ COMMITTED',
}

export type Database = ReturnType<typeof createDatabase>
/** All that code which opens its own transactions needs. */
export type Transactions = Pick<Database, 'withTenant'>

type PoolSettings = {
  connectionString: string
  poolMax: number
  /** The environment variable the connection string came from, for the error message. */
  variable: string
}

export function createDatabase(settings: PoolSettings, onIdleError: (error: Error) => void) {
  const pool = new pg.Pool({
    connectionString: settings.connectionString,
    max: settings.poolMax,
    connectionTimeoutMillis: 3000,
    statement_timeout: 10_000,
  })
  // An idle connection dropped by the server must not crash the process.
  pool.on('error', onIdleError)

  let roleChecked = false

  /** Row-level security does not apply to a superuser or a table owner, so refuse to serve as one. */
  async function assertRestrictedRole(client: pg.PoolClient): Promise<void> {
    if (roleChecked) return
    const result = await client.query<{ unrestricted: boolean }>(
      `SELECT r.rolsuper OR r.rolbypassrls OR pg_has_role(current_user, c.relowner, 'MEMBER') AS unrestricted
         FROM pg_roles r, pg_class c
        WHERE r.rolname = current_user AND c.oid = 'weld'::regclass`,
    )
    if (result.rows[0]?.unrestricted !== false) {
      throw new Error(`${settings.variable} must use a login that is subject to row-level security`)
    }
    roleChecked = true
  }

  /** The only way to reach tenant data: every statement in `work` runs under the tenant's policy. */
  async function withTenant<T>(
    slug: string,
    mode: TransactionMode,
    work: (client: pg.PoolClient, tenant: Tenant) => Promise<T>,
  ): Promise<T> {
    const client = await pool.connect()
    let broken = false
    try {
      await assertRestrictedRole(client)
      await client.query(BEGIN[mode])
      const found = await client.query<Tenant>(
        `SELECT id, slug, name, time_zone AS "timeZone", set_config('app.tenant_id', id::text, true)
           FROM tenant WHERE slug = $1`,
        [slug],
      )
      const tenant = found.rows[0]
      if (!tenant) throw unauthenticated()
      const { id, name, timeZone } = tenant
      const result = await work(client, { id, slug: tenant.slug, name, timeZone })
      await client.query(mode === 'trial' ? 'ROLLBACK' : 'COMMIT')
      return result
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {
        broken = true
      })
      throw error
    } finally {
      client.release(broken)
    }
  }

  return {
    withTenant,
    /** The tenant directory is not tenant data: it has no row-level security. */
    async listTenants(): Promise<{ slug: string; name: string }[]> {
      const result = await pool.query<{ slug: string; name: string }>(
        'SELECT slug, name FROM tenant ORDER BY name',
      )
      return result.rows
    },
    async ping(): Promise<void> {
      await pool.query('SELECT 1')
    },
    async close(): Promise<void> {
      await pool.end()
    },
  }
}
