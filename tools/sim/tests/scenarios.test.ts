import { describe, expect, it } from 'vitest'
import { main } from '../src/cli.ts'
import { SCENARIO_NAMES, runScenario } from '../src/scenarios.ts'
import type { RunOptions, ScenarioName } from '../src/scenarios.ts'
import { createTimeline } from '../src/timeline.ts'
import { createFakeServer } from './server.ts'

async function run(name: ScenarioName, changes: Partial<RunOptions> = {}) {
  const server = createFakeServer()
  const lines: string[] = []
  const result = await runScenario(name, {
    baseUrl: 'http://api.test',
    fetch: server.fetch,
    timeline: createTimeline((line) => lines.push(line)),
    tenant: 'northline',
    cell: 'R-01',
    weldNo: 'W-SIM-TEST',
    seed: 1,
    speed: 0,
    now: new Date('2026-01-01T00:00:00Z'),
    sleep: async () => {},
    ...changes,
  })
  const [weld] = server.welds.values()
  return { result, server, lines, weld }
}

describe('every scenario reaches its expected outcome', () => {
  it('AC16.9 sends a wire batch, but not the one planted in the generated data', async () => {
    const { weld } = await run('clean')
    expect(weld?.open.wireBatch).toMatch(/^WB-\d{4}$/)
    expect(weld?.open.wireBatch).not.toBe('WB-7741')
  })

  it.each(SCENARIO_NAMES)('%s', async (name) => {
    const { result } = await run(name)
    expect(result.actual).toEqual(result.expected)
    expect(result.passed).toBe(true)
  })

  it.each(['R-01', 'C-01', 'S-01'])('holds on cell %s', async (cell) => {
    for (const name of SCENARIO_NAMES) {
      const { result } = await run(name, { cell })
      expect(result.actual, `${name} on ${cell}`).toEqual(result.expected)
    }
  })

  it.each([2, 3, 99])('holds with seed %i', async (seed) => {
    for (const name of ['reordered', 'lost-reply'] as const) {
      expect((await run(name, { seed })).result.passed, name).toBe(true)
    }
  })
})

describe('what reaches the server', () => {
  it('AC7.1 the same chunk twice changes nothing', async () => {
    const clean = await run('clean')
    const duplicate = await run('duplicate')
    expect(duplicate.weld?.samples).toEqual(clean.weld?.samples)
    expect(duplicate.weld?.evaluations).toHaveLength(1)
  })

  it('AC7.1 chunks may arrive out of order', async () => {
    const { server, weld } = await run('reordered')
    const order = server.log.flatMap((line) => / (\d+)$/.exec(line)?.[1] ?? []).map(Number)
    expect(order).not.toEqual([...order].sort((a, b) => a - b))
    expect(weld?.samples).toHaveLength(480)
  })

  it('AC7.1 a different reading for the same instant is kept beside the first', async () => {
    const { weld } = await run('conflict')
    expect(weld?.samples).toHaveLength(480 + 60)
  })

  it('AC7.2 late chunks cause a new evaluation and mark the weld revised', async () => {
    const { weld } = await run('outage')
    expect(weld?.evaluations[0]?.status).toBe('not_verifiable')
    expect(weld?.evaluations.at(-1)?.status).toBe('out_of_window')
    expect(weld?.revised).toBe(true)
    expect(weld?.samples).toHaveLength(480)
  })

  it('AC2.12 a fast sample clock puts two samples in one tick without a conflict', async () => {
    const { weld } = await run('clock-drift')
    const ticks = weld?.samples.map((sample) => Math.round(sample.tMs / 50)) ?? []
    expect(new Set(ticks).size).toBeLessThan(ticks.length)
    expect(weld?.evaluations[0]?.checks.every((check) => check.conflictCount === 0)).toBe(true)
  })

  it('AC4.5 a newer evaluation reopens an accepted record', async () => {
    const { result, weld } = await run('reopened')
    expect(weld?.reviews).toHaveLength(1)
    expect(result.actual['back in the review queue']).toBe('yes')
  })

  it('paces chunks by the speed', async () => {
    const waits: number[] = []
    await run('clean', { speed: 10, sleep: async (ms) => void waits.push(ms) })
    expect(waits).toEqual(Array.from({ length: 24 }, () => 100))
  })
})

describe('command line', () => {
  const now = () => new Date('2026-01-01T00:00:00Z')
  const cli = async (argv: string[], fetchImpl: typeof fetch = fetch) => {
    const lines: string[] = []
    const output = { print: (line: string) => lines.push(line), colour: false }
    const code = await main(argv, output, { fetch: fetchImpl, now })
    return { code, text: lines.join('\n') }
  }
  const against = () => {
    const server = createFakeServer()
    return (url: string | URL | Request, init?: RequestInit) =>
      server.fetch(url instanceof Request ? url.url : url.toString(), init)
  }

  it('lists the scenarios', async () => {
    const { code, text } = await cli(['--list'])
    expect(code).toBe(0)
    for (const name of SCENARIO_NAMES) expect(text).toContain(name)
  })

  it('runs all scenarios, prints the weld pages and exits zero without colour codes', async () => {
    const { code, text } = await cli(['--scenario', 'all', '--speed', '0'], against())
    expect(text).toContain(`${SCENARIO_NAMES.length} of ${SCENARIO_NAMES.length} scenarios as expected`)
    expect(text).toContain('/welds/00000000-')
    expect(text).toContain('synthetic')
    expect(text).not.toContain('\u001b')
    expect(code).toBe(0)
  }, 20_000)

  it('exits with 2 on an unknown scenario or an unreachable server', async () => {
    expect((await cli(['--scenario', 'nope'])).code).toBe(2)
    const down = () => Promise.reject(new TypeError('connection refused'))
    expect((await cli(['--scenario', 'clean'], down)).code).toBe(2)
  })
})
