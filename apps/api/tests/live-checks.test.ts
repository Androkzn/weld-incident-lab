import { LiveCheck, LiveCheckName, ROUTES } from '@weld/contracts'
import { LiveCheckResponse } from '@weld/contracts/recovery'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { idempotencyConflict } from '../src/errors.ts'
import { createReview } from '../src/queries/reviews.ts'
import { dropDatabase } from './database.ts'
import { buildFixture, type Fixture } from './fixture.ts'
import { errorCode, startApp, type Harness } from './harness.ts'

// The real functions, but one test replaces a single call.
vi.mock('../src/queries/reviews.ts', { spy: true })

/** Steady limits of the current per shop, and what follows from them: the middle, and a window's width below. */
const SHOPS = {
  alpha: { min: 210, max: 240, middle: 225, drop: 180 },
  beta: { min: 160, max: 200, middle: 180, drop: 120 },
}
type ShopName = keyof typeof SHOPS

const SERVER_TIMING = /^app;dur=(\d+\.\d)$/

let fixture: Fixture
let harness: Harness

beforeAll(async () => {
  fixture = await buildFixture()
  for (const [slug, { min, max }] of Object.entries(SHOPS)) await addFullProcedure(slug, min, max)
  await evaluateAgain(fixture.special.betaWeld.id)
  // The deployed function has two connections per pool. A check that needs more than one waits for itself.
  harness = await startApp({ DB_POOL_MAX: '1' })
})
afterAll(async () => {
  await harness.app.close()
  await fixture.close()
  await dropDatabase()
})

/** The procedures of the fixture have a window for the current only. */
async function addFullProcedure(slug: string, min: number, max: number): Promise<void> {
  await fixture.owner.query(
    `WITH procedure AS (
       INSERT INTO wps (tenant_id, code, revision, process)
       SELECT id, 'WPS-FULL', 1, 'GMAW' FROM tenant WHERE slug = $1
       RETURNING id, tenant_id)
     INSERT INTO wps_window (wps_id, tenant_id, state, parameter, min_value, max_value)
     SELECT procedure.id, procedure.tenant_id, 'steady', parameter, low, high
       FROM procedure, (VALUES ('current', $2::real, $3::real), ('voltage', 20, 25),
                               ('wire_feed_speed', 7, 9), ('travel_speed', 5, 7)) AS x(parameter, low, high)`,
    [slug, min, max],
  )
}

/** Shop beta has no weld with a second evaluation. */
async function evaluateAgain(weldId: string): Promise<void> {
  await fixture.owner.query(
    `INSERT INTO weld_evaluation (tenant_id, weld_id, evaluation_no, rule_version, thresholds, windows,
                                  check_status, check_scope, longest_excursion_ms, samples_sha256)
     SELECT tenant_id, weld_id, 2, rule_version, thresholds, windows, check_status, check_scope,
            longest_excursion_ms, samples_sha256
       FROM weld_evaluation WHERE weld_id = $1`,
    [weldId],
  )
  await fixture.owner.query('UPDATE weld SET evaluation_no = 2 WHERE id = $1', [weldId])
}

async function run(name: string, shop: ShopName = 'alpha', app = harness) {
  return app.app.inject({
    method: 'POST',
    url: ROUTES.liveCheck.replace(':name', name),
    headers: { authorization: `Bearer ${await app.token('auditor', shop)}` },
  })
}

async function check(name: LiveCheckName, shop?: ShopName) {
  const response = await run(name, shop)
  expect(response.statusCode).toBe(200)
  return LiveCheckResponse.parse(response.json())
}

/** Makes the database itself do something wrong while `work` runs. */
async function withFault(trigger: string, body: string, work: () => Promise<void>): Promise<void> {
  await fixture.owner.query(
    `CREATE FUNCTION fault() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${body} END $$`,
  )
  await fixture.owner.query(`CREATE TRIGGER fault ${trigger} EXECUTE FUNCTION fault()`)
  try {
    await work()
  } finally {
    await fixture.owner.query('DROP FUNCTION fault CASCADE')
  }
}

describe('POST /v1/live-checks/:name', () => {
  it.each(Object.entries(SHOPS))(
    'AC14.1 every check holds in shop %s, with the limits of its own procedure',
    async (shop, { min, middle, drop }) => {
      const observed = new Map<LiveCheckName, string>()
      for (const name of LiveCheckName.options) {
        const result = await check(name, shop as ShopName)
        expect(result, result.observed).toMatchObject({ name, passed: true })
        if (name === 'late_data') {
          expect(result.recovery).toMatchObject({ expected: 41, recovered: 41, duplicates: 0 })
          expect(result.recovery?.durationMs).toBeLessThanOrEqual(result.durationMs)
        } else expect(result.recovery).toBeUndefined()
        observed.set(name, result.observed)
      }
      expect(observed.get('excursion')).toBe(
        `240 samples stored and checked. The drop from 6.0 s to 8.0 s was found: lowest ${drop} A, limit ${min} A.`,
      )
      expect(observed.get('repeated_data')).toContain('The second time 0 were stored')
      expect(observed.get('lost_data')).toMatch(/^41 of 240 .* not verifiable/)
      expect(observed.get('late_data')).toMatch(/^41 .* evaluation 2, marked as revised/)
      expect(observed.get('contradictory_data')).toContain(`6.0 s: ${middle} A and ${drop} A`)
      expect(observed.get('repeated_decision')).toContain('recorded once')
      expect(observed.get('outdated_decision')).toMatch(/evaluation 1 was refused .* evaluation 2 is current/)
    },
  )

  it('AC7.2 counts stored readings even when the write receipt claims the full packet', async () => {
    await withFault(
      'BEFORE INSERT ON weld_sample FOR EACH ROW WHEN (NEW.t_ms = 7000)',
      'RETURN NULL;',
      async () => {
        expect(await check('late_data')).toMatchObject({
          passed: false,
          recovery: { expected: 41, recovered: 40, duplicates: 0 },
        })
      },
    )
  })

  it('AC7.1 detects a changed value and the extra variant on replay', async () => {
    await withFault(
      'BEFORE INSERT ON weld_sample FOR EACH ROW WHEN (NEW.t_ms = 7000 AND NEW.variant = 0)',
      'NEW.current_a := NEW.current_a + 1; RETURN NEW;',
      async () => {
        expect(await check('late_data')).toMatchObject({
          passed: false,
          recovery: { expected: 41, recovered: 40, duplicates: 1 },
        })
      },
    )
  })

  it.each<[string, string, string, Partial<Record<LiveCheckName, string>>]>([
    [
      'samples get lost',
      'BEFORE INSERT ON weld_sample FOR EACH ROW WHEN (NEW.t_ms BETWEEN 6000 AND 8000)',
      'RETURN NULL;',
      {
        excursion: '199 of 240 samples were stored',
        repeated_data: 'The second time 41 were stored',
        late_data: 'not verifiable before and not verifiable after',
        contradictory_data: 'Readings kept: 0',
      },
    ],
    [
      'every result reads in window',
      'BEFORE UPDATE ON weld FOR EACH ROW',
      `NEW.check_status := 'in_window'; RETURN NEW;`,
      {
        excursion: 'came out as in window',
        lost_data: 'came out as in window',
        late_data: 'in window after',
        contradictory_data: 'came out as in window',
      },
    ],
    [
      'the key of a decision is not kept',
      'BEFORE INSERT ON review FOR EACH ROW',
      'NEW.idempotency_key := gen_random_uuid(); RETURN NEW;',
      { repeated_decision: 'It was recorded 2 times' },
    ],
  ])(
    'AC14.1 a check does not hold when %s, and says what came out',
    async (_fault, trigger, body, expected) => {
      await withFault(trigger, body, async () => {
        for (const name of LiveCheckName.options) {
          const result = await check(name)
          expect([name, result.passed], result.observed).toEqual([name, !(name in expected)])
          expect(result.observed).toContain(expected[name] ?? '')
        }
      })
    },
  )

  it('AC14.1 a check does not hold when an outdated decision is accepted, and says so', async () => {
    const reviews = await vi.importActual<{ createReview: typeof createReview }>('../src/queries/reviews.ts')
    vi.mocked(createReview).mockImplementationOnce((client, input) =>
      reviews.createReview(client, { ...input, body: { ...input.body, evaluationNo: 2 } }),
    )
    expect(await check('outdated_decision')).toMatchObject({
      passed: false,
      observed:
        'A decision on evaluation 1 was accepted, and evaluation 2 is current. Decisions recorded: 1.',
    })
  })

  it('AC14.1 a check does not hold when a step is refused that has to work', async () => {
    vi.mocked(createReview).mockRejectedValueOnce(idempotencyConflict())
    const result = await check('repeated_decision')
    expect(result.passed).toBe(false)
    expect(result.observed).toContain('This idempotency key was already used for a different request.')
  })

  it('AC14.2 nothing stays, whether a check holds, does not hold or throws', async () => {
    const contents = async () => {
      const result = await fixture.owner.query<Record<string, unknown>>(
        `SELECT (SELECT count(*) FROM weld) AS welds, (SELECT count(*) FROM weld_sample) AS samples,
                (SELECT count(*) FROM weld_state_span) AS states,
                (SELECT count(*) FROM weld_evaluation) AS evaluations,
                (SELECT count(*) FROM weld_check) AS checks, (SELECT count(*) FROM weld_excursion) AS excursions,
                (SELECT count(*) FROM weld_unverified_span) AS spans,
                (SELECT count(*) FROM weld_margin) AS margins,
                (SELECT md5(string_agg(d::text, ',' ORDER BY day, cell_id, parameter)) FROM weld_margin_day d) AS days,
                (SELECT count(*) FROM review) AS reviews, (SELECT count(*) FROM audit_event) AS audit_events,
                (SELECT count(*) FROM pg_inherits) AS partitions,
                (SELECT md5(string_agg(w::text, ',' ORDER BY id)) FROM weld w) AS every_weld`,
      )
      return result.rows[0]
    }
    // Signing in writes an audit event, so it happens before counting.
    for (const shop of ['alpha', 'beta'] as const) await harness.token('auditor', shop)
    const before = await contents()

    for (const shop of ['alpha', 'beta'] as const) {
      for (const name of LiveCheckName.options) expect((await check(name, shop)).passed).toBe(true)
    }
    const failing = 'BEFORE UPDATE ON weld FOR EACH ROW'
    await withFault(failing, `NEW.check_status := 'in_window'; RETURN NEW;`, async () => {
      expect((await check('excursion')).passed).toBe(false)
    })
    await withFault('BEFORE INSERT ON weld_excursion FOR EACH ROW', `RAISE 'broken';`, async () => {
      expect((await run('excursion')).statusCode).toBe(500)
    })
    await withFault('BEFORE INSERT ON audit_event FOR EACH ROW', `RAISE 'broken';`, async () => {
      expect((await run('repeated_decision')).statusCode).toBe(500)
    })
    expect(await contents()).toEqual(before)
  })

  it('AC14.3 needs a token and knows seven names', async () => {
    const url = ROUTES.liveCheck.replace(':name', 'excursion')
    const anonymous = await harness.app.inject({ method: 'POST', url })
    expect([anonymous.statusCode, errorCode(anonymous)]).toEqual([401, 'unauthenticated'])
    const unknown = await run('everything')
    expect([unknown.statusCode, errorCode(unknown)]).toEqual([400, 'invalid_request'])
  })

  it('AC14.3 is absent when demo sign-in is off', async () => {
    const off = await startApp({ DEMO_SIGN_IN: 'false' })
    const url = ROUTES.liveCheck.replace(':name', 'excursion')
    expect((await off.app.inject({ method: 'POST', url })).statusCode).toBe(404)
    await off.app.close()
  })

  it('AC14.3 has a rate limit of its own', async () => {
    const limited = await startApp({}, { rateLimit: { liveCheck: 2 } })
    const statuses: number[] = []
    for (const name of ['excursion', 'lost_data', 'late_data']) {
      statuses.push((await run(name, 'alpha', limited)).statusCode)
    }
    expect(statuses).toEqual([200, 200, 429])
    expect((await limited.get(ROUTES.me, await limited.token('auditor'))).statusCode).toBe(200)
    await limited.app.close()
  })
})

describe('Server-Timing', () => {
  it('AC14.4 every answer says how long the server took, errors included', async () => {
    const found = await run('excursion')
    const [, total] = SERVER_TIMING.exec(String(found.headers['server-timing'])) ?? []
    expect(Number(total)).toBeGreaterThanOrEqual(LiveCheck.parse(found.json()).durationMs)

    const others = [
      await harness.get(ROUTES.health),
      await harness.get(ROUTES.me),
      await run('everything'),
      await harness.get('/v1/nothing'),
      await harness.get('/docs/'),
    ]
    expect(others.map((response) => response.statusCode)).toEqual([200, 401, 400, 404, 200])
    for (const response of others) expect(response.headers['server-timing']).toMatch(SERVER_TIMING)
  })
})
