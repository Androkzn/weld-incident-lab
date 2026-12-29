import type { z } from 'zod'

/** What the test needs from the world. Given from outside, so that a test can stand in for it. */
export type Environment = {
  /** Address of the API, without a slash at the end. */
  base: string
  fetch: (url: string, init: RequestInit) => Promise<Response>
  /** A clock in milliseconds that only moves forward. */
  now: () => number
}

export type Answer = {
  status: number
  /** Undefined when the answer is not JSON. */
  body: unknown
  /** From sending the request for the first time to the last byte of the answer. */
  ms: number
  /** The server's own part of that. Null when the server does not say. */
  serverMs: number | null
  /** It was turned away at first. The waiting is part of `ms`. */
  sentAgain: boolean
}

type Request = { method?: 'GET' | 'POST'; token?: string; body?: unknown }

export type Send = (path: string, request?: Request) => Promise<Answer>

/** A request that did not bring what a check needs. The message is a sentence for the visitor. */
export class UnexpectedAnswer extends Error {}

const TIMEOUT_MS = 10_000

/**
 * What a gateway answers when it lets no more requests through. The same request is sent again then, as any
 * client should: nothing has happened to it yet, live checks are rolled back, decisions carry their own key.
 */
const NOT_NOW = [429, 503]
const PAUSES_MS = [250, 500, 1000]
const LONGEST_PAUSE_MS = 2000

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** Reads `app;dur=6.2` from a Server-Timing header, in which a proxy may have entries of its own. */
function serverPart(header: string | null): number | null {
  const duration = /(?:^|,)\s*app\s*;[^,]*?dur=([\d.]+)/.exec(header ?? '')?.[1]
  return duration === undefined ? null : Number(duration)
}

function whyNoAnswer(error: unknown): string {
  const timedOut =
    typeof error === 'object' && error !== null && 'name' in error && error.name === 'TimeoutError'
  return timedOut
    ? `No answer came within ${TIMEOUT_MS / 1000} seconds.`
    : 'No answer came. The network may be away.'
}

/** How long to wait before the request is sent again. Null when this answer is the final one. */
function pauseAfter(attempt: number, response: Response): number | null {
  const pause = PAUSES_MS[attempt - 1]
  if (pause === undefined || !NOT_NOW.includes(response.status)) return null
  const asked = response.headers.get('retry-after')
  // Apart from each other, so that those who were turned away together do not come back together.
  if (asked === null) return pause * (0.75 + Math.random() / 2)
  // The limit for signing in asks for up to a minute. That is too long to keep a visitor waiting.
  const askedMs = Number(asked) * 1000
  return askedMs <= LONGEST_PAUSE_MS ? askedMs : null
}

/** Ends early, with an error, when the test is stopped. */
function wait(ms: number, ended: AbortSignal): Promise<void> {
  ended.throwIfAborted()
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    const stop = () => {
      clearTimeout(timer)
      reject(new Error('The test was stopped.'))
    }
    ended.addEventListener('abort', stop, { once: true })
  })
}

/** Requests that are measured and end with the test. They carry no session but the one they are given. */
export function createClient({ base, fetch, now }: Environment, ended: AbortSignal): Send {
  return async (path, { method = 'GET', token, body } = {}) => {
    const headers = new Headers({ accept: 'application/json' })
    if (token !== undefined) headers.set('authorization', `Bearer ${token}`)
    if (body !== undefined) headers.set('content-type', 'application/json')
    const init: RequestInit = {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      // Every figure has to come from the running system.
      cache: 'no-store',
    }

    const sentAt = now()
    try {
      for (let attempt = 1; ; attempt += 1) {
        const signal = AbortSignal.any([ended, AbortSignal.timeout(TIMEOUT_MS)])
        const response = await fetch(`${base}${path}`, { ...init, signal })
        const text = await response.text()
        const pause = pauseAfter(attempt, response)
        if (pause === null) {
          return {
            status: response.status,
            body: parseJson(text),
            ms: now() - sentAt,
            serverMs: serverPart(response.headers.get('server-timing')),
            sentAgain: attempt > 1,
          }
        }
        await wait(pause, ended)
      }
    } catch (error) {
      throw new UnexpectedAnswer(whyNoAnswer(error), { cause: error })
    }
  }
}

export function describeStatus(status: number): string {
  if (status === 429) return 'The system is busy with other visitors. Try again in a minute.'
  if (status >= 500) return `The system could not answer (status ${status}).`
  return `The system gave an unexpected answer (status ${status}).`
}

/** The body of an answer, checked against the contract: an answer in another form fails the check. */
export function read<T>(answer: Answer, schema: z.ZodType<T>): T {
  if (answer.status !== 200) throw new UnexpectedAnswer(describeStatus(answer.status))
  const parsed = schema.safeParse(answer.body)
  if (!parsed.success) throw new UnexpectedAnswer('The answer does not have the agreed form.')
  return parsed.data
}
