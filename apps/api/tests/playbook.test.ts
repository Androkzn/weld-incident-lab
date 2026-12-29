import { Playbook, PlaybookEntry, ROUTES, Session, type EditPlaybook } from '@weld/contracts'
import { SignJWT } from 'jose'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { dropDatabase } from './database.ts'
import { buildFixture, type Fixture } from './fixture.ts'
import { errorCode, startApp, type Harness } from './harness.ts'

let fixture: Fixture
let harness: Harness

async function standard(slug: string, entry: EditPlaybook): Promise<void> {
  await fixture.owner.query(
    `INSERT INTO playbook_revision (tenant_id, dimension, status, finding, look, steps, example, edited_by_id)
     SELECT id, $2, $3, $4, $5, $6, $7, 'standard' FROM tenant WHERE slug = $1`,
    [slug, entry.dimension, entry.status, entry.finding, entry.look, entry.steps, entry.example],
  )
}

const GENERAL: EditPlaybook = {
  dimension: 'cell',
  status: 'out_of_window',
  finding: null,
  look: 'The cell itself.',
  steps: ['Weld one test piece.'],
  example: 'Contact tip replaced.',
}
const CURRENT: EditPlaybook = {
  ...GENERAL,
  finding: 'current',
  look: null,
  steps: ['Check the contact tip of {name}.'],
  example: null,
}

beforeAll(async () => {
  fixture = await buildFixture()
  harness = await startApp()
  // The general entry last, so that the order of the answer is not the order of the rows.
  await standard('alpha', CURRENT)
  await standard('alpha', GENERAL)
  await standard('beta', { ...GENERAL, look: 'The cell and the fit-up.' })
})
afterAll(async () => {
  await harness.app.close()
  await fixture.close()
  await dropDatabase()
})

/** A new visitor, who stays the same person in every role. */
async function visitorIn(role: string, visitor = randomUUID()): Promise<string> {
  const response = await harness.app.inject({
    method: 'POST',
    url: ROUTES.demoSession,
    payload: { tenant: 'alpha', role, visitor },
  })
  return Session.parse(response.json()).accessToken
}

const read = async (token: string, app = harness) =>
  Playbook.parse((await app.get(ROUTES.playbook, token)).json()).entries

const edit = (token: string, payload: object, app = harness) =>
  app.app.inject({
    method: 'POST',
    url: ROUTES.playbook,
    headers: { authorization: `Bearer ${token}` },
    payload,
  })

const stored = async (): Promise<unknown[]> =>
  (await fixture.owner.query<Record<string, unknown>>('SELECT * FROM playbook_revision ORDER BY id')).rows

describe('playbook', () => {
  it('AC19.2 every role reads the text of its own shop', async () => {
    for (const role of ['qa', 'manager', 'auditor'] as const) {
      expect(await read(await harness.token(role))).toEqual([
        { ...GENERAL, edited: null },
        { ...CURRENT, edited: null },
      ])
    }
    expect(await read(await harness.token('qa', 'beta'))).toMatchObject([
      { look: 'The cell and the fit-up.' },
    ])
  })

  it.each(['manager', 'auditor'] as const)('AC19.2 a %s may not edit', async (role) => {
    const before = await stored()
    const refused = await edit(await harness.token(role), GENERAL)
    expect([refused.statusCode, errorCode(refused)]).toEqual([403, 'forbidden'])
    expect(await stored()).toEqual(before)
  })

  it('AC19.2 an edit adds a revision with its author and an audit event, and AC19.3 counts for this visitor alone', async () => {
    const before = await stored()
    const visitor = randomUUID()
    const qa = await visitorIn('qa', visitor)
    const change = { ...GENERAL, steps: ['Stop {name}.', 'Tell the shift lead.'] }
    const response = await edit(qa, change)
    expect(response.statusCode).toBe(201)
    const entry = PlaybookEntry.parse(response.json())
    expect(entry).toMatchObject({ ...change, edited: { by: 'Quality engineer' } })

    const after = await stored()
    expect(after.slice(0, -1)).toEqual(before)
    expect(after.at(-1)).toMatchObject({ edited_by: 'Quality engineer', edited_by_id: `demo:${visitor}` })
    const audited = await fixture.owner.query(
      "SELECT actor_id, role, detail FROM audit_event WHERE action = 'playbook_edited'",
    )
    expect(audited.rows).toMatchObject([
      { actor_id: `demo:${visitor}`, role: 'qa', detail: { dimension: 'cell', status: 'out_of_window' } },
    ])

    const own = [entry, { ...CURRENT, edited: null }]
    expect(await read(qa)).toEqual(own)
    expect(await read(await visitorIn('auditor', visitor))).toEqual(own)
    expect((await read(await visitorIn('qa')))[0]).toEqual({ ...GENERAL, edited: null })

    // A second edit replaces the first in the answer, not in the table.
    expect((await edit(qa, { ...change, look: 'The wire feeder.' })).statusCode).toBe(201)
    expect((await read(qa))[0]).toMatchObject({ look: 'The wire feeder.' })
    expect(await stored()).toHaveLength(before.length + 2)
  })

  it('AC19.3 without the public sign-in an edit counts for the whole shop, and AC6.2 for no other', async () => {
    const closed = await startApp({ DEMO_SIGN_IN: 'false' })
    const person = (sub: string, tenant: string) =>
      new SignJWT({ name: `Person ${sub}`, role: 'qa', tenant })
        .setProtectedHeader({ alg: 'ES256' })
        .setSubject(sub)
        .setIssuer(closed.config.jwt.issuer)
        .setAudience(closed.config.jwt.audience)
        .setExpirationTime('5m')
        .sign(closed.signingKey)
    const change = { ...CURRENT, steps: ['Measure the distance of the tip.'] }
    expect((await edit(await person('one', 'alpha'), change, closed)).statusCode).toBe(201)
    expect((await read(await person('two', 'alpha'), closed))[1]).toMatchObject({
      ...change,
      edited: { by: 'Person one' },
    })
    expect(await read(await person('three', 'beta'), closed)).toEqual([
      { ...GENERAL, look: 'The cell and the fit-up.', edited: null },
    ])
    await closed.app.close()
  })

  it.each([
    ['a reason for a weld out of window', { ...CURRENT, finding: 'telemetry_gap' }],
    ['a signal for a weld that is not verifiable', { ...CURRENT, status: 'not_verifiable' }],
    ['a general entry without a place to look', { ...GENERAL, look: null }],
    ['an entry for one finding with an example', { ...CURRENT, example: 'Tip replaced.' }],
    ['no steps', { ...GENERAL, steps: [] }],
    ['a step without words', { ...GENERAL, steps: ['  '] }],
  ])('AC19.2 refuses %s', async (_name, payload) => {
    const before = await stored()
    const refused = await edit(await harness.token('qa'), payload)
    expect([refused.statusCode, errorCode(refused)]).toEqual([400, 'invalid_request'])
    expect(await stored()).toEqual(before)
  })

  it('AC19.1 lists the entries by cell, software, procedure and wire, and AC19.2 edits the one for wire', async () => {
    // Added in another order than they are read.
    for (const dimension of ['wire', 'procedure', 'software'] as const) {
      await standard('alpha', { ...GENERAL, dimension })
    }
    const token = await visitorIn('qa')
    const general = async () =>
      (await read(token)).filter(({ status, finding }) => status === 'out_of_window' && finding === null)
    expect((await general()).map(({ dimension }) => dimension)).toEqual([
      'cell',
      'software',
      'procedure',
      'wire',
    ])
    const change = { ...GENERAL, dimension: 'wire', look: 'The spools of {name}.' }
    expect((await edit(token, change)).statusCode).toBe(201)
    expect((await general()).at(-1)).toMatchObject({ ...change, edited: { by: 'Quality engineer' } })
  })

  it('AC19.2 accepts a reason for a weld that is not verifiable', async () => {
    const reason = { ...CURRENT, status: 'not_verifiable', finding: 'telemetry_gap' }
    expect((await edit(await harness.token('qa'), reason)).statusCode).toBe(201)
  })
})
