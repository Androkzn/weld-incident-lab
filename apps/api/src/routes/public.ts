import { randomUUID } from 'node:crypto'
import { DemoDataset, DemoOptions, DemoSessionRequest, Role, ROUTES, Session } from '@weld/contracts'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import type { Tokens } from '../auth/tokens.ts'
import type { Config } from '../config.ts'
import type { Database } from '../database.ts'
import { DEMO_SUBJECT_PREFIX } from '../domain/notes.ts'
import { notFound } from '../errors.ts'
import { recordAudit } from '../queries/audit.ts'
import { demoDataset } from '../queries/dataset.ts'
import { errorResponses } from './schemas.ts'

/** Shown as the author of a decision. There are no accounts, so a role stands for the person. */
const DEMO_NAMES: Record<Role, string> = {
  qa: 'Quality engineer',
  manager: 'Production manager',
  auditor: 'Auditor',
}

const Health = z.object({ status: z.enum(['ok', 'unavailable']), database: z.enum(['up', 'down']) })

const DATASET_TTL_MS = 10 * 60_000

/** Keeps the last answer for a while: a route without a token must not cost queries on every request. */
function remember<T>(ttlMs: number, load: () => Promise<T>): () => Promise<T> {
  let kept: { until: number; value: Promise<T> } | undefined
  return () => {
    if (kept && Date.now() < kept.until) return kept.value
    const value = load()
    kept = { until: Date.now() + ttlMs, value }
    // A failure is not worth keeping: the next request tries again.
    value.catch(() => (kept = undefined))
    return value
  }
}

type Dependencies = { config: Config; database: Database; ingestDatabase: Database; tokens: Tokens }

export function publicRoutes({
  config,
  database,
  ingestDatabase,
  tokens,
}: Dependencies): FastifyPluginAsyncZod {
  return async (app) => {
    app.get(ROUTES.health, { schema: { response: { 200: Health, 503: Health } } }, async (request, reply) => {
      try {
        await Promise.all([database.ping(), ingestDatabase.ping()])
        return { status: 'ok' as const, database: 'up' as const }
      } catch (error) {
        request.log.error({ err: error }, 'database unreachable')
        return reply.code(503).send({ status: 'unavailable', database: 'down' })
      }
    })

    app.get('/.well-known/jwks.json', { schema: { hide: true } }, async () => ({ keys: tokens.publicKeys }))

    if (!config.demoSignIn) return

    app.get(
      ROUTES.demoOptions,
      { schema: { response: { 200: DemoOptions, ...errorResponses } } },
      async () => ({ tenants: await database.listTenants(), roles: [...Role.options] }),
    )

    const dataset = remember(DATASET_TTL_MS, () => demoDataset(database))
    app.get(ROUTES.demoDataset, { schema: { response: { 200: DemoDataset, ...errorResponses } } }, async () =>
      dataset(),
    )

    app.post(
      ROUTES.demoSession,
      {
        config: { rateLimit: { max: config.rateLimit.demoSignIn, timeWindow: '1 minute' } },
        schema: { body: DemoSessionRequest, response: { 200: Session, ...errorResponses } },
      },
      async (request) => {
        const { tenant: slug, role, visitor } = request.body
        const tenants = await database.listTenants()
        if (!tenants.some((tenant) => tenant.slug === slug)) throw notFound('Tenant')

        // A new subject per visitor: visitors of the demo are different people.
        const sub = `${DEMO_SUBJECT_PREFIX}${visitor ?? randomUUID()}`
        const principal = { sub, name: DEMO_NAMES[role], role, tenant: slug }
        const tenant = await database.withTenant(slug, 'write', async (client, found) => {
          await recordAudit(client, { tenantId: found.id, actor: principal, action: 'signed_in' })
          return found
        })
        return {
          ...(await tokens.issue(principal)),
          user: {
            name: principal.name,
            role,
            tenant: { slug: tenant.slug, name: tenant.name, timeZone: tenant.timeZone },
          },
        }
      },
    )
  }
}
