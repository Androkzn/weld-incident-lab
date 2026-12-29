import type { Role } from '@weld/contracts'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { forbidden, unauthenticated } from '../errors.ts'
import type { CellPrincipal, Principal, Tokens } from './tokens.ts'

declare module 'fastify' {
  interface FastifyRequest {
    principal: Principal | null
    cell: CellPrincipal | null
  }
  interface FastifyContextConfig {
    /** Roles that may call the route. Absent means every signed-in role. */
    roles?: readonly Role[]
  }
}

function bearerToken(request: FastifyRequest): string {
  const match = /^Bearer ([^\s]+)$/i.exec(request.headers.authorization ?? '')
  if (!match?.[1]) throw unauthenticated()
  return match[1]
}

/**
 * Protects every route registered in `scope`. It runs at preParsing: after the rate limiter, so that
 * bad tokens are counted, and before the body is read or validated (spec AC6.1, AC6.3).
 */
export function requireToken(scope: FastifyInstance, tokens: Tokens): void {
  scope.addHook('preParsing', async (request) => {
    const principal = await tokens.verify(bearerToken(request))
    const { roles } = request.routeOptions.config
    if (roles && !roles.includes(principal.role)) throw forbidden()
    request.principal = principal
  })
}

/** The same for ingestion, where only the token of a cell is accepted (spec AC7.3). */
export function requireCellToken(scope: FastifyInstance, tokens: Tokens): void {
  scope.addHook('preParsing', async (request) => {
    request.cell = await tokens.verifyCell(bearerToken(request))
  })
}

export function principalOf(request: FastifyRequest): Principal {
  if (!request.principal) throw unauthenticated()
  return request.principal
}

export function cellOf(request: FastifyRequest): CellPrincipal {
  if (!request.cell) throw unauthenticated()
  return request.cell
}
