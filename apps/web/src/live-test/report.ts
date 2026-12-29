import type { Recovery } from './recovery.ts'

/** What the live test asks for. The page writes its requirements from these, so words and test agree. */
export const QUEUE = { requests: 12, limitMs: 500 }
export const CONCURRENCY = [1, 5, 10] as const
export const ALL_USERS = CONCURRENCY.reduce<number>((sum, count) => sum + count, 0)
export type Concurrency = (typeof CONCURRENCY)[number]
export type Load = Concurrency | 'all'
export const groupsFor = (load: Load): readonly Concurrency[] => (load === 'all' ? CONCURRENCY : [load])
export const CROWD = { requests: 5, limitMs: 1000 } as const
export const WELD = { runs: 5, limitMs: 500 }

/** Display only. Keep in sync with Lambda get-account-settings in us-west-2 and ApiStage in infra/template.yaml. */
export const AWS_LIMITS = { concurrency: 10, requestsPerSecond: 100, burst: 200 } as const

/** In the order in which they run. Speed comes first, while the system has nothing else to do. */
export const CHECK_IDS = [
  'queue',
  'crowd',
  'weld',
  'excursion',
  'repeated_data',
  'lost_data',
  'late_data',
  'contradictory_data',
  'repeated_decision',
  'outdated_decision',
  'evidence',
  'other_shop',
  'other_role',
  'changed_token',
] as const
export type CheckId = (typeof CHECK_IDS)[number]

/** A measured value and what it is: "112 ms", "slowest of 12". */
export type Figure = { value: string; label: string }

export type CheckReport = {
  id: CheckId
  state: 'waiting' | 'running' | 'passed' | 'failed'
  /** The value shown. Null until there is one. */
  figure: Figure | null
  /** What was seen, in plain sentences. Empty until there is something to say. */
  observed: string
}

export type LiveTestReport = {
  phase: 'not_run' | 'running' | 'finished'
  /** The selected group, or all groups launched at the same time. */
  concurrency: Load
  /** Valid queue responses received in each selected group during this run. */
  groupCounts: Partial<Record<Concurrency, number>>
  /** Last complete queue burst at each level, measured by its slowest valid response. */
  comparisonMs: Partial<Record<Concurrency, number>>
  checks: CheckReport[]
  /** Answer times so far, as they arrived. */
  queueMs: number[]
  crowdMs: number[]
  /** Elapsed time until both responses were validated, before rendering the weld. */
  reviewMs: number[]
  recovery: Recovery | null
  /** Slowest of the requests that wake the system up. No check counts it. Null if none was answered at once. */
  wakeUpMs: number | null
  /** From the click to the last result. Null until then. */
  totalMs: number | null
}

export const NOT_RUN: LiveTestReport = {
  phase: 'not_run',
  concurrency: CROWD.requests,
  groupCounts: {},
  comparisonMs: {},
  checks: CHECK_IDS.map((id) => ({ id, state: 'waiting', figure: null, observed: '' })),
  queueMs: [],
  crowdMs: [],
  reviewMs: [],
  recovery: null,
  wakeUpMs: null,
  totalMs: null,
}

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length / 2
  const lower = sorted[Math.ceil(middle) - 1] ?? Number.NaN
  const upper = sorted[Math.floor(middle)] ?? Number.NaN
  return (lower + upper) / 2
}
