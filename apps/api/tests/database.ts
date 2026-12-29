import { migrate } from '@weld/db/migrate'
import pg from 'pg'

const SERVER = '127.0.0.1:5433'
const DATABASE = 'weld_api_test'
const APP_LOGIN = { role: 'weld_app', user: 'weld_api_test_app', password: 'dev_only_api_test' } as const
const INGEST_LOGIN = {
  role: 'weld_ingest',
  user: 'weld_api_test_ingest',
  password: 'dev_only_ingest_test',
} as const
const ADMIN_URL = `postgres://weld_owner:dev_only_owner@${SERVER}/postgres`

export const OWNER_URL = `postgres://weld_owner:dev_only_owner@${SERVER}/${DATABASE}`
export const APP_URL = `postgres://${APP_LOGIN.user}:${APP_LOGIN.password}@${SERVER}/${DATABASE}`
export const INGEST_URL = `postgres://${INGEST_LOGIN.user}:${INGEST_LOGIN.password}@${SERVER}/${DATABASE}`

async function asAdmin(statement: string): Promise<void> {
  const client = new pg.Client({ connectionString: ADMIN_URL })
  await client.connect()
  try {
    await client.query(statement)
  } finally {
    await client.end()
  }
}

export async function dropDatabase(): Promise<void> {
  await asAdmin(`DROP DATABASE IF EXISTS ${DATABASE} WITH (FORCE)`)
}

export async function createDatabase(): Promise<void> {
  await dropDatabase()
  await asAdmin(`CREATE DATABASE ${DATABASE}`)
  await migrate(OWNER_URL, [APP_LOGIN, INGEST_LOGIN])
}
