import { getResponse } from 'msw'
import type { Environment } from '../../src/live-test/client.ts'
import type { CheckId, LiveTestReport } from '../../src/live-test/report.ts'
import { createLiveTest } from '../../src/live-test/run.ts'
import { createDataset } from '../../src/mocks/dataset.ts'
import { createHandlers } from '../../src/mocks/handlers.ts'

export const BASE = 'http://api.test'

type Answer = (request: Request, count: number) => Response | Promise<Response> | undefined

export type World = Environment & {
  /** Every request so far, as "GET /v1/welds". */
  requests: string[]
  received: Request[]
  /** Answers instead of the API, unless it returns undefined. `count` numbers the requests from 1. */
  instead: Answer
  /** How long the answer to a request takes. */
  takes: (request: Request, count: number) => number
}

const describe = (request: Request): string => `${request.method} ${new URL(request.url).pathname}`

/** The mock API without a network, and a clock that moves only when an answer arrives. */
export function createWorld(): World {
  const handlers = createHandlers(createDataset())
  let clock = 0
  const world: World = {
    base: BASE,
    requests: [],
    received: [],
    instead: () => undefined,
    takes: () => 10,
    now: () => clock,
    fetch: async (url, init) => {
      if (init.signal?.aborted) throw new Error('aborted')
      const request = new Request(url, { ...init, signal: null })
      world.received.push(request.clone())
      const count = world.requests.push(describe(request))
      const response = (await world.instead(request, count)) ?? (await getResponse(handlers, request))
      if (!response) throw new Error(`The mock API does not know ${describe(request)}`)
      clock += world.takes(request, count)
      return response
    },
  }
  return world
}

/** Runs the whole test once. */
export async function runIn(
  world: World,
  test = createLiveTest(world),
  load?: LiveTestReport['concurrency'],
) {
  const reports: LiveTestReport[] = []
  await test.run((report) => reports.push(report), load)
  const last = reports.at(-1)
  if (!last) throw new Error('The test did not report')
  const check = (id: CheckId) => {
    const found = last.checks.find((candidate) => candidate.id === id)
    if (!found) throw new Error(`No check ${id}`)
    return found
  }
  return { reports, last, check }
}

export const failedIn = (report: LiveTestReport): CheckId[] =>
  report.checks.filter((check) => check.state === 'failed').map((check) => check.id)
