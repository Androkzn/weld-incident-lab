import { describe, expect, it } from 'vitest'
import { createLink } from '../src/link.ts'
import type { FaultPlan } from '../src/link.ts'
import { pickSeqs } from '../src/random.ts'
import { runScenario } from '../src/scenarios.ts'
import { createTimeline } from '../src/timeline.ts'
import { createFakeServer } from './server.ts'

const quiet = createTimeline(() => {})

async function arrivals(seed: number, name: 'reordered' | 'lost-reply') {
  const server = createFakeServer()
  await runScenario(name, {
    baseUrl: 'http://api.test',
    fetch: server.fetch,
    timeline: quiet,
    tenant: 'northline',
    cell: 'R-01',
    weldNo: 'W-SIM-SEED',
    seed,
    speed: 0,
    now: new Date(0),
    sleep: async () => {},
  })
  return server.log
}

/** A link in front of a server that only counts, to watch one fault at a time. */
function watched(plan: FaultPlan) {
  const arrived: string[] = []
  const link = createLink(
    plan,
    async (url) => {
      arrived.push(url.endsWith('/close') ? 'close' : 'chunk')
      return new Response(JSON.stringify({ stored: 1, repeated: 0, conflicting: 0, reevaluated: false }))
    },
    quiet,
  )
  const sample = { tMs: 0, current: 1, voltage: 1, wireFeedSpeed: 1, travelSpeed: 1, state: null }
  const chunk = () =>
    link.fetch('http://api.test/v1/ingest/welds/x/chunks', {
      body: JSON.stringify({ seq: 0, samples: [sample] }),
    })
  const close = () => link.fetch('http://api.test/v1/ingest/welds/x/close', { body: '{}' })
  return { link, arrived, chunk, close }
}

describe('link', () => {
  it('is deterministic per seed', async () => {
    for (const name of ['reordered', 'lost-reply'] as const) {
      expect(await arrivals(7, name)).toEqual(await arrivals(7, name))
      expect(await arrivals(7, name)).not.toEqual(await arrivals(8, name))
    }
    expect(pickSeqs(3, 5, 24)).toEqual(pickSeqs(3, 5, 24))
  })

  it('drops the first attempt only', async () => {
    const { arrived, chunk } = watched({ drop: [0] })
    await expect(chunk()).rejects.toThrow(TypeError)
    expect(arrived).toEqual([])
    await chunk()
    expect(arrived).toEqual(['chunk'])
  })

  it('delays a chunk until the record is closed', async () => {
    const { arrived, chunk, close } = watched({ delayPastClose: [0] })
    const delayed = chunk()
    expect(arrived).toEqual([])
    await close()
    await delayed
    expect(arrived).toEqual(['close', 'chunk'])
  })

  it('is down until restored', async () => {
    const { link, chunk } = watched({ outage: { from: 0, chunks: 1 } })
    await expect(chunk()).rejects.toThrow('link down')
    await expect(chunk()).rejects.toThrow('link down')
    link.restore()
    await expect(chunk()).resolves.toBeInstanceOf(Response)
  })

  it('delivers the call before losing the reply', async () => {
    const { arrived, close } = watched({ loseReply: { close: true } })
    await expect(close()).rejects.toThrow('reply lost')
    expect(arrived).toEqual(['close'])
  })
})
