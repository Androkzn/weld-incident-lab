import { LiveCheckName, ROUTES } from '@weld/contracts'
import { LiveCheckResponse } from '@weld/contracts/recovery'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { principalOf, requireToken } from '../auth/guard.ts'
import type { Tokens } from '../auth/tokens.ts'
import type { Config } from '../config.ts'
import type { Database } from '../database.ts'
import { HttpError } from '../errors.ts'
import { bearer, errorResponses } from '../routes/schemas.ts'
import { outdatedDecision, repeatedDecision } from './decisions.ts'
import type { Finding, Proof } from './proof.ts'
import { contradictoryData, excursion, lateData, lostData, repeatedData } from './records.ts'

type Dependencies = { config: Config; database: Database; ingestDatabase: Database; tokens: Tokens }

/** Records are written with the login of the cells, decisions with the login of the people (AC6.5). */
const PROOFS: Record<LiveCheckName, { login: 'ingestDatabase' | 'database'; prove: Proof }> = {
  excursion: { login: 'ingestDatabase', prove: excursion },
  repeated_data: { login: 'ingestDatabase', prove: repeatedData },
  lost_data: { login: 'ingestDatabase', prove: lostData },
  late_data: { login: 'ingestDatabase', prove: lateData },
  contradictory_data: { login: 'ingestDatabase', prove: contradictoryData },
  repeated_decision: { login: 'database', prove: repeatedDecision },
  outdated_decision: { login: 'database', prove: outdatedDecision },
}

/** A step that our own rules refuse is what came out of the check, not a mistake of the caller. */
function refusedStep(error: unknown): Finding {
  if (!(error instanceof HttpError)) throw error
  return { passed: false, observed: `A step that has to work was refused: ${error.message}` }
}

/** Lets a visitor of the demo see the running system keep its promises (spec R14). */
export function liveCheckRoutes(dependencies: Dependencies): FastifyPluginAsyncZod {
  return async (app) => {
    const { config, tokens } = dependencies
    // AC14.3: made-up welds have no place in a customer's installation.
    if (!config.demoSignIn) return
    requireToken(app, tokens)

    app.post(
      ROUTES.liveCheck,
      {
        config: { rateLimit: { max: config.rateLimit.liveCheck, timeWindow: '1 minute' } },
        schema: {
          security: bearer,
          params: z.object({ name: LiveCheckName }),
          response: { 200: LiveCheckResponse, ...errorResponses },
        },
      },
      async (request) => {
        const { name } = request.params
        const { login, prove } = PROOFS[name]
        const principal = principalOf(request)
        const startedAt = performance.now()
        // AC14.2: the only place that opens the transaction, and a `trial` always ends in ROLLBACK.
        const finding = await dependencies[login].withTenant(principal.tenant, 'trial', (client, tenant) =>
          prove(client, { tenant, principal }).catch(refusedStep),
        )
        const durationMs = Number((performance.now() - startedAt).toFixed(1))
        if (!finding.passed)
          request.log.warn({ check: name, observed: finding.observed }, 'live check failed')
        return { name, ...finding, durationMs }
      },
    )
  }
}
