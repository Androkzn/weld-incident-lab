import {
  ClosePattern,
  CreateReview,
  EarlyWarnings,
  EditPlaybook,
  FilterOptions,
  PatternClosed,
  PatternReport,
  Playbook,
  PlaybookEntry,
  Review,
  ROUTES,
  SignedEvidencePackage,
  Signals,
  SignalsQuery,
  Summary,
  SummaryQuery,
  Totals,
  User,
  WeldDetail,
  WeldListPage,
  WeldListQuery,
} from '@weld/contracts'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { principalOf, requireToken } from '../auth/guard.ts'
import type { Principal, Tokens } from '../auth/tokens.ts'
import type { Config } from '../config.ts'
import type { Database } from '../database.ts'
import { weldDetail, type ReadContext } from '../queries/detail.ts'
import { earlyWarnings } from '../queries/early-warnings.ts'
import { evidencePackage, signPackage } from '../queries/evidence-package.ts'
import { filterOptions, summary, totals } from '../queries/overview.ts'
import { closePattern, patterns } from '../queries/patterns.ts'
import { editPlaybook, playbook } from '../queries/playbook.ts'
import { weldPage } from '../queries/queue.ts'
import { createReview } from '../queries/reviews.ts'
import { weldSignals } from '../queries/signals.ts'
import { bearer, errorResponses, WeldParams } from './schemas.ts'

type Dependencies = { config: Config; database: Database; tokens: Tokens }

/** Every route here requires a token. Role restrictions follow spec section 2. */
export function protectedRoutes({ config, database, tokens }: Dependencies): FastifyPluginAsyncZod {
  return async (app) => {
    requireToken(app, tokens)

    const ok = <T>(schema: T) => ({ security: bearer, response: { 200: schema, ...errorResponses } })
    const readContext = (viewer: Principal): ReadContext => ({
      viewer,
      mediaBaseUrl: config.mediaBaseUrl,
      hideDemoNotes: config.demoSignIn,
    })

    app.get(ROUTES.me, { schema: ok(User) }, async (request) => {
      const { name, role, tenant: slug } = principalOf(request)
      return database.withTenant(slug, 'read', async (_client, tenant) => ({
        name,
        role,
        tenant: { slug: tenant.slug, name: tenant.name, timeZone: tenant.timeZone },
      }))
    })

    app.get(ROUTES.filters, { schema: ok(FilterOptions) }, async (request) =>
      database.withTenant(principalOf(request).tenant, 'read', (client) => filterOptions(client)),
    )

    app.get(ROUTES.summary, { schema: { ...ok(Summary), querystring: SummaryQuery } }, async (request) =>
      database.withTenant(principalOf(request).tenant, 'read', (client, tenant) =>
        summary(client, request.query, tenant.timeZone),
      ),
    )

    app.get(ROUTES.totals, { schema: { ...ok(Totals), querystring: SummaryQuery } }, async (request) =>
      database.withTenant(principalOf(request).tenant, 'read', (client) => totals(client, request.query)),
    )

    app.get(
      ROUTES.patterns,
      { schema: { ...ok(PatternReport), querystring: SummaryQuery } },
      async (request) =>
        database.withTenant(principalOf(request).tenant, 'read', (client) =>
          patterns(client, request.query, readContext(principalOf(request))),
        ),
    )

    app.post(
      ROUTES.patternClosings,
      {
        config: { roles: ['qa'] },
        schema: {
          security: bearer,
          body: ClosePattern,
          response: { 200: PatternClosed, 201: PatternClosed, ...errorResponses },
        },
      },
      async (request, reply) => {
        const principal = principalOf(request)
        const { replayed } = await database.withTenant(principal.tenant, 'write', (client, tenant) =>
          closePattern(client, { tenantId: tenant.id, principal, body: request.body }),
        )
        return reply.code(replayed ? 200 : 201).send({ closed: true })
      },
    )

    app.get(ROUTES.earlyWarnings, { schema: ok(EarlyWarnings) }, async (request) =>
      database.withTenant(principalOf(request).tenant, 'read', (client, tenant) =>
        earlyWarnings(client, tenant.timeZone, readContext(principalOf(request))),
      ),
    )

    app.get(ROUTES.playbook, { schema: ok(Playbook) }, async (request) =>
      database.withTenant(principalOf(request).tenant, 'read', (client) =>
        playbook(client, readContext(principalOf(request))),
      ),
    )

    app.post(
      ROUTES.playbook,
      {
        config: { roles: ['qa'] },
        schema: {
          security: bearer,
          body: EditPlaybook,
          response: { 201: PlaybookEntry, ...errorResponses },
        },
      },
      async (request, reply) => {
        const principal = principalOf(request)
        const entry = await database.withTenant(principal.tenant, 'write', (client, tenant) =>
          editPlaybook(client, { tenantId: tenant.id, principal, body: request.body }),
        )
        return reply.code(201).send(entry)
      },
    )

    app.get(ROUTES.welds, { schema: { ...ok(WeldListPage), querystring: WeldListQuery } }, async (request) =>
      database.withTenant(principalOf(request).tenant, 'read', (client) => weldPage(client, request.query)),
    )

    app.get(ROUTES.weld, { schema: { ...ok(WeldDetail), params: WeldParams } }, async (request) => {
      const principal = principalOf(request)
      const found = await database.withTenant(principal.tenant, 'read', (client) =>
        weldDetail(client, request.params.uid, readContext(principal)),
      )
      return found.detail
    })

    app.get(
      ROUTES.signals,
      { schema: { ...ok(Signals), params: WeldParams, querystring: SignalsQuery } },
      async (request) =>
        database.withTenant(principalOf(request).tenant, 'read', (client) =>
          weldSignals(client, request.params.uid, request.query),
        ),
    )

    app.post(
      ROUTES.reviews,
      {
        config: { roles: ['qa'] },
        schema: {
          security: bearer,
          params: WeldParams,
          body: CreateReview,
          response: { 200: Review, 201: Review, ...errorResponses },
        },
      },
      async (request, reply) => {
        const principal = principalOf(request)
        const { review, replayed } = await database.withTenant(principal.tenant, 'write', (client, tenant) =>
          createReview(client, {
            tenantId: tenant.id,
            principal,
            uid: request.params.uid,
            body: request.body,
          }),
        )
        // 200 tells a repeat from a new decision; the body is the original one (spec AC4.3).
        return reply.code(replayed ? 200 : 201).send(review)
      },
    )

    app.get(
      ROUTES.evidencePackage,
      { config: { roles: ['qa', 'auditor'] }, schema: { ...ok(SignedEvidencePackage), params: WeldParams } },
      async (request, reply) => {
        const principal = principalOf(request)
        const { uid } = request.params
        const document = await database.withTenant(principal.tenant, 'export', (client, tenant) =>
          evidencePackage(client, { tenantId: tenant.id, uid, context: readContext(principal) }),
        )
        reply.header('content-disposition', `attachment; filename="weld-${uid}-evidence.json"`)
        return signPackage(tokens, document)
      },
    )
  }
}
