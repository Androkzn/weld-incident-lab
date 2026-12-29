/** The named situations of a bad shop-floor network and what the product should make of each. */
import type { CheckStatus } from '@weld/contracts'
import type { RecordStatus } from '@weld/contracts/ingest'
import { createCellClient } from './client.ts'
import type { CellClient, ClientOptions, Delivery } from './client.ts'
import { createLink } from './link.ts'
import type { Fetch, FaultPlan, Link } from './link.ts'
import { pickSeqs, seededRandom } from './random.ts'
import { signInQualityEngineer } from './qa.ts'
import { CHUNK_SAMPLES, dipTrace, driftingTrace, toCellRecord } from './record.ts'
import type { CellRecord, Trace } from './record.ts'
import type { Timeline } from './timeline.ts'

/** Named values, compared one by one, so a difference says what differs. */
export type Outcome = Record<string, string>

type Observed = {
  atClose: RecordStatus
  final: RecordStatus
  /** Receipts the cell got, in the order it got them. */
  deliveries: Delivery[]
  link: Link
}

type Scenario = {
  sentence: string
  trace: () => Trace
  plan: (seed: number, chunks: number) => FaultPlan
  expected: Outcome
  /** Extra facts to report besides the status of the record. */
  facts?: (observed: Observed) => Outcome
  /** A quality engineer accepts the record while the late data is still in the cell's buffer. */
  reviewedBeforeFlush?: boolean
}

/** Chunks 10-13 carry 10.0 s to 14.0 s, which holds the whole dip (11.1 s to 13.3 s). */
const OUTAGE = { from: 10, chunks: 4 }
const DIP_CHUNKS = [11, 12, 13]

function outcome(atClose: CheckStatus, final: CheckStatus, revised: boolean): Outcome {
  return {
    'status at close': atClose,
    'final status': final,
    'revised after late data': revised ? 'yes' : 'no',
    'evaluated again': revised ? 'yes' : 'no',
  }
}

const UNCHANGED = outcome('out_of_window', 'out_of_window', false)
const REVISED = outcome('not_verifiable', 'out_of_window', true)

const yesNo = (value: boolean) => (value ? 'yes' : 'no')

export const SCENARIOS = {
  clean: {
    sentence: 'The link works, and the current dip is found when the record closes.',
    trace: dipTrace,
    plan: () => ({}),
    expected: UNCHANGED,
  },
  duplicate: {
    sentence: 'Every chunk arrives twice, and the second copy changes nothing.',
    trace: dipTrace,
    plan: (_seed, chunks) => ({ duplicate: Array.from({ length: chunks }, (_, seq) => seq) }),
    expected: { ...UNCHANGED, 'second copies stored nothing new': 'yes' },
    facts: ({ link }) => ({
      'second copies stored nothing new': yesNo(
        link.copies.length > 0 && link.copies.every((receipt) => receipt.stored + receipt.conflicting === 0),
      ),
    }),
  },
  reordered: {
    sentence: 'Several chunks are overtaken by later ones, and the result is the same.',
    trace: dipTrace,
    // The last chunk has nothing to overtake it, so it is never chosen.
    plan: (seed, chunks) => ({ reorder: pickSeqs(seed, 5, chunks - 1) }),
    expected: UNCHANGED,
  },
  outage: {
    sentence: 'The link drops during the dip, so the record closes with a hole until the buffer is sent.',
    trace: dipTrace,
    plan: () => ({ outage: OUTAGE }),
    expected: REVISED,
  },
  conflict: {
    sentence: 'The chunks over the dip are resent with different values, so nothing can be said about it.',
    trace: dipTrace,
    plan: () => ({ conflict: DIP_CHUNKS }),
    expected: {
      ...outcome('not_verifiable', 'not_verifiable', false),
      'resends kept as conflicting': 'yes',
    },
    facts: ({ link }) => ({
      'resends kept as conflicting': yesNo(
        link.copies.length > 0 && link.copies.every((receipt) => receipt.conflicting > 0),
      ),
    }),
  },
  'lost-reply': {
    sentence: 'The server does its work but its replies are lost, so the cell sends the same calls again.',
    trace: dipTrace,
    plan: (seed, chunks) => ({
      loseReply: { open: true, close: true, chunks: pickSeqs(seed, 3, chunks) },
    }),
    expected: { ...UNCHANGED, 'retries stored nothing twice': 'yes' },
    facts: ({ deliveries }) => {
      const retried = deliveries.filter((delivery) => delivery.attempts > 1)
      return {
        'retries stored nothing twice': yesNo(
          retried.length > 0 && retried.every(({ receipt }) => receipt.stored + receipt.conflicting === 0),
        ),
      }
    },
  },
  'clock-drift': {
    sentence: 'The sample clock runs 0.1 % fast, which is not a conflict.',
    trace: driftingTrace,
    plan: () => ({}),
    expected: outcome('in_window', 'in_window', false),
  },
  reopened: {
    sentence: 'A record is accepted while part of it is still in the cell, and returns when that arrives.',
    trace: dipTrace,
    plan: () => ({ outage: OUTAGE }),
    expected: {
      ...REVISED,
      'decision marked outdated': 'yes',
      'back in the review queue': 'yes',
    },
    reviewedBeforeFlush: true,
  },
} satisfies Record<string, Scenario>

export type ScenarioName = keyof typeof SCENARIOS

export const SCENARIO_NAMES = Object.keys(SCENARIOS) as ScenarioName[]

export function isScenarioName(name: string): name is ScenarioName {
  return Object.hasOwn(SCENARIOS, name)
}

export type RunOptions = {
  baseUrl: string
  fetch: Fetch
  timeline: Timeline
  tenant: string
  cell: string
  weldNo: string
  seed: number
  /** Multiple of real time at which chunks are sent. 0: as fast as possible. */
  speed: number
  now: Date
  sleep?: (ms: number) => Promise<void>
  client?: Partial<ClientOptions>
}

export type RunResult = {
  uid: string
  expected: Outcome
  actual: Outcome
  passed: boolean
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Sends the chunks at the pace of the arc. A chunk the link holds does not stop the ones after it. */
async function stream(
  client: CellClient,
  link: Link,
  uid: string,
  record: CellRecord,
  { speed, sleep = wait }: RunOptions,
): Promise<Promise<Delivery | null>[]> {
  const chunkMs = CHUNK_SAMPLES * record.open.sampleIntervalMs
  const sent: Promise<Delivery | null>[] = []
  for (const chunk of record.chunks) {
    if (speed > 0) await sleep(chunkMs / speed)
    const held = link.nextHold()
    const delivery = client.sendChunk(uid, chunk)
    sent.push(delivery)
    await Promise.race([delivery, held])
  }
  return sent
}

export async function runScenario(name: ScenarioName, options: RunOptions): Promise<RunResult> {
  const scenario: Scenario = SCENARIOS[name]
  const { timeline, tenant, cell, weldNo, seed, now } = options
  const record = toCellRecord(scenario.trace(), { tenant, cell, weldNo, now })
  const link = createLink(scenario.plan(seed, record.chunks.length), options.fetch, timeline)
  const client = createCellClient({
    baseUrl: options.baseUrl,
    fetch: link.fetch,
    timeline,
    random: seededRandom(seed),
    maxAttempts: 3,
    baseDelayMs: 100,
    maxDelayMs: 1000,
    ...(options.sleep ? { sleep: options.sleep } : {}),
    ...options.client,
  })

  await client.signIn(tenant, cell)
  const { uid } = await client.open(record.open)
  timeline.note('cell', `welds and sends ${record.chunks.length} chunks of ${CHUNK_SAMPLES} samples`)
  const sent = await stream(client, link, uid, record, options)
  const atClose = await client.close(uid, record.close)
  const deliveries = (await Promise.all(sent)).filter((delivery) => delivery !== null)

  const facts: Outcome = {}
  let reviewer: Awaited<ReturnType<typeof signInQualityEngineer>> | null = null
  if (scenario.reviewedBeforeFlush) {
    reviewer = await signInQualityEngineer(options.baseUrl, options.fetch, tenant)
    const seen = await reviewer.weld(uid)
    await reviewer.accept(uid, seen.evaluation.evaluationNo)
    timeline.note('qa', `accepts the record as evaluated (evaluation ${seen.evaluation.evaluationNo})`)
  }

  let final = atClose
  if (client.buffered() > 0) {
    link.restore()
    timeline.note('link', 'is back')
    timeline.note('cell', `sends the ${client.buffered()} buffered chunks`)
    deliveries.push(...(await client.flush()))
    // Closing again is a safe repeat, and its answer is the current state of the record.
    timeline.note('cell', 'repeats close to read the result')
    final = await client.close(uid, record.close)
  }

  if (reviewer) {
    const detail = await reviewer.weld(uid)
    facts['decision marked outdated'] = yesNo(detail.review?.outdated === true)
    facts['back in the review queue'] = yesNo(await reviewer.awaits(weldNo))
    timeline.note('qa', `opens the record again: decision outdated ${facts['decision marked outdated']}`)
  }
  timeline.end()

  const actual: Outcome = {
    'status at close': atClose.status,
    'final status': final.status,
    'revised after late data': yesNo(final.revisedAfterLateData),
    'evaluated again': yesNo(final.evaluationNo > 1),
    ...scenario.facts?.({ atClose, final, deliveries, link }),
    ...facts,
  }
  const passed = Object.entries(scenario.expected).every(([key, value]) => actual[key] === value)
  return { uid, expected: scenario.expected, actual, passed }
}
