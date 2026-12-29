import { CreateReview, SignedEvidencePackage, WeldDetail } from '@weld/contracts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CHECK_IDS, CROWD, median, QUEUE } from '../../src/live-test/report.ts'
import { createLiveTest } from '../../src/live-test/run.ts'
import { createWorld, failedIn, runIn, type World } from './world.ts'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const path = (request: Request) => new URL(request.url).pathname
const isQueue = (request: Request) => {
  const { pathname, searchParams } = new URL(request.url)
  return (
    pathname === '/v1/welds' &&
    searchParams.get('review') === 'unreviewed' &&
    searchParams.get('status') === 'out_of_window,not_verifiable'
  )
}
const busy = (status: number, headers = {}) => Response.json({ message: 'Not now' }, { status, headers })

describe('a system that keeps its promises', () => {
  it('AC14.5 runs 14 checks one after another and says what each has measured', async () => {
    const { reports, last } = await runIn(createWorld())
    expect(last).toMatchObject({ phase: 'finished' })
    expect(last.checks.map((check) => check.id)).toEqual([...CHECK_IDS])
    expect(last.checks).toHaveLength(14)
    for (const check of last.checks) {
      expect(check.state, check.id).toBe('passed')
      expect(check.observed, check.id).toMatch(/\.$/)
      expect(check.figure?.value, check.id).toMatch(/\d/)
    }

    // Nothing runs beside a check that is being timed.
    const running = reports.map((report) => report.checks.filter((check) => check.state === 'running').length)
    expect(Math.max(...running)).toBe(1)
    const order = reports.flatMap(
      (report) => report.checks.find((check) => check.state === 'running')?.id ?? [],
    )
    expect([...new Set(order)]).toEqual([...CHECK_IDS])
  })

  it('AC14.6 measures the queue and the crowd, and leaves out the requests that wake the system up', async () => {
    const world = createWorld()
    // The system wakes slowly, and one of the twelve queue requests takes longer than the rest.
    let queued = 0
    world.takes = (request) => {
      if (path(request) === '/healthz') return 1300
      return isQueue(request) && ++queued === 5 ? 90 : 20
    }
    const { last, check } = await runIn(world)
    expect(last.wakeUpMs).toBe(6500)
    expect(queued).toBe(QUEUE.requests + CROWD.requests)
    expect(last.queueMs).toHaveLength(QUEUE.requests)
    expect(last.crowdMs).toHaveLength(CROWD.requests)
    expect(median(last.queueMs)).toBe(20)
    expect(check('queue')).toMatchObject({
      figure: { value: '90 ms', label: 'slowest of 12' },
      observed: 'Browser median 20 ms. Server median 4 ms.',
    })
    // The clock of this test moves with every answer, so the fifth of five comes after 100 ms.
    expect(check('crowd')).toMatchObject({
      figure: { value: '100 ms', label: 'slowest of 5' },
      observed: 'All 5 requests returned valid queues.',
    })
    expect(last.reviewMs).toEqual([40, 40, 40, 40, 40])
    expect(check('weld')).toMatchObject({
      figure: { value: '40 ms', label: 'median of 5' },
      observed: 'All 5 results matched their readings. Slowest 40 ms.',
    })
    expect(last.recovery).toEqual({
      expected: 41,
      recovered: 41,
      duplicates: 0,
      durationMs: 5.6,
      passed: true,
    })
    expect(check('late_data').figure).toEqual({ value: '6 ms', label: 'server recovery' })
    expect(last.totalMs).toBe(world.now())
  })

  it('AC14.6 does without the part of the server when the server does not say it', async () => {
    const world = createWorld()
    const { fetch } = world
    world.fetch = async (url, init) => {
      const response = await fetch(url, init)
      response.headers.delete('server-timing')
      return response
    }
    const { check } = await runIn(world)
    expect(check('queue')).toMatchObject({ state: 'passed', observed: 'Browser median 10 ms.' })
  })

  it.each([
    { load: undefined, parallel: 5, total: 55 },
    { load: 10, parallel: 10, total: 70 },
    { load: 'all', parallel: 16, total: 88 },
  ] as const)(
    'AC14.6 sends $total requests with $parallel distinct sessions in the burst',
    async ({ load, parallel, total }) => {
      const world = createWorld()
      const { fetch } = world
      let open = 0
      let most = 0
      let signingIn = 0
      let peakSignIns = 0
      world.fetch = async (url, init) => {
        const session = url.endsWith('/demo-session')
        if (session) peakSignIns = Math.max(peakSignIns, ++signingIn)
        most = Math.max(most, (open += 1))
        return fetch(url, init).finally(() => {
          open -= 1
          if (session) signingIn -= 1
        })
      }
      const { last } = await runIn(world, undefined, load)
      expect(failedIn(last)).toEqual([])
      expect(world.requests).toHaveLength(total)
      expect(peakSignIns).toBeLessThanOrEqual(4)
      expect(most).toBe(parallel)
      const tokens = world.received.filter(isQueue).map((request) => request.headers.get('authorization'))
      expect(tokens).toHaveLength(12 + parallel)
      expect(new Set(tokens.slice(0, 12)).size).toBe(1)
      const burst = tokens.slice(12)
      expect(new Set(burst).size).toBe(parallel)
      for (const token of burst) expect(token).toMatch(/^Bearer mock\.northline\.qa\./)
    },
  )
})

describe('AC14.7 evidence and access', () => {
  it('AC14.7 holds only if a changed record is not taken for the signed one', async () => {
    // A verifier that nods at everything would pass without the second look.
    vi.spyOn(crypto.subtle, 'verify').mockResolvedValue(true)
    const { last, check } = await runIn(createWorld())
    expect(failedIn(last)).toEqual(['evidence'])
    expect(check('evidence').observed).toBe('A changed record was taken for the signed one.')
  })

  it('AC14.7 does not hold if the record is not the one that was signed', async () => {
    const world = createWorld()
    const { fetch } = world
    world.fetch = async (url, init) => {
      const response = await fetch(url, init)
      if (!url.endsWith('/evidence-package')) return response
      const { document, jws } = SignedEvidencePackage.parse(await response.json())
      return Response.json({ document: { ...document, generatedBy: 'Somebody else' }, jws })
    }
    const { last, check } = await runIn(world)
    expect(failedIn(last)).toEqual(['evidence'])
    expect(check('evidence').observed).toBe('The signature does not fit the record.')
  })

  it.each([
    ['other_shop', 'GET', /\/v1\/welds\/[^/]+$/, 'neighbour', 'Harbour Pipe Works could open it.'],
    ['other_role', 'POST', /\/reviews$/, 'manager', 'The decision of a production manager was recorded.'],
    ['changed_token', 'GET', /\/v1\/me$/, 'forged', 'The changed one was accepted like the real one.'],
  ] as const)(
    'AC14.7 %s does not hold when the request is not refused',
    async (id, method, route, who, says) => {
      const world = createWorld()
      const asks = (request: Request) => {
        const token = request.headers.get('authorization') ?? ''
        if (who === 'neighbour') return token.includes('.harbour.')
        if (who === 'manager') return token.includes('.manager.')
        return token.includes('.A')
      }
      world.instead = (request) =>
        request.method === method && route.test(path(request)) && asks(request)
          ? Response.json({}, { status: 200 })
          : undefined
      const { last, check } = await runIn(world)
      expect(failedIn(last)).toEqual([id])
      expect(check(id)).toMatchObject({ figure: { value: '200' }, observed: says })
    },
  )

  it('AC14.7 sends a decision that is complete, so only the role can be the reason', async () => {
    const world = createWorld()
    const { check } = await runIn(world)
    const decision = world.received.find((request) => path(request).endsWith('/reviews'))
    expect(CreateReview.safeParse(await decision?.json()).success).toBe(true)
    expect(check('other_role')).toMatchObject({ state: 'passed', figure: { value: '403', label: 'refused' } })
  })
})

describe('AC14.8 when something does not hold', () => {
  it('AC14.8 says why, goes on with the rest and counts what held', async () => {
    const world = createWorld()
    const observed = 'The weld is at evaluation 1, not marked as revised.'
    world.instead = (request) =>
      path(request).endsWith('/late_data')
        ? Response.json({ name: 'late_data', passed: false, observed, durationMs: 31 })
        : undefined
    const { last, check } = await runIn(world)
    expect(check('late_data')).toEqual({
      id: 'late_data',
      state: 'failed',
      figure: null,
      observed,
    })
    expect(last.recovery).toBeNull()
    expect(failedIn(last)).toEqual(['late_data'])
    expect(last.phase).toBe('finished')
  })

  it('AC14.8 misses its target when one answer is too slow', async () => {
    const world = createWorld()
    let asked = 0
    world.takes = (request) => (isQueue(request) && (asked += 1) === 3 ? 600 : 10)
    const { last, check } = await runIn(world)
    expect(failedIn(last)).toEqual(['queue'])
    expect(check('queue')).toMatchObject({
      figure: { value: '600 ms' },
      observed: 'Browser median 10 ms. Server median 4 ms. 1 exceeded 500 ms.',
    })
  })

  it('AC14.8 counts only valid queues even if one concurrent response fails', async () => {
    const world = createWorld()
    let queued = 0
    world.instead = (request) => (isQueue(request) && ++queued === QUEUE.requests + 1 ? busy(500) : undefined)
    const { last, check } = await runIn(world)
    expect(failedIn(last)).toEqual(['crowd'])
    expect(last.crowdMs).toHaveLength(4)
    expect(check('crowd').observed).toBe('4 of 5 valid responses. The system could not answer (status 500).')
  })

  it('AC14.8 fails on one slow weld even when its median is fast', async () => {
    const world = createWorld()
    let signals = 0
    world.takes = (request) => (path(request).endsWith('/signals') && ++signals === 3 ? 600 : 10)
    const { last, check } = await runIn(world)
    expect(failedIn(last)).toEqual(['weld'])
    expect(last.reviewMs).toEqual([20, 20, 610, 20, 20])
    expect(check('weld')).toMatchObject({
      figure: { value: '20 ms', label: 'median of 5' },
      observed: 'All 5 results matched their readings. Slowest 610 ms. Limit 500 ms exceeded.',
    })
  })

  it('AC14.8 does not accept an answer in another form than agreed', async () => {
    const world = createWorld()
    world.instead = (request) =>
      path(request).endsWith('/signals') ? Response.json({ series: 'none' }) : undefined
    const { last, check } = await runIn(world)
    expect(failedIn(last)).toEqual(['weld'])
    expect(check('weld')).toMatchObject({
      figure: null,
      observed: 'The answer does not have the agreed form.',
    })
  })

  it('AC14.8 notices readings that belong to another evaluation than the result', async () => {
    const world = createWorld()
    const { fetch } = world
    world.fetch = async (url, init) => {
      const response = await fetch(url, init)
      if (init.method !== 'GET' || !/\/v1\/welds\/[^/]+$/.test(url) || !response.ok) return response
      const detail = WeldDetail.parse(await response.json())
      return Response.json({ ...detail, evaluation: { ...detail.evaluation, evaluationNo: 2 } })
    }
    const { last, check } = await runIn(world)
    expect(failedIn(last)).toEqual(['weld'])
    expect(check('weld').observed).toBe('The readings belong to a different evaluation.')
  })

  it('AC14.8 ends in plain words when the network is away', async () => {
    const world = createWorld()
    world.fetch = () => Promise.reject(new TypeError('Failed to fetch'))
    const { last } = await runIn(world)
    expect(last).toMatchObject({ phase: 'finished', wakeUpMs: null })
    expect(failedIn(last)).toHaveLength(14)
    for (const check of last.checks) {
      expect(check.observed, check.id).toContain('No answer came. The network may be away.')
      expect(check.figure, check.id).toBeNull()
    }
  })

  it('AC14.8 keeps what was measured before the network went away', async () => {
    const world = createWorld()
    const { fetch } = world
    let away = false
    world.fetch = (url, init) => {
      away ||= url.endsWith('/repeated_decision')
      return away ? Promise.reject(new TypeError('Failed to fetch')) : fetch(url, init)
    }
    const { last } = await runIn(world)
    expect(last.checks.map((check) => check.state)).toEqual([
      ...Array.from({ length: 8 }, () => 'passed'),
      ...Array.from({ length: 6 }, () => 'failed'),
    ])
  })
})

describe('AC14.9 sessions and runs', () => {
  it('AC14.9 reuses sessions after transient errors and replaces only an expired session', async () => {
    const world = createWorld()
    const signIns = () => world.requests.filter((request) => request === 'POST /v1/auth/demo-session').length
    const test = createLiveTest(world)
    await runIn(world, test)
    expect(signIns()).toBe(8)
    await runIn(world, test)
    expect(signIns()).toBe(8)

    world.instead = (request) => (path(request) === '/v1/me' ? busy(500) : undefined)
    expect(failedIn((await runIn(world, test)).last)).toEqual(['changed_token'])
    world.instead = () => undefined
    expect(failedIn((await runIn(world, test)).last)).toEqual([])
    expect(signIns()).toBe(8)

    world.instead = (request) => (path(request).endsWith('/evidence-package') ? busy(401) : undefined)
    expect(failedIn((await runIn(world, test)).last)).toEqual(['evidence'])
    world.instead = () => undefined
    expect(failedIn((await runIn(world, test)).last)).toEqual([])
    expect(signIns()).toBe(9)
  })

  it('AC14.9 runs once when it is started twice', async () => {
    const world = createWorld()
    const test = createLiveTest(world)
    const [first, second] = [vi.fn(), vi.fn()]
    await Promise.all([test.run(first), test.run(second)])
    expect(first).toHaveBeenCalled()
    expect(second).not.toHaveBeenCalled()
    expect(world.requests.filter((request) => request === 'GET /healthz')).toHaveLength(5)
  })

  it('AC14.9 stops asking and reporting when the visitor leaves', async () => {
    const world = createWorld()
    const test = createLiveTest(world)
    world.instead = (request) => {
      if (path(request).endsWith('/excursion')) test.stop()
      return undefined
    }
    const { check } = await runIn(world, test)
    expect(world.requests.at(-1)).toBe('POST /v1/live-checks/excursion')
    expect(check('excursion').state).toBe('running')
  })
})

describe('AC14.6 a system that turns requests away', () => {
  /** Pauses take no real time: they are written down, and the clock of the test moves on instead. */
  function skipPauses(world: World): number[] {
    const pauses: number[] = []
    const { now } = world
    world.now = () => now() + pauses.reduce((sum, ms) => sum + ms, 0)
    const skip = (resume: () => void, ms: number) => {
      pauses.push(ms)
      queueMicrotask(resume)
      return 0
    }
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(skip as unknown as typeof setTimeout)
    return pauses
  }

  it('AC14.6 sends a request again, says so and counts the waiting', async () => {
    const world = createWorld()
    const pauses = skipPauses(world)
    // Refuse the third request of the burst, after the sequential queue requests.
    let queued = 0
    world.instead = (request) => (isQueue(request) && ++queued === QUEUE.requests + 3 ? busy(503) : undefined)
    const { last, check } = await runIn(world)
    expect(failedIn(last)).toEqual([])
    expect(pauses).toHaveLength(1)
    expect(Math.max(...last.crowdMs)).toBeGreaterThan(pauses[0] ?? Infinity)
    expect(check('crowd').observed).toMatch(/ Includes retries for 1 request\.$/)
    expect(check('queue').observed).not.toContain('retries')
  })

  it('AC14.6 misses its target when the waiting takes too long', async () => {
    const world = createWorld()
    skipPauses(world)
    let turnedAway = 0
    world.instead = (request) => {
      if (!isQueue(request) || turnedAway === 2) return undefined
      turnedAway += 1
      return busy(429)
    }
    const { last, check } = await runIn(world)
    expect(failedIn(last)).toEqual(['queue'])
    expect(check('queue').observed).toBe(
      'Browser median 10 ms. Server median 4 ms. 1 exceeded 500 ms. Includes retries for 1 request.',
    )
  })

  it('AC14.6 gives up after four answers in a row that say "not now"', async () => {
    const world = createWorld()
    const pauses = skipPauses(world)
    world.instead = (request) => (path(request).endsWith('/lost_data') ? busy(503) : undefined)
    const { last, check } = await runIn(world)
    expect(world.requests.filter((request) => request.endsWith('/lost_data'))).toHaveLength(4)
    expect(pauses).toHaveLength(3)
    for (const [index, about] of [250, 500, 1000].entries()) {
      expect(pauses[index]).toBeGreaterThanOrEqual(0.75 * about)
      expect(pauses[index]).toBeLessThanOrEqual(1.25 * about)
    }
    expect(failedIn(last)).toEqual(['lost_data'])
    expect(check('lost_data').observed).toBe('The system could not answer (status 503).')
  })

  it('AC14.6 waits as long as it is asked to, up to two seconds', async () => {
    const world = createWorld()
    const pauses = skipPauses(world)
    let first = true
    world.instead = (request) => {
      if (!path(request).endsWith('/excursion') || !first) return undefined
      first = false
      return busy(429, { 'retry-after': '2' })
    }
    expect(failedIn((await runIn(world)).last)).toEqual([])
    expect(pauses).toEqual([2000])
  })

  it('AC14.6 does not wait for the limit on signing in, which can last a minute', async () => {
    const world = createWorld()
    const pauses = skipPauses(world)
    world.instead = (request) =>
      path(request) === '/v1/auth/demo-session' ? busy(429, { 'retry-after': '42' }) : undefined
    const { check } = await runIn(world)
    expect(pauses).toEqual([])
    // Five QA sessions and three other roles, one attempt each.
    expect(world.requests.filter((request) => request.endsWith('/demo-session'))).toHaveLength(8)
    expect(check('queue').observed).toBe(
      'Signing in failed. The system is busy with other visitors. Try again in a minute.',
    )
  })

  it('AC14.9 ends at once when the visitor leaves while it waits', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const world = createWorld()
    const test = createLiveTest(world)
    world.instead = (request) => {
      if (!path(request).endsWith('/excursion')) return undefined
      setTimeout(() => test.stop(), 1)
      return busy(503, { 'retry-after': '2' })
    }
    const run = test.run(() => undefined)
    await vi.waitUntil(() => world.requests.at(-1)?.endsWith('/excursion'))
    // Far less than the two seconds it was asked to wait. Without an end to the pause this never settles.
    await vi.advanceTimersByTimeAsync(10)
    await run
    expect(vi.getTimerCount()).toBe(0)
    expect(world.requests.at(-1)).toBe('POST /v1/live-checks/excursion')
  })
})
