import { ApiError, Session, WeldListPage, type Role } from '@weld/contracts'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { exportJWK, generateKeyPair, type CryptoKey } from 'jose'
import { buildApp, type AppOptions } from '../src/app.ts'
import { loadConfig, type Config } from '../src/config.ts'
import { APP_URL, INGEST_URL } from './database.ts'

export type Harness = {
  app: FastifyInstance
  config: Config
  signingKey: CryptoKey
  token(role: Role, tenant?: string): Promise<string>
  get(url: string, token?: string): Promise<LightMyRequestResponse>
}

/** Never reached. A test about a limit lowers it. */
const NO_LIMITS: Config['rateLimit'] = {
  global: 100_000,
  signIn: 100_000,
  demoSignIn: 100_000,
  ingest: 100_000,
  liveCheck: 100_000,
}

export async function startApp(
  environment: Record<string, string> = {},
  options: AppOptions & { rateLimit?: Partial<Config['rateLimit']> } = {},
): Promise<Harness> {
  const pair = await generateKeyPair('ES256', { extractable: true })
  const config = loadConfig({
    APP_DATABASE_URL: APP_URL,
    INGEST_DATABASE_URL: INGEST_URL,
    JWT_PRIVATE_JWK: JSON.stringify(await exportJWK(pair.privateKey)),
    CORS_ORIGINS: 'http://localhost:5173',
    LOG_LEVEL: 'silent',
    ...environment,
  })
  config.rateLimit = { ...NO_LIMITS, ...options.rateLimit }
  const app = buildApp(config, options)
  await app.ready()

  const sessions = new Map<string, string>()
  return {
    app,
    config,
    signingKey: pair.privateKey,
    async token(role, tenant = 'alpha') {
      const key = `${tenant}:${role}`
      const known = sessions.get(key)
      if (known) return known
      const response = await app.inject({
        method: 'POST',
        url: '/v1/auth/demo-session',
        payload: { tenant, role },
      })
      const { accessToken } = Session.parse(response.json())
      sessions.set(key, accessToken)
      return accessToken
    },
    get(url, token) {
      return app.inject({ method: 'GET', url, headers: token ? { authorization: `Bearer ${token}` } : {} })
    },
  }
}

/** Follows cursors to the end and returns the ids in the order received. */
export async function walkQueue(harness: Harness, token: string, query: string): Promise<string[]> {
  const uids: string[] = []
  let cursor: string | null = null
  do {
    const after: string = cursor ? `&cursor=${cursor}` : ''
    const response = await harness.get(`/v1/welds?${query}${after}`, token)
    if (response.statusCode !== 200)
      throw new Error(`queue answered ${response.statusCode}: ${response.body}`)
    const page = WeldListPage.parse(response.json())
    uids.push(...page.items.map((item) => item.uid))
    cursor = page.nextCursor
  } while (cursor)
  return uids
}

/** The error code of a response, which must have the ApiError shape. */
export function errorCode(response: { json(): unknown }): string {
  return ApiError.parse(response.json()).error.code
}
