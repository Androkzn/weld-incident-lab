import { parseArgs } from 'node:util'
import pg from 'pg'
import type { WeldListQuery } from '@weld/contracts'
import { encodeCursor } from '../apps/api/src/queries/cursor.ts'
import { weldDetail, type ReadContext } from '../apps/api/src/queries/detail.ts'
import { summary, totals } from '../apps/api/src/queries/overview.ts'
import { weldPage } from '../apps/api/src/queries/queue.ts'
import { weldSignals } from '../apps/api/src/queries/signals.ts'

/**
 * Times the reads of the API as the application login, under row-level security (AC1.3, AC8.1).
 * The statements are the ones apps/api sends: the functions are imported, not copied. A run is one
 * read transaction the way the API opens it, so the time includes BEGIN, the tenant setting and COMMIT.
 *
 * Usage: npm run measure -w @weld/db -- [--database-url URL] [--runs 200] [--only TEXT]
 * The URL must belong to the application login. Default: APP_DATABASE_URL with database weld_full.
 */

const DAY_MS = 86_400_000
const WARM_UP_RUNS = 20
/** EXPLAIN ANALYZE repeats the query, so rows read are taken from a sample of the runs. */
const EXPLAINED_RUNS = 20
const LIMIT = 50

type Statement = { text: string; values: unknown[] }

type Scenario = {
  name: string
  /** Returns how many rows the caller got back. `run` varies the parameters. */
  read: (client: pg.PoolClient, run: number) => Promise<number>
}

type Measurement = {
  name: string
  p50: number
  p95: number
  max: number
  returned: number
  rowsRead: number
  /** 8 kB blocks touched, which also shows index entries walked past. */
  buffers: number
  plan: string
}

type PlanNode = {
  'Node Type': string
  'Index Name'?: string
  'Relation Name'?: string
  'Actual Rows': number
  'Actual Loops': number
  'Rows Removed by Filter'?: number
  'Rows Removed by Index Recheck'?: number
  'Shared Hit Blocks'?: number
  'Shared Read Blocks'?: number
  Plans?: PlanNode[]
}

/** Repeatable pseudo-random choice, so two measurements ask the same questions. */
function pick<T>(items: readonly T[], run: number): T {
  const mixed = Math.imul(run + 1, 2_654_435_761) >>> 0
  const item = items[mixed % items.length]
  if (item === undefined) throw new Error('Nothing to choose from: is the database seeded?')
  return item
}

async function inTenant<T>(client: pg.Client, tenantId: number, work: () => Promise<T>): Promise<T> {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
  try {
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [String(tenantId)])
    return await work()
  } finally {
    await client.query('COMMIT')
  }
}

/** A client that remembers what was sent through it. */
function recording(client: pg.Client, into: Statement[]): pg.PoolClient {
  const query = (text: string, values: unknown[] = []) => {
    into.push({ text, values })
    return client.query(text, values)
  }
  return { query } as unknown as pg.PoolClient
}

const flatten = (node: PlanNode): PlanNode[] => [node, ...(node.Plans ?? []).flatMap(flatten)]

async function explain(client: pg.Client, statement: Statement) {
  const result = await client.query<{ 'QUERY PLAN': { Plan: PlanNode }[] }>(
    `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${statement.text}`,
    statement.values,
  )
  const root = result.rows[0]?.['QUERY PLAN'][0]?.Plan
  if (!root) throw new Error('EXPLAIN returned no plan')
  const nodes = flatten(root)
  // Rows taken out of tables and indexes, whether or not they survived the filters.
  const scans = nodes.filter((node) => /Scan/.test(node['Node Type']) && node['Relation Name'])
  const rowsRead = scans.reduce(
    (total, node) =>
      total +
      node['Actual Loops'] *
        (node['Actual Rows'] +
          (node['Rows Removed by Filter'] ?? 0) +
          (node['Rows Removed by Index Recheck'] ?? 0)),
    0,
  )
  const access = nodes
    .filter((node) => /Scan|Sort/.test(node['Node Type']))
    .filter((node) => !['cell', 'wps', 'source_class'].includes(node['Relation Name'] ?? ''))
    .map((node) => `${node['Node Type']}${node['Index Name'] ? ` ${node['Index Name']}` : ''}`)
  // The root node's counters include those of every node below it.
  const buffers = (root['Shared Hit Blocks'] ?? 0) + (root['Shared Read Blocks'] ?? 0)
  return { rowsRead: Math.round(rowsRead), buffers, access }
}

function percentile(sorted: readonly number[], share: number): number {
  return sorted[Math.min(sorted.length - 1, Math.ceil(share * sorted.length) - 1)] ?? 0
}

async function measure(
  client: pg.Client,
  tenantId: number,
  scenario: Scenario,
  runs: number,
): Promise<Measurement> {
  const plain = client as unknown as pg.PoolClient
  for (let run = 0; run < WARM_UP_RUNS; run += 1) {
    await inTenant(client, tenantId, () => scenario.read(plain, run))
  }
  const times: number[] = []
  let returned = 0
  for (let run = 0; run < runs; run += 1) {
    const started = performance.now()
    const rows = await inTenant(client, tenantId, () => scenario.read(plain, run))
    times.push(performance.now() - started)
    returned += rows
  }
  times.sort((a, b) => a - b)

  let rowsRead = 0
  let buffers = 0
  const plans = new Set<string>()
  for (let run = 0; run < EXPLAINED_RUNS; run += 1) {
    await inTenant(client, tenantId, async () => {
      const statements: Statement[] = []
      await scenario.read(recording(client, statements), run)
      let total = 0
      let blocks = 0
      for (const [position, statement] of statements.entries()) {
        const found = await explain(client, statement)
        total += found.rowsRead
        blocks += found.buffers
        // The first statement is the one that chooses the rows; the rest complete them by key.
        if (position === 0) plans.add(found.access.join(' > '))
      }
      rowsRead = Math.max(rowsRead, total)
      buffers = Math.max(buffers, blocks)
    })
  }
  return {
    name: scenario.name,
    p50: percentile(times, 0.5),
    p95: percentile(times, 0.95),
    max: times.at(-1) ?? 0,
    returned: Math.round(returned / runs),
    rowsRead,
    buffers,
    plan: [...plans].join(' | '),
  }
}

type Parameters = {
  tenantId: number
  timeZone: string
  cells: number[]
  procedures: number[]
  wireBatches: string[]
  weldNumbers: string[]
  jobs: string[]
  /** Welds that still have raw samples. */
  uids: string[]
  oldest: number
  newest: number
  /** Cursors about 1,000 rows into the unfiltered queue. */
  deepCursors: string[]
}

async function values<T>(client: pg.Client, sql: string, params: unknown[] = []): Promise<T[]> {
  const result = await client.query<{ value: T }>(sql, params)
  return result.rows.map((row) => row.value)
}

/** The busiest tenant, and real values of its own to ask about. */
async function loadParameters(client: pg.Client): Promise<Parameters> {
  const tenants = await client.query<{ id: number; time_zone: string }>('SELECT id, time_zone FROM tenant')
  let chosen = { id: 0, timeZone: 'UTC', welds: 0 }
  for (const tenant of tenants.rows) {
    const [welds] = await inTenant(client, tenant.id, () =>
      values<number>(client, 'SELECT count(*)::int AS value FROM weld'),
    )
    if ((welds ?? 0) > chosen.welds) chosen = { id: tenant.id, timeZone: tenant.time_zone, welds: welds ?? 0 }
  }
  return inTenant(client, chosen.id, async () => {
    const range = await client.query<{ oldest: Date; newest: Date }>(
      'SELECT min(started_at) AS oldest, max(started_at) AS newest FROM weld',
    )
    const deepCursors: string[] = []
    for (let offset = 900; offset < 1100; offset += 5) {
      const found = await client.query<{ u: number; e: number; at: string; id: string }>(
        `SELECT urgency AS u, severity AS e, id,
                to_char(started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at
           FROM weld WHERE closed_at IS NOT NULL
          ORDER BY urgency DESC, severity DESC, started_at DESC, id DESC
         OFFSET $1 LIMIT 1`,
        [offset],
      )
      const row = found.rows[0]
      if (row) deepCursors.push(encodeCursor([row.u, row.e, row.at, row.id]))
    }
    // Ordered by the uid, which is a hash, so the sample is spread over the whole year.
    const sampled = (column: string, where = 'true') =>
      values<string>(client, `SELECT ${column} AS value FROM weld WHERE ${where} ORDER BY uid LIMIT 200`)
    return {
      tenantId: chosen.id,
      timeZone: chosen.timeZone,
      cells: await values<number>(client, 'SELECT id AS value FROM cell ORDER BY id'),
      procedures: await values<number>(client, 'SELECT id AS value FROM wps ORDER BY id'),
      wireBatches: await sampled('wire_batch', 'wire_batch IS NOT NULL'),
      weldNumbers: await sampled('weld_no'),
      jobs: await sampled('job'),
      uids: await sampled('uid', 'raw_available AND closed_at IS NOT NULL'),
      oldest: range.rows[0]?.oldest.getTime() ?? 0,
      newest: range.rows[0]?.newest.getTime() ?? 0,
      deepCursors,
    }
  })
}

const FLAGGED = ['out_of_window', 'not_verifiable'] as const
const STATUSES = ['out_of_window', 'not_verifiable', 'in_window'] as const
const iso = (instant: number): string => new Date(instant).toISOString()

function pageScenario(name: string, query: (run: number) => Partial<WeldListQuery>): Scenario {
  return {
    name,
    read: async (client, run) => (await weldPage(client, { limit: LIMIT, ...query(run) })).items.length,
  }
}

/** A week that starts `daysAgo` before the newest record. */
function week(p: Parameters, daysAgo: number) {
  return { from: iso(p.newest - daysAgo * DAY_MS), to: iso(p.newest - (daysAgo - 7) * DAY_MS) }
}

function scenarios(p: Parameters): Scenario[] {
  const oldWeek = (run: number) => week(p, 60 + (run % 240))
  const context: ReadContext = {
    viewer: { sub: 'measure', name: 'Measure', role: 'qa', tenant: 'measure' },
    mediaBaseUrl: '/media',
    hideDemoNotes: false,
  }
  const defaultView: Partial<WeldListQuery> = { status: [...FLAGGED], review: 'unreviewed' }
  return [
    pageScenario('Default view: flagged, unreviewed', () => defaultView),
    pageScenario('Unfiltered, first page', () => ({})),
    pageScenario('Unfiltered, about 1,000 rows deep', (run) => ({ cursor: pick(p.deepCursors, run) })),
    ...STATUSES.map((status) => pageScenario(`Status ${status}`, () => ({ status: [status] }))),
    pageScenario('One cell', (run) => ({ cellId: pick(p.cells, run) })),
    pageScenario('One procedure', (run) => ({ wpsId: pick(p.procedures, run) })),
    pageScenario('One wire batch', (run) => ({ wire: pick(p.wireBatches, run) })),
    pageScenario('Last 7 days', () => ({ from: iso(p.newest - 7 * DAY_MS) })),
    pageScenario('A week 2 to 10 months ago', oldWeek),
    pageScenario('Reviewed', () => ({ review: 'reviewed' })),
    pageScenario('Unreviewed', () => ({ review: 'unreviewed' })),
    pageScenario('Scope partial', () => ({ scope: 'partial' })),
    pageScenario('Scope full', () => ({ scope: 'full' })),
    pageScenario('Not linked to a procedure', () => ({ procedureLinked: false })),
    pageScenario('Linked to a procedure', () => ({ procedureLinked: true })),
    pageScenario('Has video', () => ({ hasVideo: true })),
    pageScenario('No video', () => ({ hasVideo: false })),
    pageScenario('Exact weld number', (run) => ({ find: pick(p.weldNumbers, run) })),
    pageScenario('Exact job', (run) => ({ find: pick(p.jobs, run) })),
    pageScenario('Combined: in window + reviewed', () => ({ status: ['in_window'], review: 'reviewed' })),
    pageScenario('Combined: cell + in window + reviewed + old week', (run) => ({
      cellId: pick(p.cells, run),
      status: ['in_window'],
      review: 'reviewed',
      ...oldWeek(run),
    })),
    pageScenario('Combined: default view + cell + procedure', (run) => ({
      ...defaultView,
      cellId: pick(p.cells, run),
      wpsId: pick(p.procedures, run),
    })),
    pageScenario('Combined: in window + a week 2 to 10 months ago', (run) => ({
      status: ['in_window'],
      ...oldWeek(run),
    })),
    pageScenario('Combined: in window + reviewed + no video', () => ({
      status: ['in_window'],
      review: 'reviewed',
      hasVideo: false,
    })),
    pageScenario('Combined: reviewed + the oldest week', () => ({ review: 'reviewed', ...week(p, 365) })),
    pageScenario('Combined: in window + reviewed + not linked', () => ({
      status: ['in_window'],
      review: 'reviewed',
      procedureLinked: false,
    })),
    pageScenario('Combined: has video + in window', () => ({ hasVideo: true, status: ['in_window'] })),
    pageScenario('Combined: job + reviewed + cell', (run) => ({
      find: pick(p.jobs, run),
      review: 'reviewed',
      cellId: pick(p.cells, run),
    })),
    {
      name: 'Totals above the queue, all time',
      read: async (client) => Object.keys((await totals(client, {})).totals).length,
    },
    ...[30, 90].map((days) => ({
      name: `Overview, last ${days} days (cell, procedure, day)`,
      read: async (client: pg.PoolClient, run: number) => {
        // The period ends at the newest record (AC0.2); the minutes vary so no run is identical.
        const from = iso(p.newest - days * DAY_MS + (run % 60) * 60_000)
        return (await summary(client, { from }, p.timeZone)).byDay.length
      },
    })),
    {
      name: 'Overview, all time (cell, procedure, day)',
      read: async (client) => (await summary(client, {}, p.timeZone)).byDay.length,
    },
    {
      name: 'Weld detail',
      read: async (client, run) =>
        (await weldDetail(client, pick(p.uids, run), context)).detail.checks.length,
    },
    {
      name: 'Signals, 800 points',
      read: async (client, run) =>
        (await weldSignals(client, pick(p.uids, run), { points: 800 })).series[0]?.t.length ?? 0,
    },
  ]
}

function defaultUrl(): string {
  const url = new URL(process.env.APP_DATABASE_URL ?? '')
  url.pathname = '/weld_full'
  return url.toString()
}

async function main(): Promise<void> {
  const { values: args } = parseArgs({
    options: {
      'database-url': { type: 'string' },
      runs: { type: 'string', default: '200' },
      only: { type: 'string' },
    },
  })
  const runs = Number(args.runs)
  if (!Number.isSafeInteger(runs) || runs < 1) throw new Error('--runs must be a positive integer')
  const client = new pg.Client({ connectionString: args['database-url'] ?? defaultUrl() })
  await client.connect()
  try {
    const parameters = await loadParameters(client)
    const wanted = scenarios(parameters).filter((scenario) => scenario.name.includes(args.only ?? ''))
    console.log(
      `Tenant ${parameters.tenantId}, ${runs} runs after ${WARM_UP_RUNS} warm-up runs. Times in ms.\n`,
    )
    console.log('| Read | p50 | p95 | max | rows returned | rows read (max) | buffers (max) |')
    console.log('|---|---:|---:|---:|---:|---:|---:|')
    const results: Measurement[] = []
    for (const scenario of wanted) {
      const m = await measure(client, parameters.tenantId, scenario, runs)
      results.push(m)
      const ms = [m.p50, m.p95, m.max].map((value) => value.toFixed(1)).join(' | ')
      console.log(`| ${m.name} | ${ms} | ${m.returned} | ${m.rowsRead} | ${m.buffers} |`)
    }
    console.log('\nAccess paths of the first statement of each read:')
    for (const { name, plan } of results) console.log(`- ${name}: ${plan}`)
  } finally {
    await client.end()
  }
}

await main()
