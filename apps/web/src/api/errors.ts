/** Every failed request, whatever went wrong, in one shape. */
export type ApiFailure = {
  /** The server's error code, or `network_error`, `contract_mismatch`, `http_<status>`. */
  code: string
  message: string
  requestId: string | null
  /** Null when no response arrived. */
  status: number | null
}

function isApiFailure(error: unknown): error is ApiFailure {
  return typeof error === 'object' && error !== null && 'code' in error && 'status' in error
}

/** A sentence a person can read and quote to support, with the request id when there is one (R11). */
export function describeError(error: unknown): string {
  if (isApiFailure(error)) {
    const reference = error.requestId ? ` (request ${error.requestId})` : ''
    const code = error.code === 'contract_mismatch' ? 'contract_mismatch: ' : ''
    return `${code}${error.message}${reference}`
  }
  if (error instanceof Error) return error.message
  return 'Something went wrong.'
}

export const isNotFound = (error: unknown): boolean => isApiFailure(error) && error.status === 404

/** The record was evaluated again after the detail on screen was read (AC4.5). */
export const isStaleEvaluation = (error: unknown): boolean =>
  isApiFailure(error) && error.code === 'stale_evaluation'

/** True when the server may have acted although the client has no confirmation. */
export function outcomeUnknown(error: unknown): boolean {
  if (!isApiFailure(error)) return true
  return error.status === null || error.status >= 500 || error.code === 'contract_mismatch'
}
