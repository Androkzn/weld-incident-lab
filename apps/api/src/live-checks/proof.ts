import type pg from 'pg'
import type { Principal } from '../auth/tokens.ts'
import type { Tenant } from '../database.ts'

/** `observed` is read by visitors: plain words with real numbers, also when the proof did not hold. */
export type Finding = { passed: boolean; observed: string }

/** Runs in a `trial` transaction: it may write whatever it needs and never has to clean up. */
export type Proof = (
  client: pg.PoolClient,
  visitor: { tenant: Tenant; principal: Principal },
) => Promise<Finding>

/** `not_verifiable` reads "not verifiable", as on the pages. */
export const words = (value: string) => value.replaceAll('_', ' ')
