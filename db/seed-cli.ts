import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { PROFILE_PLAN, type SeedProfile } from '@weld/synth'
import { seed, type SeedOptions, type SeedReport } from './seed.ts'

const USAGE = `Usage: npm run seed -w @weld/db -- --profile ci|dev|full
  [--database-url URL] [--seed N] [--now ISO] [--from I --to J]
The data is synthetic. DATABASE_URL (schema owner, migrated) is the default target.
Running it again skips loaded welds and brings the names of shops, cells and procedures up to date.`

/** A report carries `skipped` on top of the frozen SeedReport. */
type CliReport = SeedReport & { skipped?: number }

function isProfile(value: string | undefined): value is SeedProfile {
  return value !== undefined && Object.hasOwn(PROFILE_PLAN, value)
}

function integer(name: string, value: string): number {
  const parsed = Number(value)
  if (value.trim() === '' || !Number.isSafeInteger(parsed)) throw new Error(`--${name} must be an integer`)
  return parsed
}

export function parseSeedArgs(args: string[], env: NodeJS.ProcessEnv): SeedOptions {
  const { values } = parseArgs({
    args,
    options: {
      profile: { type: 'string' },
      'database-url': { type: 'string' },
      seed: { type: 'string' },
      now: { type: 'string' },
      from: { type: 'string' },
      to: { type: 'string' },
    },
  })
  const { profile } = values
  if (!isProfile(profile)) throw new Error('--profile must be ci, dev or full')
  const connectionString = values['database-url'] ?? env.DATABASE_URL
  if (!connectionString) throw new Error('DATABASE_URL is not set and --database-url was not given')

  const options: SeedOptions = { connectionString, profile }
  if (values.seed !== undefined) options.seed = integer('seed', values.seed)
  if (values.now !== undefined) {
    const now = new Date(values.now)
    if (Number.isNaN(now.getTime())) throw new Error('--now must be an ISO date and time')
    options.now = now
  }
  if (values.from !== undefined || values.to !== undefined) {
    const total = PROFILE_PLAN[profile].welds
    const from = values.from === undefined ? 0 : integer('from', values.from)
    const to = values.to === undefined ? total : integer('to', values.to)
    if (from < 0 || to > total || from >= to) {
      throw new Error(`--from and --to must satisfy 0 <= from < to <= ${total}`)
    }
    options.range = { from, to }
  }
  return options
}

async function main(): Promise<void> {
  let options: SeedOptions
  try {
    options = parseSeedArgs(process.argv.slice(2), process.env)
  } catch (error) {
    console.error(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`)
    process.exit(2)
  }
  const { range, profile } = options
  const total = range ? range.to - range.from : PROFILE_PLAN[profile].welds
  console.log(`Loading synthetic ${profile} data: ${total} welds`)
  const started = Date.now()
  const report: CliReport = await seed({
    ...options,
    onProgress: ({ welds, samples }) => {
      const seconds = Math.round((Date.now() - started) / 1000)
      console.log(`  ${welds}/${total} welds, ${samples} samples, ${seconds} s`)
    },
  })
  if (report.skipped) console.log(`${report.skipped} welds were already loaded and were left unchanged`)
  console.log(JSON.stringify(report, null, 2))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main()
