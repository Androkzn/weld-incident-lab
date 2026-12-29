import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadRecords } from '../load.ts'
import { expireRawSamples } from '../retention.ts'
import { count, createTestDatabase, OWNER_URL, type TestDatabase } from './database.ts'
import { FAKE_REFERENCE, fakeEvaluate, fakeWeld, sample } from './fakes.ts'

let database: TestDatabase

beforeAll(async () => {
  database = await createTestDatabase()
  const records = ['2026-09-10', '2026-10-31', '2026-11-20'].map((day, index) =>
    fakeWeld(index, { startedAt: new Date(`${day}T12:00:00Z`), samples: [sample(0, 250)] }),
  )
  await loadRecords(database.owner, FAKE_REFERENCE, records, fakeEvaluate, { seed: 1 })
})
afterAll(async () => database.drop())

async function partitions(): Promise<string[]> {
  const result = await database.owner.query<{ name: string }>(
    `SELECT inhrelid::regclass::text AS name FROM pg_inherits
     WHERE inhparent = 'weld_sample'::regclass ORDER BY 1`,
  )
  return result.rows.map((row) => row.name)
}

async function rawAvailable(): Promise<boolean[]> {
  const result = await database.owner.query<{ raw_available: boolean }>(
    'SELECT raw_available FROM weld ORDER BY started_at',
  )
  return result.rows.map((row) => row.raw_available)
}

describe('raw retention', () => {
  it('keeps a month that is only partly older than the cutoff', async () => {
    expect(await expireRawSamples(OWNER_URL, new Date('2026-09-30T23:00:00Z'))).toEqual([])
    expect(await partitions()).toHaveLength(3)
  })

  it('AC8.2 changes nothing when the flag cannot be updated', async () => {
    await database.owner.query(`CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION 'refused'; END $$`)
    await database.owner.query(
      'CREATE TRIGGER refuse BEFORE UPDATE ON weld FOR EACH ROW EXECUTE FUNCTION refuse()',
    )
    await expect(expireRawSamples(OWNER_URL, new Date('2026-11-01T00:00:00Z'))).rejects.toThrow('refused')
    await database.owner.query('DROP TRIGGER refuse ON weld')
    expect(await partitions()).toHaveLength(3)
    expect(await rawAvailable()).toEqual([true, true, true])
  })

  it('AC8.2 drops old partitions, marks their welds expired and keeps the check results', async () => {
    const checks = await count(database.owner, 'weld_check')
    const expired = await expireRawSamples(OWNER_URL, new Date('2026-11-01T00:00:00Z'))
    expect(expired.map(({ name, welds }) => ({ name, welds }))).toEqual([
      { name: 'weld_sample_2026_09', welds: 1 },
      { name: 'weld_sample_2026_10', welds: 1 },
    ])
    expect(await partitions()).toEqual(['weld_sample_2026_11'])
    expect(await rawAvailable()).toEqual([false, false, true])
    expect(await count(database.owner, 'weld_sample')).toBe(1)
    expect(await count(database.owner, 'weld_check')).toBe(checks)
    expect(await count(database.owner, 'weld_excursion')).toBe(3)
    expect(await count(database.owner, "weld WHERE check_status = 'out_of_window'")).toBe(3)
  })
})
