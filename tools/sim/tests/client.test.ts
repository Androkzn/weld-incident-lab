import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RefusedError, UnreachableError, createCellClient } from '../src/client.ts'
import type { ClientOptions } from '../src/client.ts'
import { createTimeline } from '../src/timeline.ts'

const UID = '00000000-0000-4000-8000-000000000001'
const RECEIPT = { stored: 1, repeated: 0, conflicting: 0, reevaluated: false }
const sample = { current: 220, voltage: 24, wireFeedSpeed: 8, travelSpeed: 5, state: null }
const chunk = (seq: number) => ({ seq, samples: [{ ...sample, tMs: seq * 50 }] })
const reply = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers })

function client(fetch: ClientOptions['fetch'], changes: Partial<ClientOptions> = {}) {
  return createCellClient({
    baseUrl: 'http://api.test',
    fetch,
    timeline: createTimeline(() => {}),
    random: () => 1,
    baseDelayMs: 100,
    maxDelayMs: 400,
    maxAttempts: 5,
    ...changes,
  })
}

/** Answers with each entry in turn, then with a receipt. Records when each call was made. */
function scripted(...answers: (Response | Error)[]) {
  const times: number[] = []
  const fetch = async () => {
    times.push(Date.now())
    const next = answers.shift() ?? reply(RECEIPT)
    if (next instanceof Error) throw next
    return next
  }
  const gaps = () => times.slice(1).map((time, index) => time - (times[index] ?? 0))
  return { fetch, gaps, times }
}

describe('retries', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('backs off exponentially up to a limit on network errors and 5xx', async () => {
    const server = scripted(new TypeError('down'), reply({}, 500), reply({}, 503), new TypeError('down'))
    const sent = client(server.fetch).sendChunk(UID, chunk(0))
    await vi.runAllTimersAsync()
    expect((await sent)?.attempts).toBe(5)
    expect(server.gaps()).toEqual([100, 200, 400, 400])
  })

  it('adds jitter: half of the delay is random', async () => {
    const server = scripted(new TypeError('down'), new TypeError('down'))
    const sent = client(server.fetch, { random: () => 0 }).sendChunk(UID, chunk(0))
    await vi.runAllTimersAsync()
    await sent
    expect(server.gaps()).toEqual([50, 100])
  })

  it('waits as long as Retry-After says on 429', async () => {
    const server = scripted(reply({}, 429, { 'retry-after': '3' }))
    const sent = client(server.fetch).sendChunk(UID, chunk(0))
    await vi.advanceTimersByTimeAsync(2999)
    expect(server.times).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect((await sent)?.attempts).toBe(2)
  })

  it('does not retry a refusal', async () => {
    const body = { error: { code: 'invalid_request', message: 'bad', requestId: 'r' } }
    const server = scripted(reply(body, 400))
    await expect(client(server.fetch).sendChunk(UID, chunk(0))).rejects.toThrow(RefusedError)
    expect(server.times).toHaveLength(1)
  })

  it('rejects a response that breaks the contract', async () => {
    const server = scripted(reply({ stored: 'many' }))
    await expect(client(server.fetch).sendChunk(UID, chunk(0))).rejects.toThrow()
    expect(server.times).toHaveLength(1)
  })

  it('reports an unreachable server when a record cannot be closed', async () => {
    const down = () => Promise.reject(new TypeError('down'))
    const closed = client(down).close(UID, { durationMs: 1000, stateSpans: null })
    const failure = expect(closed).rejects.toThrow(UnreachableError)
    await vi.runAllTimersAsync()
    await failure
  })
})

describe('store and forward', () => {
  let online = false
  const delivered: number[] = []
  const fetch = async (_url: string, init?: RequestInit) => {
    if (!online) throw new TypeError('down')
    delivered.push((JSON.parse(init?.body as string) as { seq: number }).seq)
    return reply(RECEIPT)
  }
  beforeEach(() => {
    online = false
    delivered.length = 0
  })

  it('keeps chunks while the link is down and sends them oldest first when it returns', async () => {
    const cell = client(fetch, { maxAttempts: 1 })
    for (const seq of [0, 1, 2]) expect(await cell.sendChunk(UID, chunk(seq))).toBeNull()
    expect(await cell.flush()).toEqual([])
    expect(cell.buffered()).toBe(3)
    online = true
    expect(await cell.flush()).toHaveLength(3)
    expect(delivered).toEqual([0, 1, 2])
    expect(cell.buffered()).toBe(0)
  })

  it('discards the oldest chunk when the buffer is full', async () => {
    const cell = client(fetch, { maxAttempts: 1, bufferLimit: 2 })
    for (const seq of [0, 1, 2, 3]) await cell.sendChunk(UID, chunk(seq))
    expect(cell.buffered()).toBe(2)
    expect(cell.discarded()).toBe(2)
    online = true
    await cell.flush()
    expect(delivered).toEqual([2, 3])
  })
})
