import { exportJWK, generateKeyPair } from 'jose'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { APP_URL, createDatabase, dropDatabase, INGEST_URL } from './database.ts'

beforeAll(async () => {
  await createDatabase()
  const { privateKey } = await generateKeyPair('ES256', { extractable: true })
  vi.stubEnv('APP_DATABASE_URL', APP_URL)
  vi.stubEnv('INGEST_DATABASE_URL', INGEST_URL)
  vi.stubEnv('JWT_PRIVATE_JWK', JSON.stringify(await exportJWK(privateKey)))
  vi.stubEnv('LOG_LEVEL', 'silent')
})
afterAll(async () => {
  vi.unstubAllEnvs()
  await dropDatabase()
})

async function health(context: { callbackWaitsForEmptyEventLoop: boolean }) {
  const { handler } = await import('../src/lambda.ts')
  const event = {
    version: '2.0',
    rawPath: '/healthz',
    rawQueryString: '',
    headers: {},
    requestContext: { http: { method: 'GET', path: '/healthz', sourceIp: '192.0.2.1' } },
    isBase64Encoded: false,
  }
  return handler(event, context as never)
}

it('AC11.1 the function answers without waiting for idle database connections to close', async () => {
  // The runtime waits for an empty event loop unless the handler clears this.
  const context = { callbackWaitsForEmptyEventLoop: true }
  expect(await health(context)).toMatchObject({ statusCode: 200 })
  expect(context.callbackWaitsForEmptyEventLoop).toBe(false)
})

it('AC14.4 the function passes Server-Timing on', async () => {
  const response = await health({ callbackWaitsForEmptyEventLoop: true })
  expect(response.headers['server-timing']).toMatch(/^app;dur=\d+\.\d$/)
})
