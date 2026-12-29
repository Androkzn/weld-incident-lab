import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { ADMIN_URL, APP_LOGIN, DATABASE, INGEST_LOGIN, OWNER_URL } from './environment.ts'

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url))

function npm(args: string[], env: Record<string, string>): void {
  execFileSync('npm', args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: 'inherit' })
}

/** A new database for every run: created, migrated and loaded with the small synthetic profile. */
export default async function globalSetup(): Promise<void> {
  const admin = new pg.Client({ connectionString: ADMIN_URL })
  await admin.connect()
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${DATABASE} WITH (FORCE)`)
    await admin.query(`CREATE DATABASE ${DATABASE}`)
  } finally {
    await admin.end()
  }
  npm(['run', 'migrate', '-w', '@weld/db'], {
    DATABASE_URL: OWNER_URL,
    APP_DB_USER: APP_LOGIN.user,
    APP_DB_PASSWORD: APP_LOGIN.password,
    INGEST_DB_USER: INGEST_LOGIN.user,
    INGEST_DB_PASSWORD: INGEST_LOGIN.password,
  })
  npm(['run', 'seed', '-w', '@weld/db', '--', '--profile', 'ci', '--database-url', OWNER_URL], {})
}
