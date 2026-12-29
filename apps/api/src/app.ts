import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import cors from '@fastify/cors'
import helmet from '@fastify/helmet'
import rateLimit from '@fastify/rate-limit'
import swagger from '@fastify/swagger'
import swaggerUi from '@fastify/swagger-ui'
import Fastify, { LogController, type FastifyInstance } from 'fastify'
import { jsonSchemaTransform, serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod'
import { createTokens } from './auth/tokens.ts'
import type { Config } from './config.ts'
import { createDatabase } from './database.ts'
import { forbidden, registerErrorHandling } from './errors.ts'
import { ingestRoutes } from './ingest/routes.ts'
import { liveCheckRoutes } from './live-checks/routes.ts'
import { protectedRoutes } from './routes/protected.ts'
import { publicRoutes } from './routes/public.ts'

export const BODY_LIMIT_BYTES = 16 * 1024

const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/

/** A caller's request id is reused only when it cannot forge or flood a log line. */
function requestId(request: IncomingMessage): string {
  const incoming = request.headers['x-request-id']
  return typeof incoming === 'string' && REQUEST_ID.test(incoming) ? incoming : randomUUID()
}

const digestOf = (value: string) => createHash('sha256').update(value).digest()

/**
 * Refuses requests that did not come through the CDN, which adds the header. Digests are compared, so
 * the comparison takes the same time whatever the length of the guess.
 */
function requireOriginSecret(app: FastifyInstance, secret: string): void {
  const expected = digestOf(secret)
  app.addHook('onRequest', async (request) => {
    const given = request.headers['x-origin-secret']
    if (typeof given !== 'string' || !timingSafeEqual(digestOf(given), expected)) throw forbidden()
  })
}

export type AppOptions = {
  /** Where log lines go. Standard output when absent. */
  logStream?: { write(line: string): void }
}

export function buildApp(config: Config, options: AppOptions = {}): FastifyInstance {
  const hops = config.trustedProxyHops
  const app = Fastify({
    // A function, because Fastify trusts nothing when given a number of hops.
    trustProxy: hops > 0 ? (_address: string, hop: number) => hop < hops : false,
    bodyLimit: BODY_LIMIT_BYTES,
    genReqId: requestId,
    requestIdHeader: false,
    logController: new LogController({ requestIdLogLabel: 'requestId' }),
    logger: {
      level: config.logLevel,
      redact: [
        'req.headers.authorization',
        'headers.authorization',
        'req.headers["x-origin-secret"]',
        'headers["x-origin-secret"]',
      ],
      ...(options.logStream ? { stream: options.logStream } : {}),
    },
  })
  app.setValidatorCompiler(validatorCompiler)
  app.setSerializerCompiler(serializerCompiler)
  app.decorateRequest('principal', null)
  app.decorateRequest('cell', null)
  registerErrorHandling(app)

  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-request-id', request.id)
    // Tenant data must not be kept by a shared or browser cache.
    reply.header('cache-control', 'no-store')
  })
  // AC14.4: from the request to this answer, so that a page can tell our time from the network's.
  app.addHook('onSend', async (_request, reply) => {
    reply.header('server-timing', `app;dur=${reply.elapsedTime.toFixed(1)}`)
  })

  if (config.originSecret) requireOriginSecret(app, config.originSecret)

  const onIdleError = (error: Error) => app.log.error({ err: error }, 'idle connection lost')
  // Two pools with two logins: the service people use cannot alter evidence (spec AC6.5).
  const database = createDatabase(
    { connectionString: config.databaseUrl, poolMax: config.poolMax, variable: 'APP_DATABASE_URL' },
    onIdleError,
  )
  const ingestDatabase = createDatabase(
    { connectionString: config.ingestDatabaseUrl, poolMax: config.poolMax, variable: 'INGEST_DATABASE_URL' },
    onIdleError,
  )
  app.addHook('onClose', async () => {
    await Promise.all([database.close(), ingestDatabase.close()])
  })

  // Plugins load in registration order: the ones that watch for routes come before the routes.
  app.register(helmet)
  app.register(cors, {
    origin: config.corsOrigins,
    methods: ['GET', 'POST'],
    allowedHeaders: ['authorization', 'content-type', 'x-request-id'],
    exposedHeaders: ['x-request-id', 'content-disposition'],
  })
  app.register(rateLimit, { max: config.rateLimit.global, timeWindow: '1 minute' })
  app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'Weld Review API',
        description: 'Independent project on synthetic data.',
        version: '0.1.0',
      },
      components: {
        securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
      },
    },
    transform: jsonSchemaTransform,
  })
  app.register(swaggerUi, { routePrefix: '/docs' })
  app.register(async (routes) => {
    const tokens = await createTokens(config, (message) => app.log.warn(message))
    const dependencies = { config, database, ingestDatabase, tokens }
    await routes.register(publicRoutes(dependencies))
    await routes.register(protectedRoutes(dependencies))
    await routes.register(ingestRoutes(dependencies))
    await routes.register(liveCheckRoutes(dependencies))
  })

  return app
}
