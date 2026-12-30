import pg from 'pg'
import { generateWelds, PLANTED_VERSION } from '@weld/synth'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { handler } from '../../infra/src/ops.ts'
import { migrate } from '../migrate.ts'
import { seed } from '../seed.ts'
import { asAdmin, LOGINS, ownerUrl } from './database.ts'

const DATABASE = 'weld_db_test_relabel'
const NOW = new Date('2026-12-28T00:00:00Z')
let owner: pg.Client
let previousUrl: string | undefined

beforeAll(async () => {
  await asAdmin(`DROP DATABASE IF EXISTS ${DATABASE} WITH (FORCE)`)
  await asAdmin(`CREATE DATABASE ${DATABASE}`)
  await migrate(ownerUrl(DATABASE), LOGINS)
  await seed({ connectionString: ownerUrl(DATABASE), profile: 'ci', now: NOW })
  owner = new pg.Client({ connectionString: ownerUrl(DATABASE) })
  await owner.connect()
  previousUrl = process.env.DATABASE_URL
  process.env.DATABASE_URL = ownerUrl(DATABASE)
})
afterAll(async () => {
  if (previousUrl === undefined) delete process.env.DATABASE_URL
  else process.env.DATABASE_URL = previousUrl
  await owner.end()
  await asAdmin(`DROP DATABASE IF EXISTS ${DATABASE} WITH (FORCE)`)
})

const welds = async () => (await owner.query<Record<string, unknown>>('SELECT * FROM weld ORDER BY id')).rows

describe('relabel', () => {
  it('gives a loaded database the versions of a fresh one, and changes nothing else', async () => {
    const fresh = await welds()
    const planted = [...generateWelds({ profile: 'ci', seed: 2026, now: NOW })].filter(
      (weld) => weld.softwareVersion === PLANTED_VERSION,
    ).length
    expect(planted).toBeGreaterThan(0)

    // As it was loaded before the version was planted.
    await owner.query(`UPDATE weld SET software_version = '4.2.1' WHERE software_version = $1`, [
      PLANTED_VERSION,
    ])
    expect(await welds()).not.toEqual(fresh)

    // Another instant on purpose: it must not matter.
    const event = { action: 'relabel', profile: 'ci', seed: 2026, now: '2026-06-01T00:00:00Z' }
    expect(await handler(event)).toEqual({ relabelled: planted })
    expect(await welds()).toEqual(fresh)
    expect(await handler(event)).toEqual({ relabelled: 0 })
  })

  it('leaves a database alone that was loaded with another seed', async () => {
    const before = await welds()
    expect(await handler({ action: 'relabel', profile: 'ci', seed: 7 })).toEqual({ relabelled: 0 })
    expect(await welds()).toEqual(before)
  })
})
