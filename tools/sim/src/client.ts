/**
 * The ingestion client of a robot cell: sign in, open, send chunks, close. A call that may succeed
 * later is retried with exponential backoff; a chunk that still cannot be delivered waits in a
 * bounded local buffer (store and forward). Repeating a call is safe because the server is
 * idempotent (AC7.1), so a lost reply is handled like a lost request.
 */
import { ApiError } from '@weld/contracts'
import {
  CellSession,
  ChunkReceipt,
  CloseRecord,
  INGEST_ROUTES,
  OpenRecord,
  RecordRef,
  RecordStatus,
  SampleChunk,
} from '@weld/contracts/ingest'
import type { Fetch } from './link.ts'
import type { Timeline } from './timeline.ts'

/** A contract schema, as far as parsing a response needs it. */
type Schema<T> = { parse: (input: unknown) => T }

export type ClientOptions = {
  baseUrl: string
  fetch: Fetch
  timeline: Timeline
  maxAttempts?: number
  baseDelayMs?: number
  maxDelayMs?: number
  requestTimeoutMs?: number
  /** Chunks the cell can hold while the link is down. */
  bufferLimit?: number
  random?: () => number
  sleep?: (ms: number) => Promise<void>
}

/** The link or the server stayed unavailable for every attempt. Sending later may work. */
export class UnreachableError extends Error {}

/** The server understood the call and refused it. Sending it again would not help. */
export class RefusedError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export type Delivery = { seq: number; receipt: ChunkReceipt; attempts: number }

export type CellClient = {
  signIn: (tenant: string, cell: string) => Promise<void>
  open: (record: OpenRecord) => Promise<RecordRef>
  /** Null when the chunk could not be delivered and was put in the buffer. */
  sendChunk: (uid: string, chunk: SampleChunk) => Promise<Delivery | null>
  close: (uid: string, record: CloseRecord) => Promise<RecordStatus>
  /** Sends buffered chunks, oldest first, and stops at the first one that still cannot be delivered. */
  flush: () => Promise<Delivery[]>
  buffered: () => number
  /** Chunks discarded because the buffer was full. */
  discarded: () => number
}

/** Retry-After is either a number of seconds or an HTTP date. */
function retryAfterMs(response: Response): number {
  const header = response.headers.get('retry-after')
  if (header === null) return 0
  const seconds = Number(header)
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now()
  return Number.isFinite(ms) ? Math.max(0, ms) : 0
}

async function refusal(response: Response): Promise<RefusedError> {
  const body: unknown = await response.json().catch(() => null)
  const parsed = ApiError.safeParse(body)
  const detail = parsed.success ? `${parsed.data.error.code}: ${parsed.data.error.message}` : 'no error body'
  return new RefusedError(response.status, `the server refused with ${response.status} (${detail})`)
}

export function createCellClient(options: ClientOptions): CellClient {
  const {
    baseUrl,
    fetch,
    timeline,
    maxAttempts = 4,
    baseDelayMs = 200,
    maxDelayMs = 5000,
    requestTimeoutMs = 10_000,
    bufferLimit = 120,
    random = Math.random,
    sleep = (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  } = options
  let token: string | null = null
  let discarded = 0
  const buffer: { uid: string; chunk: SampleChunk }[] = []

  /** Half fixed, half random: cells that lost the link together do not all come back together. */
  const backoffMs = (attempt: number) =>
    Math.round(Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1)) * (0.5 + random() / 2))

  async function post<T>(path: string, body: unknown, schema: Schema<T>, what: string) {
    const headers: Record<string, string> = { 'content-type': 'application/json' }
    if (token !== null) headers.authorization = `Bearer ${token}`

    for (let attempt = 1; ; attempt += 1) {
      let problem: string
      let wait = 0
      try {
        const response = await fetch(`${baseUrl}${path}`, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(requestTimeoutMs),
        })
        if (response.ok) {
          // Reading the body is still the network; checking it against the contract is not.
          const payload: unknown = await response.json()
          return { payload, attempts: attempt, schema }
        }
        if (response.status !== 429 && response.status < 500) throw await refusal(response)
        problem = `the server answered ${response.status}`
        wait = retryAfterMs(response)
      } catch (error) {
        if (error instanceof RefusedError) throw error
        problem = error instanceof Error ? error.message : 'network error'
      }
      if (attempt >= maxAttempts) {
        throw new UnreachableError(`${what}: no success in ${attempt} attempts (${problem})`)
      }
      const delay = Math.max(wait, backoffMs(attempt))
      if (buffer.length === 0) timeline.note('cell', `retries ${what} in ${delay} ms (${problem})`)
      await sleep(delay)
    }
  }

  async function call<T>(path: string, body: unknown, schema: Schema<T>, what: string) {
    const { payload, attempts } = await post(path, body, schema, what)
    return { value: schema.parse(payload), attempts }
  }

  const pathOf = (template: string, uid: string) => template.replace(':uid', encodeURIComponent(uid))

  async function deliver(uid: string, chunk: SampleChunk): Promise<Delivery> {
    const path = pathOf(INGEST_ROUTES.chunks, uid)
    const { value, attempts } = await call(path, chunk, ChunkReceipt, `chunk ${chunk.seq}`)
    const unremarkable = attempts === 1 && value.repeated + value.conflicting === 0 && !value.reevaluated
    if (unremarkable) {
      timeline.stored(chunk.seq, value.stored)
    } else {
      const revised = value.reevaluated ? ', record evaluated again' : ''
      timeline.note(
        'server',
        `chunk ${chunk.seq}: ${value.stored} stored, ${value.repeated} repeated, ` +
          `${value.conflicting} conflicting${revised}`,
      )
    }
    return { seq: chunk.seq, receipt: value, attempts }
  }

  function keep(uid: string, chunk: SampleChunk, reason: string) {
    buffer.push({ uid, chunk })
    if (buffer.length > bufferLimit) {
      // The oldest goes: the record will show a gap, which is true, rather than the cell running out.
      const dropped = buffer.shift()
      discarded += 1
      timeline.note('cell', `buffer full: discards chunk ${dropped?.chunk.seq}`)
    }
    timeline.note('cell', `keeps ${reason}; buffered: ${buffer.length}`)
  }

  return {
    buffered: () => buffer.length,
    discarded: () => discarded,
    signIn: async (tenant, cell) => {
      token = null
      const session = await call(INGEST_ROUTES.cellSession, { tenant, cell }, CellSession, 'sign-in')
      token = session.value.accessToken
      timeline.note('cell', `signs in as ${tenant}/${cell}`)
    },
    open: async (record) => {
      const { value } = await call(INGEST_ROUTES.open, OpenRecord.parse(record), RecordRef, 'open')
      const already = value.created ? '' : ' (already known: a repeat changes nothing)'
      timeline.note('server', `record ${record.weldNo} is open${already}`)
      return value
    },
    sendChunk: async (uid, chunk) => {
      try {
        return await deliver(uid, SampleChunk.parse(chunk))
      } catch (error) {
        if (!(error instanceof UnreachableError)) throw error
        keep(uid, chunk, error.message)
        return null
      }
    },
    close: async (uid, record) => {
      const path = pathOf(INGEST_ROUTES.close, uid)
      const { value } = await call(path, CloseRecord.parse(record), RecordStatus, 'close')
      const revised = value.revisedAfterLateData ? ', revised after late data' : ''
      timeline.note('server', `closed: ${value.status}, evaluation ${value.evaluationNo}${revised}`)
      return value
    },
    flush: async () => {
      const delivered: Delivery[] = []
      let next = buffer[0]
      while (next !== undefined) {
        try {
          delivered.push(await deliver(next.uid, next.chunk))
        } catch (error) {
          if (!(error instanceof UnreachableError)) throw error
          break
        }
        buffer.shift()
        next = buffer[0]
      }
      return delivered
    },
  }
}
