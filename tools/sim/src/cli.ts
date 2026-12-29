/** `npm run simulate -- --scenario outage`: plays a robot cell against a running API. Synthetic data. */
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { SCENARIOS, SCENARIO_NAMES, isScenarioName, runScenario } from './scenarios.ts'
import type { RunResult, ScenarioName } from './scenarios.ts'
import { createTimeline } from './timeline.ts'

const USAGE = `Usage: npm run simulate -- --scenario <name|all> [options]
       npm run simulate -- --list
  --api <url>       running API (default http://127.0.0.1:3001)
  --tenant <slug>   default northline
  --cell <name>     default R-01
  --speed <n>       times real time; 0 is as fast as possible (default 10)
  --seed <n>        which chunks the link picks on (default 1)
  --weld-no <no>    weld number; default is derived from the time of the run`

export type Output = { print: (line: string) => void; colour: boolean }

export type CliDependencies = { fetch: typeof fetch; now: () => Date }

function parse(argv: string[]) {
  const { values } = parseArgs({
    args: argv,
    options: {
      scenario: { type: 'string' },
      list: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
      api: { type: 'string', default: 'http://127.0.0.1:3001' },
      tenant: { type: 'string', default: 'northline' },
      cell: { type: 'string', default: 'R-01' },
      speed: { type: 'string', default: '10' },
      seed: { type: 'string', default: '1' },
      'weld-no': { type: 'string' },
    },
  })
  const speed = Number(values.speed)
  const seed = Number(values.seed)
  if (!Number.isFinite(speed) || speed < 0) throw new Error('--speed must be 0 or more')
  if (!Number.isInteger(seed)) throw new Error('--seed must be an integer')
  return { ...values, speed, seed }
}

function chosen(scenario: string | undefined): ScenarioName[] {
  if (scenario === 'all') return SCENARIO_NAMES
  if (scenario !== undefined && isScenarioName(scenario)) return [scenario]
  throw new Error(scenario === undefined ? 'name a scenario' : `unknown scenario ${scenario}`)
}

function printResult(result: RunResult, { print, colour }: Output) {
  print(`  weld page  /welds/${result.uid}`)
  for (const [key, expected] of Object.entries(result.expected)) {
    const actual = result.actual[key] ?? 'unknown'
    const mark = actual === expected ? '' : '   <- differs'
    print(`  ${key.padEnd(34)} expected ${expected.padEnd(15)} actual ${actual}${mark}`)
  }
  const verdict = result.passed ? 'AS EXPECTED' : 'NOT AS EXPECTED'
  const code = result.passed ? 32 : 31
  print(`  ${colour ? `\u001b[${code}m${verdict}\u001b[0m` : verdict}`)
}

/** Returns the exit code: 0 as expected, 1 an outcome differs, 2 the run could not be made. */
export async function main(
  argv: string[],
  output: Output,
  dependencies: CliDependencies = { fetch, now: () => new Date() },
): Promise<number> {
  const { print, colour } = output
  let options: ReturnType<typeof parse>
  let names: ScenarioName[]
  try {
    options = parse(argv)
    if (options.help) {
      print(USAGE)
      return 0
    }
    if (options.list) {
      for (const name of SCENARIO_NAMES) print(`${name.padEnd(12)} ${SCENARIOS[name].sentence}`)
      return 0
    }
    names = chosen(options.scenario)
  } catch (error) {
    print(error instanceof Error ? error.message : String(error))
    print(USAGE)
    return 2
  }

  const started = dependencies.now()
  // Unique per run: a repeated weld number would be a repeat of the old record, not a new weld.
  const run = started.getTime().toString(36).toUpperCase()
  const given = options['weld-no']
  print('Cell simulator. All data is synthetic.')
  let failures = 0
  for (const [index, name] of names.entries()) {
    const single = names.length === 1
    const weldNo =
      given === undefined ? `W-SIM-${run}-${index + 1}` : single ? given : `${given}-${index + 1}`
    print('')
    print(`${name}: ${SCENARIOS[name].sentence}`)
    print(`  weld ${weldNo}`)
    const timeline = createTimeline(print, colour)
    try {
      const result = await runScenario(name, {
        baseUrl: options.api.replace(/\/+$/, ''),
        fetch: dependencies.fetch,
        timeline,
        tenant: options.tenant,
        cell: options.cell,
        weldNo,
        seed: options.seed,
        speed: options.speed,
        now: dependencies.now(),
      })
      printResult(result, output)
      if (!result.passed) failures += 1
    } catch (error) {
      timeline.end()
      print(`  could not run: ${error instanceof Error ? error.message : String(error)}`)
      return 2
    }
  }
  if (names.length > 1) print(`\n${names.length - failures} of ${names.length} scenarios as expected`)
  return failures === 0 ? 0 : 1
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2), {
    print: (line) => console.log(line),
    colour: process.stdout.isTTY === true && !process.env.NO_COLOR,
  })
}
