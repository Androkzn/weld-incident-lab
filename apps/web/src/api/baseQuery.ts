import type { BaseQueryFn } from '@reduxjs/toolkit/query'
import { ApiError } from '@weld/contracts'
import type { SessionState } from '../session/sessionSlice.ts'
import { sessionEnded } from '../session/sessionSlice.ts'
import { isExpired } from '../session/storage.ts'
import type { ApiFailure } from './errors.ts'

export type ApiRequest = {
  url: string
  method?: 'GET' | 'POST'
  body?: unknown
  /** Hand back the body exactly as received, for a document that must be saved unchanged. */
  asText?: boolean
}

export const apiBase = (): string =>
  (import.meta.env.VITE_API_BASE || window.location.origin).replace(/\/$/, '')

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function toFailure(status: number, body: unknown): ApiFailure {
  const parsed = ApiError.safeParse(body)
  if (parsed.success) return { ...parsed.data.error, status }
  return {
    code: `http_${status}`,
    message: `The server answered with status ${status}.`,
    requestId: null,
    status,
  }
}

/** Before each further attempt. Spread at random, so that those who were turned away together do not return together. */
const PAUSES_MS = [300, 900, 2000]

const pause = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true })
  })

/** Refused before our API saw it, because too much was under way: such an answer does not have our form. */
const turnedAway = (status: number, text: string): boolean =>
  (status === 429 || status === 503) && !ApiError.safeParse(parseJson(text)).success

/**
 * Sends a request again that the gateway turned away. What our API itself refuses is left to the person
 * (AC8.3): it has waited already, and asking again at once would add to its load.
 */
async function sendThroughGateway(
  send: () => Promise<Response>,
  signal: AbortSignal,
  pauses: number[] = PAUSES_MS,
): Promise<{ response: Response; text: string }> {
  const response = await send()
  // A connection that drops while the body is read leaves nothing to parse.
  const text = await response.text().catch(() => '')
  const [next, ...later] = pauses
  if (next === undefined || !turnedAway(response.status, text)) return { response, text }
  await pause(next * (0.5 + Math.random()), signal)
  return sendThroughGateway(send, signal, later)
}

export const baseQuery: BaseQueryFn<ApiRequest, unknown, ApiFailure> = async (request, queryApi) => {
  const { session } = (queryApi.getState() as { session: SessionState }).session
  if (session && isExpired(session)) {
    queryApi.dispatch(sessionEnded('expired'))
    return {
      error: { code: 'session_expired', message: 'Your session expired.', requestId: null, status: 401 },
    }
  }

  const headers = new Headers({ accept: 'application/json' })
  if (session) headers.set('authorization', `Bearer ${session.accessToken}`)
  if (request.body !== undefined) headers.set('content-type', 'application/json')

  const send = () =>
    fetch(`${apiBase()}${request.url}`, {
      method: request.method ?? 'GET',
      headers,
      body: request.body === undefined ? undefined : JSON.stringify(request.body),
      signal: queryApi.signal,
    })

  let answer: Awaited<ReturnType<typeof sendThroughGateway>>
  try {
    answer = await sendThroughGateway(send, queryApi.signal)
  } catch {
    return {
      error: {
        code: 'network_error',
        message: 'The server could not be reached. Check the connection and try again.',
        requestId: null,
        status: null,
      },
    }
  }

  const { response, text } = answer
  if (response.ok) return { data: request.asText ? text : parseJson(text) }

  if (response.status === 401 && session) {
    // A late answer to an earlier session's request must not end the current one.
    const current = (queryApi.getState() as { session: SessionState }).session.session
    if (current?.accessToken === session.accessToken) queryApi.dispatch(sessionEnded('unauthorized'))
  }
  return { error: toFailure(response.status, parseJson(text)) }
}
