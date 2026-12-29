import type { ApiError } from '@weld/contracts'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod'

type ErrorCode =
  | 'invalid_request'
  | 'unauthenticated'
  | 'forbidden'
  | 'not_found'
  | 'idempotency_conflict'
  | 'stale_evaluation'
  | 'record_conflict'
  | 'rate_limited'
  | 'overloaded'
  | 'internal'

export class HttpError extends Error {
  readonly statusCode: number
  readonly code: ErrorCode

  constructor(statusCode: number, code: ErrorCode, message: string) {
    super(message)
    this.statusCode = statusCode
    this.code = code
  }
}

export const unauthenticated = () =>
  new HttpError(401, 'unauthenticated', 'A valid access token is required.')
export const forbidden = () => new HttpError(403, 'forbidden', 'Your role does not allow this action.')
export const notFound = (what = 'Resource') => new HttpError(404, 'not_found', `${what} not found.`)
export const invalidRequest = (message: string) => new HttpError(400, 'invalid_request', message)
export const idempotencyConflict = () =>
  new HttpError(409, 'idempotency_conflict', 'This idempotency key was already used for a different request.')

export const staleEvaluation = () =>
  new HttpError(
    409,
    'stale_evaluation',
    'The weld was evaluated again. Reload it and decide on what you see.',
  )
export const recordConflict = (message: string) => new HttpError(409, 'record_conflict', message)

const RETRY_AFTER_SECONDS = 2

/** What pg-pool says when every connection stayed in use for as long as a request may wait. It has no code. */
const NO_FREE_CONNECTION = 'timeout exceeded when trying to connect'
/** The same at the database: it accepts no more connections. */
const TOO_MANY_CONNECTIONS = '53300'

function property(error: unknown, name: string): unknown {
  return typeof error === 'object' && error !== null ? Reflect.get(error, name) : undefined
}

/** Turns anything thrown into what the caller may see. Nothing internal passes through. */
function toHttpError(error: unknown): HttpError {
  if (error instanceof HttpError) return error
  if (hasZodFastifySchemaValidationErrors(error)) {
    const named = property(error, 'validationContext')
    const context = typeof named === 'string' ? named : 'request'
    const issues = error.validation.map((issue) => `${context}${issue.instancePath}: ${issue.message}`)
    return invalidRequest(issues.slice(0, 5).join('; '))
  }
  // PostgreSQL class 22 (data exception): a value passed the schema but the database cannot hold it.
  const sqlState = property(error, 'code')
  if (typeof sqlState === 'string' && /^22[0-9A-Z]{3}$/.test(sqlState)) {
    return invalidRequest('A value in the request is out of range.')
  }
  // AC8.3: the service is busy, not broken.
  if (sqlState === TOO_MANY_CONNECTIONS || property(error, 'message') === NO_FREE_CONNECTION) {
    return new HttpError(503, 'overloaded', 'The service is busy. Try again in a moment.')
  }
  const statusCode = property(error, 'statusCode')
  if (statusCode === 429) return new HttpError(429, 'rate_limited', 'Too many requests. Try again shortly.')
  if (statusCode === 413) return new HttpError(413, 'invalid_request', 'The request body is too large.')
  if (statusCode === 415) return new HttpError(415, 'invalid_request', 'The content type is not supported.')
  if (typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500) {
    return new HttpError(statusCode, 'invalid_request', 'The request could not be read.')
  }
  return new HttpError(500, 'internal', 'Something went wrong on the server.')
}

function sendError(request: FastifyRequest, reply: FastifyReply, error: HttpError) {
  const body: ApiError = { error: { code: error.code, message: error.message, requestId: request.id } }
  if (error.code === 'overloaded') reply.header('retry-after', RETRY_AFTER_SECONDS)
  return reply.code(error.statusCode).send(body)
}

export function registerErrorHandling(app: FastifyInstance): void {
  app.setErrorHandler((error, request, reply) => {
    const httpError = toHttpError(error)
    if (httpError.statusCode >= 500) request.log.error({ err: error }, 'request failed')
    return sendError(request, reply, httpError)
  })
  app.setNotFoundHandler((request, reply) => sendError(request, reply, notFound('Route')))
}
