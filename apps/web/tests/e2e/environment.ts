/*
 * The ports, database and logins of the end-to-end run. All development-only values for a database
 * on this machine; the suite drops and recreates it.
 */
export const API_PORT = 3011
export const WEB_PORT = 5183

const SERVER = process.env.TEST_PG_SERVER ?? '127.0.0.1:5433'
export const DATABASE = 'weld_e2e'

export const APP_LOGIN = { user: 'weld_e2e_api', password: 'dev_only_e2e' }
export const INGEST_LOGIN = { user: 'weld_e2e_ingest', password: 'dev_only_e2e' }

const url = (user: string, password: string, database: string) =>
  `postgres://${user}:${password}@${SERVER}/${database}`

export const ADMIN_URL = url('weld_owner', 'dev_only_owner', 'postgres')
export const OWNER_URL = url('weld_owner', 'dev_only_owner', DATABASE)
export const APP_URL = url(APP_LOGIN.user, APP_LOGIN.password, DATABASE)
export const INGEST_URL = url(INGEST_LOGIN.user, INGEST_LOGIN.password, DATABASE)
