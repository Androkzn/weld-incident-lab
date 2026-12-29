import { PLAYBOOKS, referenceData } from '@weld/synth'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { setAppendOnly } from '../append-only.ts'
import { seedReference } from '../seed.ts'
import { count, createTestDatabase, OWNER_URL, type TestDatabase } from './database.ts'

let database: TestDatabase | undefined

const owner = () => {
  if (!database) throw new Error('The database is not open')
  return database.owner
}

beforeEach(async () => {
  await database?.drop()
  database = await createTestDatabase()
  await seedReference(OWNER_URL)
})
afterAll(async () => database?.drop())

/** An edit of the general entry for a cell of the first shop, the way the API stores one. */
const edit = (look: string, editedById: string) =>
  owner().query(
    `INSERT INTO playbook_revision (tenant_id, dimension, status, look, steps, example, edited_by, edited_by_id)
     SELECT id, 'cell', 'out_of_window', $1, '{Weld a test piece}', 'Tip replaced', 'QA', $2
       FROM tenant WHERE slug = 'northline'`,
    [look, editedById],
  )

/** As if an earlier release had shipped another text for that entry. */
async function changeStoredStandard(): Promise<void> {
  await setAppendOnly(owner(), 'DISABLE', ['playbook_revision'])
  await owner().query(
    `UPDATE playbook_revision SET look = 'An earlier text' WHERE edited_by_id = 'standard'
        AND dimension = 'cell' AND status = 'out_of_window' AND finding IS NULL
        AND tenant_id = (SELECT id FROM tenant WHERE slug = 'northline')`,
  )
  await setAppendOnly(owner(), 'ENABLE', ['playbook_revision'])
}

const looks = async () =>
  (
    await owner().query<{ look: string }>(
      `SELECT look FROM playbook_revision JOIN tenant t ON t.id = tenant_id
        WHERE slug = 'northline' AND dimension = 'cell' AND status = 'out_of_window' AND finding IS NULL
        ORDER BY playbook_revision.id`,
    )
  ).rows.map((row) => row.look)

const standardLook = PLAYBOOKS.northline?.[0]?.look ?? ''

describe('standard playbook', () => {
  it('AC19.2 every shop starts with its own standard text, loaded once', async () => {
    const stored = await owner().query<Record<string, unknown>>(
      `SELECT slug, dimension, status, finding, look, steps, example
         FROM playbook_revision p JOIN tenant t ON t.id = p.tenant_id ORDER BY p.id`,
    )
    const expected = referenceData().tenants.flatMap(({ slug }) =>
      (PLAYBOOKS[slug] ?? []).map((entry) => ({ slug, ...entry })),
    )
    expect(expected.length).toBeGreaterThan(20)
    expect(stored.rows).toEqual(expected)
    await seedReference(OWNER_URL)
    expect(await count(owner(), 'playbook_revision')).toBe(expected.length)
  })

  it('AC19.2 a changed standard text arrives as a new revision', async () => {
    await changeStoredStandard()
    await edit('An edit of a visitor', 'demo:visitor-1')
    await seedReference(OWNER_URL)
    await seedReference(OWNER_URL)
    expect(await looks()).toEqual(['An earlier text', 'An edit of a visitor', standardLook])
  })

  it('AC19.2 the standard entry for a wire batch reaches a shop that was loaded before it existed', async () => {
    const wireEntries = "playbook_revision WHERE dimension = 'wire' AND edited_by_id = 'standard'"
    await setAppendOnly(owner(), 'DISABLE', ['playbook_revision'])
    await owner().query("DELETE FROM playbook_revision WHERE dimension = 'wire'")
    await setAppendOnly(owner(), 'ENABLE', ['playbook_revision'])
    const others = await count(owner(), 'playbook_revision')

    await seedReference(OWNER_URL)
    await seedReference(OWNER_URL)
    expect(await count(owner(), wireEntries)).toBe(referenceData().tenants.length)
    expect(await count(owner(), 'playbook_revision')).toBe(others + referenceData().tenants.length)
  })

  it('AC19.2 the text of the shop itself is never replaced', async () => {
    await changeStoredStandard()
    await edit('The text of the shop', 'qa-17')
    await seedReference(OWNER_URL)
    expect(await looks()).toEqual(['An earlier text', 'The text of the shop'])
  })
})
