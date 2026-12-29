import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { migrate } from '../migrate.ts'
import { asAdmin, LOGINS, ownerUrl } from './database.ts'

const DATABASES = [1, 2, 3, 4].map((number) => `weld_db_test_mig_${number}`)

async function dropAll(): Promise<void> {
  for (const name of DATABASES) await asAdmin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
}

beforeAll(async () => {
  await dropAll()
  for (const name of DATABASES) await asAdmin(`CREATE DATABASE ${name}`)
})
afterAll(dropAll)

describe('migration', () => {
  // Roles belong to the cluster, so databases migrated together change the same ones at once.
  it('AC6.5 four fresh databases migrate at the same moment', async () => {
    const applied = await Promise.all(DATABASES.map((name) => migrate(ownerUrl(name), LOGINS)))
    for (const files of applied) expect(files).toContain('0001_init.sql')
    await expect(migrate(ownerUrl(DATABASES[0] ?? ''), LOGINS)).resolves.toEqual([])
  })
})
