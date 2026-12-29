import {
  ApiError,
  DemoOptions,
  FilterOptions,
  Summary,
  WeldListPage,
  ROUTES,
  type Role,
} from '@weld/contracts'
import { INGEST_ROUTES } from '@weld/contracts/ingest'
import { SignJWT, generateKeyPair, type CryptoKey } from 'jose'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { loadConfig } from '../src/config.ts'
import { APP_URL, INGEST_URL, OWNER_URL, dropDatabase } from './database.ts'
import { buildFixture, type Fixture } from './fixture.ts'
import { startApp, walkQueue, type Harness, errorCode } from './harness.ts'

let fixture: Fixture
let harness: Harness
const logLines: string[] = []

beforeAll(async () => {
  fixture = await buildFixture()
  harness = await startApp({ LOG_LEVEL: 'info' }, { logStream: { write: (line) => logLines.push(line) } })
})
afterAll(async () => {
  await harness.app.close()
  await fixture.close()
  await dropDatabase()
})

type Method = 'GET' | 'POST'
const ROLES: Role[] = ['qa', 'manager', 'auditor']

/** Every protected route with the status each role gets (spec section 2). */
const MATRIX: [Method, string, Record<Role, number>][] = [
  ['GET', ROUTES.me, { qa: 200, manager: 200, auditor: 200 }],
  ['GET', ROUTES.filters, { qa: 200, manager: 200, auditor: 200 }],
  ['GET', ROUTES.summary, { qa: 200, manager: 200, auditor: 200 }],
  ['GET', ROUTES.totals, { qa: 200, manager: 200, auditor: 200 }],
  ['GET', ROUTES.patterns, { qa: 200, manager: 200, auditor: 200 }],
  ['GET', ROUTES.earlyWarnings, { qa: 200, manager: 200, auditor: 200 }],
  ['GET', ROUTES.playbook, { qa: 200, manager: 200, auditor: 200 }],
  ['GET', ROUTES.welds, { qa: 200, manager: 200, auditor: 200 }],
  ['GET', ROUTES.weld, { qa: 200, manager: 200, auditor: 200 }],
  ['GET', ROUTES.signals, { qa: 200, manager: 200, auditor: 200 }],
  ['POST', ROUTES.reviews, { qa: 201, manager: 403, auditor: 403 }],
  ['GET', ROUTES.evidencePackage, { qa: 200, manager: 403, auditor: 200 }],
  ['POST', ROUTES.liveCheck.replace(':name', 'repeated_decision'), { qa: 200, manager: 200, auditor: 200 }],
]

function call(method: Method, path: string, uid: string, authorization?: string, key = 'matrix-key-01') {
  return harness.app.inject({
    method,
    url: path.replace(':uid', uid),
    headers: authorization ? { authorization } : {},
    ...(method === 'POST' ? { payload: { decision: 'accept', evaluationNo: 1, idempotencyKey: key } } : {}),
  })
}

type TokenOptions = { issuer?: string; audience?: string; expires?: string; key?: CryptoKey; claims?: object }

function sign(options: TokenOptions = {}) {
  return new SignJWT({ name: 'Forged', role: 'qa', tenant: 'alpha', ...options.claims })
    .setProtectedHeader({ alg: 'ES256' })
    .setSubject('someone')
    .setIssuer(options.issuer ?? harness.config.jwt.issuer)
    .setAudience(options.audience ?? harness.config.jwt.audience)
    .setExpirationTime(options.expires ?? '5m')
    .sign(options.key ?? harness.signingKey)
}

const unsigned = () => {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const claims = {
    sub: 'x',
    name: 'x',
    role: 'qa',
    tenant: 'alpha',
    iss: harness.config.jwt.issuer,
    aud: harness.config.jwt.audience,
    exp: Math.floor(Date.now() / 1000) + 300,
  }
  return `${part({ alg: 'none' })}.${part(claims)}.`
}

const BAD_TOKENS: [string, () => Promise<string | undefined>][] = [
  ['no token', async () => undefined],
  ['not a bearer token', async () => 'Basic dXNlcjpwYXNz'],
  ['a malformed token', async () => 'Bearer not.a.token'],
  ['an expired token', async () => `Bearer ${await sign({ expires: '-1m' })}`],
  ['a wrong issuer', async () => `Bearer ${await sign({ issuer: 'someone-else' })}`],
  ['a wrong audience', async () => `Bearer ${await sign({ audience: 'another-api' })}`],
  ['alg none', async () => `Bearer ${unsigned()}`],
  ['another key', async () => `Bearer ${await sign({ key: (await generateKeyPair('ES256')).privateKey })}`],
  ['an unknown role', async () => `Bearer ${await sign({ claims: { role: 'admin' } })}`],
  ['an unknown tenant', async () => `Bearer ${await sign({ claims: { tenant: 'nobody' } })}`],
]

describe('authentication', () => {
  it.each(BAD_TOKENS)('AC6.1 every protected route refuses %s', async (_name, header) => {
    const authorization = await header()
    for (const [method, path] of MATRIX) {
      const response = await call(method, path, fixture.special.spike.uid, authorization)
      expect([path, response.statusCode]).toEqual([path, 401])
      expect(errorCode(response)).toBe('unauthenticated')
    }
  })

  it('AC6.1 the published key set holds only the public key', async () => {
    const response = await harness.get('/.well-known/jwks.json')
    const [key] = z.object({ keys: z.array(z.record(z.string(), z.unknown())) }).parse(response.json()).keys
    expect(key).toMatchObject({ kty: 'EC', crv: 'P-256', alg: 'ES256' })
    expect(key).not.toHaveProperty('d')
  })

  it('AC6.1 offers demo tenants and roles, and describes the signed-in user', async () => {
    const options = await harness.get(ROUTES.demoOptions)
    expect(DemoOptions.parse(options.json()).tenants.map((tenant) => tenant.slug)).toEqual(['alpha', 'beta'])
    const me = await harness.get(ROUTES.me, await harness.token('manager', 'beta'))
    expect(me.json()).toEqual({
      name: 'Production manager',
      role: 'manager',
      tenant: { slug: 'beta', name: 'Beta Fabrication', timeZone: 'UTC' },
    })
  })

  it('AC6.1 the demo routes are absent when demo sign-in is off', async () => {
    const off = await startApp({ DEMO_SIGN_IN: 'false' })
    expect((await off.get(ROUTES.demoOptions)).statusCode).toBe(404)
    const response = await off.app.inject({
      method: 'POST',
      url: ROUTES.demoSession,
      payload: { tenant: 'alpha', role: 'qa' },
    })
    expect(response.statusCode).toBe(404)
    await off.app.close()
  })
})

describe('authorisation and tenancy', () => {
  it.each(MATRIX)('AC6.3 %s %s follows the role matrix', async (method, path, statuses) => {
    for (const role of ROLES) {
      const token = await harness.token(role)
      const response = await call(method, path, fixture.special.spike.uid, `Bearer ${token}`)
      expect([role, response.statusCode]).toEqual([role, statuses[role]])
    }
  })

  const weldRoutes = MATRIX.filter(([, path]) => path.includes(':uid'))

  it.each(weldRoutes)('AC6.2 %s %s answers 404 for the weld of another tenant', async (method, path) => {
    const token = await harness.token('qa', 'alpha')
    const { uid, id } = fixture.special.betaWeld
    const response = await call(method, path, uid, `Bearer ${token}`, `foreign-${path.length}`)
    expect(response.statusCode).toBe(404)
    expect(errorCode(response)).toBe('not_found')
    const written = await fixture.owner.query(
      'SELECT 1 FROM audit_event WHERE weld_id = $1 UNION ALL SELECT 1 FROM review WHERE weld_id = $1',
      [id],
    )
    expect(written.rowCount).toBe(0)
  })

  it('AC6.2 lists and counts only the tenant of the token', async () => {
    const token = await harness.token('qa', 'beta')
    const uids = await walkQueue(harness, token, 'limit=100')
    const beta = fixture.welds.filter((weld) => weld.tenant === 'beta').map((weld) => weld.uid)
    expect(uids.sort()).toEqual(beta.sort())
    const summary = Summary.parse((await harness.get(ROUTES.summary, token)).json())
    const { out_of_window, not_verifiable, in_window } = summary.totals
    expect(out_of_window + not_verifiable + in_window).toBe(beta.length)
    const filters = FilterOptions.parse((await harness.get(ROUTES.filters, token)).json())
    expect(filters.cells).toHaveLength(1)
  })

  it('AC6.2 refuses to serve with a login that bypasses row-level security', async () => {
    const asOwner = await startApp({ APP_DATABASE_URL: OWNER_URL })
    const token = await sign({ key: asOwner.signingKey })
    expect((await asOwner.get(ROUTES.welds, token)).statusCode).toBe(500)
    await asOwner.app.close()
  })
})

describe('input and hardening', () => {
  const INJECTION = "1'; DROP TABLE weld; --"

  it.each(['status', 'cellId', 'wpsId', 'from', 'to', 'review', 'hasVideo', 'cursor', 'limit', 'find'])(
    'AC10.1 an injection attempt in %s is harmless',
    async (name) => {
      const token = await harness.token('qa')
      const url = `${ROUTES.welds}?${name}=${encodeURIComponent(INJECTION)}`
      const response = await harness.get(url, token)
      // A search term is free text: it is looked up as written and matches nothing.
      expect(response.statusCode).toBe(name === 'find' ? 200 : 400)
      expect(response.body).not.toMatch(/syntax|SELECT|at .+:\d+/)
      expect((await walkQueue(harness, token, 'limit=100')).length).toBeGreaterThan(100)
    },
  )

  it.each([
    `${ROUTES.welds}?limit=0`,
    `${ROUTES.welds}?limit=101`,
    `${ROUTES.welds}?from=yesterday`,
    `${ROUTES.welds}?from=0000-01-01T00:00:00Z`,
    `${ROUTES.summary}?from=1`,
    '/v1/welds/not-a-uuid',
    '/v1/welds/00000000-0000-4000-8000-000000000000/signals?points=49',
  ])('AC10.1 rejects %s', async (url) => {
    const response = await harness.get(url, await harness.token('qa'))
    expect(response.statusCode).toBe(400)
    expect(errorCode(response)).toBe('invalid_request')
  })

  it('AC10.1 a huge id matches nothing, and an unknown weld or route is 404', async () => {
    const token = await harness.token('qa')
    const none = await harness.get(`${ROUTES.welds}?cellId=99999999999`, token)
    expect(WeldListPage.parse(none.json()).items).toEqual([])
    const missing = '/v1/welds/00000000-0000-4000-8000-000000000000'
    expect((await harness.get(missing, token)).statusCode).toBe(404)
    expect(errorCode(await harness.get('/v1/nothing', token))).toBe('not_found')
  })

  it('AC10.1 rejects an oversized body and broken JSON', async () => {
    const headers = { 'content-type': 'application/json' }
    const big = await harness.app.inject({
      method: 'POST',
      url: ROUTES.demoSession,
      headers,
      payload: JSON.stringify({ tenant: 'alpha', role: 'qa', pad: 'x'.repeat(17_000) }),
    })
    expect(big.statusCode).toBe(413)
    expect(errorCode(big)).toBe('invalid_request')
    const broken = await harness.app.inject({
      method: 'POST',
      url: ROUTES.demoSession,
      headers,
      payload: '{"tenant":',
    })
    expect(broken.statusCode).toBe(400)
    expect(errorCode(broken)).toBe('invalid_request')
  })

  it('AC10.2 sends security headers and allows only listed origins', async () => {
    const allowed = await harness.app.inject({
      method: 'GET',
      url: ROUTES.health,
      headers: { origin: 'http://localhost:5173' },
    })
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173')
    expect(allowed.headers['content-security-policy']).toBeDefined()
    expect(allowed.headers['strict-transport-security']).toBeDefined()
    expect(allowed.headers['x-content-type-options']).toBe('nosniff')
    expect(allowed.headers['cache-control']).toBe('no-store')
    const other = await harness.app.inject({
      method: 'GET',
      url: ROUTES.health,
      headers: { origin: 'https://elsewhere.example' },
    })
    expect(other.headers['access-control-allow-origin']).toBeUndefined()

    const preflight = await harness.app.inject({
      method: 'OPTIONS',
      url: ROUTES.welds,
      headers: { origin: 'http://localhost:5173', 'access-control-request-method': 'GET' },
    })
    expect(preflight.statusCode).toBe(204)
  })

  it('AC10.2 limits requests, sign-in more strictly, with the error shape', async () => {
    const limited = await startApp({}, { rateLimit: { global: 5, demoSignIn: 2, ingest: 5 } })
    const signIn = () =>
      limited.app.inject({
        method: 'POST',
        url: ROUTES.demoSession,
        payload: { tenant: 'alpha', role: 'qa' },
      })
    expect([(await signIn()).statusCode, (await signIn()).statusCode]).toEqual([200, 200])
    const third = await signIn()
    expect(third.statusCode).toBe(429)
    expect(errorCode(third)).toBe('rate_limited')

    const statuses: number[] = []
    for (let attempt = 0; attempt < 6; attempt += 1) {
      statuses.push((await limited.get(ROUTES.me, 'bad')).statusCode)
    }
    // Requests with a bad token are counted too.
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429])
    await limited.app.close()
  })

  it('AC10.2 people and cells have sign-in limits of their own', async () => {
    const limited = await startApp({}, { rateLimit: { demoSignIn: 2, signIn: 1 } })
    const signIn = async (url: string, payload: object) =>
      (await limited.app.inject({ method: 'POST', url, payload })).statusCode
    const person = () => signIn(ROUTES.demoSession, { tenant: 'alpha', role: 'qa' })
    const cell = () => signIn(INGEST_ROUTES.cellSession, { tenant: 'alpha', cell: 'Cell 1' })
    expect([await person(), await person(), await person()]).toEqual([200, 200, 429])
    expect([await cell(), await cell()]).toEqual([200, 429])
    await limited.app.close()
  })

  it('AC10.2 refuses a wildcard origin and a production start without a key', () => {
    const required = { APP_DATABASE_URL: APP_URL, INGEST_DATABASE_URL: INGEST_URL }
    expect(() => loadConfig({ ...required, CORS_ORIGINS: '*' })).toThrow(/CORS_ORIGINS/)
    expect(() => loadConfig({ ...required, NODE_ENV: 'production' })).toThrow(/JWT_PRIVATE_JWK/)
    const external = { NODE_ENV: 'production', JWT_JWKS_URL: 'https://issuer.example/jwks' }
    expect(() => loadConfig({ ...required, ...external })).toThrow(/JWT_PRIVATE_JWK/)
    expect(() => loadConfig({ APP_DATABASE_URL: APP_URL })).toThrow(/INGEST_DATABASE_URL/)
    expect(() => loadConfig({ INGEST_DATABASE_URL: INGEST_URL })).toThrow(/APP_DATABASE_URL/)
    expect(() => loadConfig({ ...required, JWT_PRIVATE_JWK: 'secret-value' })).toThrow(/^(?!.*secret-value)/)
  })

  it('AC10.2 sees the visitor address only behind a trusted proxy', async () => {
    const forwarded = async (app: Harness, address: string) =>
      (
        await app.app.inject({
          method: 'GET',
          url: ROUTES.health,
          headers: { 'x-forwarded-for': `${address}, 10.0.0.1` },
        })
      ).statusCode
    const limits = { rateLimit: { global: 1, signIn: 1, ingest: 1 } }
    const direct = await startApp({}, limits)
    expect([await forwarded(direct, '203.0.113.1'), await forwarded(direct, '203.0.113.2')]).toEqual([
      200, 429,
    ])
    // Two proxies in front, as with a CDN and an API gateway.
    const proxied = await startApp({ TRUST_PROXY: '2' }, limits)
    expect([await forwarded(proxied, '203.0.113.1'), await forwarded(proxied, '203.0.113.2')]).toEqual([
      200, 200,
    ])
    // What a visitor writes further left is not believed.
    expect(await forwarded(proxied, '198.51.100.9, 203.0.113.1')).toBe(429)
    await direct.app.close()
    await proxied.app.close()
  })

  it('AC10.2 with an origin secret, refuses every request that lacks it', async () => {
    const secret = 'test-origin-secret-0123456789'
    const guarded = await startApp({ ORIGIN_SECRET: secret })
    const health = (headers: Record<string, string | undefined>) =>
      guarded.app.inject({ method: 'GET', url: ROUTES.health, headers })
    for (const headers of [{}, { 'x-origin-secret': 'wrong' }, { 'x-origin-secret': `${secret}x` }]) {
      const response = await health(headers)
      expect(response.statusCode).toBe(403)
      expect(errorCode(response)).toBe('forbidden')
    }
    expect((await health({ 'x-origin-secret': secret })).statusCode).toBe(200)
    await guarded.app.close()
  })

  it('AC10.1 documents the routes from the contract at /docs', async () => {
    const response = await harness.get('/docs/json')
    expect(response.statusCode).toBe(200)
    const openapi = z.object({ paths: z.record(z.string(), z.unknown()) }).parse(response.json())
    const paths = Object.keys(openapi.paths)
    for (const route of Object.values(ROUTES)) {
      expect(paths).toContain(route.replace(/:(\w+)/, '{$1}'))
    }
    expect((await harness.get('/docs/')).statusCode).toBeLessThan(400)
  })
})

describe('observability', () => {
  it('AC11.1 logs and errors share a request id, and the token is not logged', async () => {
    const token = await harness.token('qa')
    const response = await harness.app.inject({
      method: 'GET',
      url: '/v1/welds/00000000-0000-4000-8000-000000000000',
      headers: { authorization: `Bearer ${token}`, 'x-request-id': 'trace-abc-12345' },
    })
    expect(ApiError.parse(response.json()).error.requestId).toBe('trace-abc-12345')
    expect(response.headers['x-request-id']).toBe('trace-abc-12345')
    const lines = logLines.map((line) => JSON.parse(line) as { requestId?: string })
    expect(lines.some((line) => line.requestId === 'trace-abc-12345')).toBe(true)

    harness.app.log.info({ headers: { authorization: `Bearer ${token}` } }, 'redaction probe')
    expect(logLines.join('')).not.toContain(token)
    expect(logLines.at(-1)).toContain('[Redacted]')
  })

  it.each(['short', 'has spaces in it', 'x'.repeat(65), 'inject\\n{"level":60}'])(
    'AC11.1 replaces the unusable request id %s',
    async (id) => {
      const response = await harness.app.inject({
        method: 'GET',
        url: ROUTES.health,
        headers: { 'x-request-id': id },
      })
      expect(response.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/)
    },
  )

  it('AC11.1 healthz reports the database, up and down', async () => {
    const up = await harness.get(ROUTES.health)
    expect([up.statusCode, up.json()]).toEqual([200, { status: 'ok', database: 'up' }])
    const down = await startApp({ APP_DATABASE_URL: 'postgres://nobody:nothing@127.0.0.1:1/none' })
    const response = await down.get(ROUTES.health)
    expect([response.statusCode, response.json()]).toEqual([503, { status: 'unavailable', database: 'down' }])
    await down.app.close()
  })
})
