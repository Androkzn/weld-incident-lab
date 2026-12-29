import { randomUUID } from 'node:crypto'
import {
  CellSession,
  ChunkReceipt,
  CloseRecord,
  DemoCellSessionRequest,
  INGEST_ROUTES,
  OpenRecord,
  RecordRef,
  RecordStatus,
  SampleChunk,
} from '@weld/contracts/ingest'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { cellOf, requireCellToken } from '../auth/guard.ts'
import type { Tokens } from '../auth/tokens.ts'
import type { Config } from '../config.ts'
import type { Database } from '../database.ts'
import { DEMO_SUBJECT_PREFIX } from '../domain/notes.ts'
import { notFound } from '../errors.ts'
import { recordAudit } from '../queries/audit.ts'
import { bearer, errorResponses, WeldParams } from '../routes/schemas.ts'
import { storeChunk } from './chunk.ts'
import { closeRecord } from './close.ts'
import { cellId, lockRecord } from './lock.ts'
import { openRecord } from './open.ts'

/** 500 samples, or 2000 state spans, do not fit in the limit for everything else. */
export const INGEST_BODY_LIMIT_BYTES = 256 * 1024

type Dependencies = { config: Config; database: Database; ingestDatabase: Database; tokens: Tokens }

/** The demo sign-in of a cell (spec AC6.4, AC7.3). */
function cellSession({ config, database, ingestDatabase, tokens }: Dependencies): FastifyPluginAsyncZod {
  return async (app) => {
    app.post(
      INGEST_ROUTES.cellSession,
      {
        config: { rateLimit: { max: config.rateLimit.signIn, timeWindow: '1 minute' } },
        schema: { body: DemoCellSessionRequest, response: { 200: CellSession, ...errorResponses } },
      },
      async (request) => {
        const { tenant, cell } = request.body
        const tenants = await database.listTenants()
        if (!tenants.some((known) => known.slug === tenant)) throw notFound('Tenant')

        const principal = { sub: `${DEMO_SUBJECT_PREFIX}${randomUUID()}`, tenant, cell }
        await ingestDatabase.withTenant(tenant, 'write', async (client, found) => {
          await cellId(client, cell)
          const actor = { sub: principal.sub, name: cell, role: 'cell' }
          await recordAudit(client, { tenantId: found.id, actor, action: 'signed_in' })
        })
        return tokens.issueCell(principal)
      },
    )
  }
}

/** Every route here takes a cell token and runs on the ingestion login (spec R7, AC6.5). */
function recordRoutes({ config, ingestDatabase, tokens }: Dependencies): FastifyPluginAsyncZod {
  return async (app) => {
    requireCellToken(app, tokens)

    const rateLimit = { max: config.rateLimit.ingest, timeWindow: '1 minute' }
    const route = { config: { rateLimit }, bodyLimit: INGEST_BODY_LIMIT_BYTES }

    app.post(
      INGEST_ROUTES.open,
      {
        config: { rateLimit },
        schema: { security: bearer, body: OpenRecord, response: { 200: RecordRef, ...errorResponses } },
      },
      async (request) => openRecord(ingestDatabase, cellOf(request), request.body),
    )

    app.post(
      INGEST_ROUTES.chunks,
      {
        ...route,
        schema: {
          security: bearer,
          params: WeldParams,
          body: SampleChunk,
          response: { 200: ChunkReceipt, ...errorResponses },
        },
      },
      async (request) => {
        const { tenant, cell } = cellOf(request)
        const { uid } = request.params
        const receipt = await ingestDatabase.withTenant(tenant, 'write', async (client, found) => {
          const record = await lockRecord(client, { tenantId: found.id, uid, cell })
          return storeChunk(client, record, request.body)
        })
        request.log.info({ weld: uid, seq: request.body.seq, ...receipt }, 'chunk stored')
        return receipt
      },
    )

    app.post(
      INGEST_ROUTES.close,
      {
        ...route,
        schema: {
          security: bearer,
          params: WeldParams,
          body: CloseRecord,
          response: { 200: RecordStatus, ...errorResponses },
        },
      },
      async (request) => {
        const { tenant, cell } = cellOf(request)
        return ingestDatabase.withTenant(tenant, 'write', async (client, found) => {
          const record = await lockRecord(client, { tenantId: found.id, uid: request.params.uid, cell })
          return closeRecord(client, record, request.body)
        })
      },
    )
  }
}

export function ingestRoutes(dependencies: Dependencies): FastifyPluginAsyncZod {
  return async (app) => {
    // With an external identity provider, cells get their tokens there.
    if (dependencies.config.demoIngest) await app.register(cellSession(dependencies))
    await app.register(recordRoutes(dependencies))
  }
}
