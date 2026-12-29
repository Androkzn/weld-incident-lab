import { fork, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { DemoDataset, FilterOptions, ROUTES, Session, WeldListPage } from '@weld/contracts'
import { buildApp } from '../apps/api/src/app.ts'
import { loadConfig } from '../apps/api/src/config.ts'

/**
 * Many readers at once, over HTTP (docs/scaling.md). Every client asks for its next page as soon as it has
 * the last one. The API runs in a process of its own, with its usual settings except the rate limits:
 * all clients share one address.
 *
 * Usage: npm run measure:load -w @weld/db -- [--database NAME] [--clients 1,10,50] [--seconds 8]
 */

const WARM_UP_SECONDS = 1.5
const MONTH_MS = 30 * 86_400_000

type Load = { active: number; idle: number }
type Page = { name: string; paths: (turn: number) => string[] }

/** The API, in the child process. Answers any message with how long its event loop has been busy. */
async function serve(): Promise<void> {
  const config = loadConfig(process.env)
  config.rateLimit = { global: 1e9, signIn: 1e9, demoSignIn: 1e9, ingest: 1e9, liveCheck: 1e9 }
  const app = buildApp(config)
  process.on('message', () => {
    const { active, idle } = performance.eventLoopUtilization()
    process.send?.({ active, idle } satisfies Load)
  })
  process.on('disconnect', () => void app.close())
  process.send?.(await app.listen({ host: '127.0.0.1', port: 0 }))
}

async function answerOf<T>(child: ChildProcess, question?: string): Promise<T> {
  if (question) child.send(question)
  const [answer] = (await once(child, 'message')) as [T]
  return answer
}

async function readJson(url: string, init: RequestInit = {}): Promise<unknown> {
  const response = await fetch(url, init)
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  return response.json()
}

/** Signs in to the tenant with the most welds and picks real records to ask about. */
async function prepare(base: string) {
  const { tenants } = DemoDataset.parse(await readJson(base + ROUTES.demoDataset))
  const busiest = tenants.reduce((most, tenant) => (tenant.welds > most.welds ? tenant : most))
  const signIn = {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tenant: busiest.slug, role: 'qa' }),
  }
  const { accessToken } = Session.parse(await readJson(base + ROUTES.demoSession, signIn))
  const headers = { authorization: `Bearer ${accessToken}` }
  const { range } = FilterOptions.parse(await readJson(base + ROUTES.filters, { headers }))
  const month = new Date(Date.parse(range.to ?? '') - MONTH_MS).toISOString()
  // Recent welds still have their raw samples.
  const recent = await readJson(`${base}${ROUTES.welds}?limit=100&from=${month}`, { headers })
  const uids = WeldListPage.parse(recent).items.map((item) => item.uid)

  const list = `${ROUTES.welds}?status=out_of_window,not_verifiable&review=unreviewed`
  const weld = (route: string, turn: number) => route.replace(':uid', uids[turn % uids.length] ?? '')
  const pages: Page[] = [
    { name: 'Queue list', paths: () => [list] },
    { name: 'Queue page', paths: () => [list, ROUTES.totals, ROUTES.filters] },
    { name: 'Weld page', paths: (turn) => [weld(ROUTES.weld, turn), weld(ROUTES.signals, turn)] },
    { name: 'Overview, 30 days', paths: () => [`${ROUTES.summary}?from=${month}`] },
    { name: 'Overview, all time', paths: () => [ROUTES.summary] },
  ]
  return { headers, pages }
}

async function run(
  base: string,
  headers: Record<string, string>,
  page: Page,
  clients: number,
  seconds: number,
) {
  const times: number[] = []
  let failed = 0
  let turn = 0
  const started = performance.now()
  const end = started + seconds * 1000
  const client = async () => {
    while (performance.now() < end) {
      const asked = performance.now()
      const answers = await Promise.all(
        page.paths(turn++).map(async (path) => {
          const response = await fetch(base + path, { headers })
          await response.arrayBuffer()
          return response.ok
        }),
      )
      times.push(performance.now() - asked)
      if (answers.includes(false)) failed += 1
    }
  }
  await Promise.all(Array.from({ length: clients }, client))
  times.sort((a, b) => a - b)
  const at = (share: number) => (times[Math.ceil(share * times.length) - 1] ?? 0).toFixed(0)
  const perSecond = ((times.length - failed) / (performance.now() - started)) * 1000
  return { perSecond: perSecond.toFixed(perSecond < 100 ? 1 : 0), p50: at(0.5), p95: at(0.95), failed }
}

async function main(): Promise<void> {
  const { values: args } = parseArgs({
    options: {
      database: { type: 'string', default: 'weld_full' },
      clients: { type: 'string', default: '1,10,50' },
      seconds: { type: 'string', default: '8' },
    },
  })
  const at = (variable: string) => {
    const url = new URL(process.env[variable] ?? '')
    url.pathname = `/${args.database}`
    return url.toString()
  }
  const child = fork(fileURLToPath(import.meta.url), ['serve'], {
    env: {
      ...process.env,
      APP_DATABASE_URL: at('APP_DATABASE_URL'),
      INGEST_DATABASE_URL: at('INGEST_DATABASE_URL'),
      LOG_LEVEL: 'silent',
    },
  })
  try {
    const base = await answerOf<string>(child)
    const { headers, pages } = await prepare(base)
    console.log(
      `Database ${args.database}, ${args.seconds} s per step, no pause between pages. Times in ms.\n`,
    )
    console.log('| Page | clients | pages a second | p50 | p95 | failed | API process busy |')
    console.log('|---|---:|---:|---:|---:|---:|---:|')
    for (const page of pages) {
      await run(base, headers, page, 2, WARM_UP_SECONDS)
      for (const clients of args.clients.split(',').map(Number)) {
        const before = await answerOf<Load>(child, 'load')
        const { perSecond, p50, p95, failed } = await run(base, headers, page, clients, Number(args.seconds))
        const after = await answerOf<Load>(child, 'load')
        const active = after.active - before.active
        const busy = Math.round((100 * active) / (active + after.idle - before.idle))
        console.log(`| ${page.name} | ${clients} | ${perSecond} | ${p50} | ${p95} | ${failed} | ${busy} % |`)
      }
    }
  } finally {
    child.disconnect()
  }
}

await (process.argv[2] === 'serve' ? serve() : main())
