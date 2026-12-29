import { ROUTES, Session, WeldListPage, type DemoSessionRequest } from '@weld/contracts'
import { CHECKS, PEOPLE, type Context, type Person } from './checks.ts'
import { createClient, read, UnexpectedAnswer, type Environment, type Send } from './client.ts'
import {
  ALL_USERS,
  CHECK_IDS,
  CONCURRENCY,
  CROWD,
  groupsFor,
  type Load,
  NOT_RUN,
  type CheckId,
  type CheckReport,
  type LiveTestReport,
} from './report.ts'

/** The weld that the first page explains, so a visitor can open what was tested. */
const WELD_NO = 'W-990001'

/** A kept session has to last longer than one run. */
const MIN_REMAINING_MS = 60_000

/** The same promise for everyone who asks. A failure stays one too, so that nobody tries again. */
function once<T>(load: () => Promise<T>): () => Promise<T> {
  let value: Promise<T> | undefined
  return () => (value ??= load())
}

/**
 * An AWS Lambda instance answers one request at a time, and idle ones are put to sleep. So as many are woken
 * up as the chosen load needs at once: the checks ask how fast the system answers, not how fast it starts.
 * Returns the slowest time, or null when nothing was answered at once. That does not fail the run.
 */
async function wakeUp(send: Send, concurrency: number): Promise<number | null> {
  const requests = Array.from({ length: concurrency }, () => send(ROUTES.health))
  // Whatever goes wrong here, the first check will meet it as well and say so.
  const times = (await Promise.allSettled(requests)).flatMap((result) =>
    result.status === 'fulfilled' && result.value.status === 200 && !result.value.sentAgain
      ? [result.value.ms]
      : [],
  )
  return times.length ? Math.max(...times) : null
}

async function signIn(send: Send, person: Person): Promise<Session> {
  const body: DemoSessionRequest = PEOPLE[person]
  try {
    return read(await send(ROUTES.demoSession, { method: 'POST', body }), Session)
  } catch (error) {
    throw new UnexpectedAnswer(`Signing in failed. ${whyFailed(error)}`, { cause: error })
  }
}

async function findWeld(send: Send, token: string): Promise<string> {
  const { items } = read(await send(`${ROUTES.welds}?find=${WELD_NO}`, { token }), WeldListPage)
  const weld = items.find((item) => item.weldNo === WELD_NO)
  if (!weld) throw new UnexpectedAnswer(`Weld ${WELD_NO} is not in the system.`)
  return weld.uid
}

const whyFailed = (error: unknown): string =>
  error instanceof UnexpectedAnswer ? error.message : 'Your browser could not run this check.'

export type LiveTest = {
  /** Runs all checks and reports after every step. While it is running, a second call only joins it. */
  run: (onReport: (report: LiveTestReport) => void, concurrency?: Load) => Promise<void>
  /** Ends a run without a further report, for a visitor who leaves the page. */
  stop: () => void
}

export function createLiveTest(environment: Environment): LiveTest {
  const { now } = environment
  /** Signing in is limited to a few times a minute, so sessions are kept for the next run. */
  const kept = new Map<string, Session>()
  let lastLoad: Load | undefined
  let comparisonMs: LiveTestReport['comparisonMs'] = {}
  let current: { ended: AbortController; done: Promise<void> } | undefined

  async function sessionFor(send: Send, person: Person, key: string): Promise<Session> {
    const known = kept.get(key)
    if (known && Date.parse(known.expiresAt) - Date.now() > MIN_REMAINING_MS) return known
    const session = await signIn(send, person)
    kept.set(key, session)
    return session
  }

  async function runChecks(
    onReport: (report: LiveTestReport) => void,
    ended: AbortSignal,
    concurrency: Load,
  ): Promise<void> {
    if (concurrency !== 'all' && !CONCURRENCY.includes(concurrency))
      throw new RangeError('Unsupported queue request count.')
    const startedAt = now()
    // Combined bursts share one interval. Never compare them with isolated runs.
    comparisonMs = concurrency === 'all' || lastLoad === 'all' ? {} : { ...comparisonMs }
    lastLoad = concurrency
    const groups = groupsFor(concurrency)
    const groupCounts: LiveTestReport['groupCounts'] = {}
    for (const group of groups) {
      delete comparisonMs[group]
      groupCounts[group] = 0
    }
    let report: LiveTestReport = { ...NOT_RUN, phase: 'running', concurrency, comparisonMs, groupCounts }
    const update = (change: Partial<LiveTestReport>) => {
      if (ended.aborted) return
      report = { ...report, ...change }
      onReport(report)
    }
    const updateCheck = (id: CheckId, change: Partial<CheckReport>) =>
      update({
        comparisonMs,
        checks: report.checks.map((check) => (check.id === id ? { ...check, ...change } : check)),
      })

    update({})
    const request = createClient(environment, ended)
    const send: Send = async (path, options) => {
      ended.throwIfAborted()
      const answer = await request(path, options)
      ended.throwIfAborted()
      // The deliberate forged token matches no cached session. Keep valid sessions after slow runs.
      if (answer.status === 401 && options?.token) {
        for (const [key, session] of kept) {
          if (session.accessToken === options.token) kept.delete(key)
        }
      }
      return answer
    }
    const engineers = concurrency === 'all' ? ALL_USERS : concurrency
    update({ wakeUpMs: await wakeUp(send, engineers) })
    if (ended.aborted) return

    const sessions = new Map<string, () => Promise<Session>>()
    const sessionOf = (person: Person, index = 0) => {
      const key = `${person}:${index}`
      const session = sessions.get(key) ?? once(() => sessionFor(send, person, key))
      sessions.set(key, session)
      return session()
    }
    const weldUid = once(async () => findWeld(send, (await sessionOf('engineer')).accessToken))
    const context: Context = {
      send,
      concurrency,
      now,
      sessionOf,
      weldUid,
      onQueueAnswer: (ms) => update({ queueMs: [...report.queueMs, ms] }),
      onCrowdAnswer: (ms, group) =>
        update({
          crowdMs: [...report.crowdMs, ms],
          groupCounts: { ...report.groupCounts, [group]: (report.groupCounts[group] ?? 0) + 1 },
        }),
      onGroupComplete: (group, slowestMs) => {
        if (ended.aborted) return
        comparisonMs = { ...comparisonMs, [group]: slowestMs }
        update({ comparisonMs })
      },
      onReviewAnswer: (ms) => update({ reviewMs: [...report.reviewMs, ms] }),
      onRecovery: (recovery) => update({ recovery }),
    }
    // Before the first check, so that nothing else is under way while answers are timed.
    await Promise.allSettled([weldUid(), sessionOf('manager'), sessionOf('auditor'), sessionOf('neighbour')])

    // Engineer zero also handles the sequential reads. At most 16 engineers and 3 other roles.
    const batchSize = 4
    for (let first = 1; first < engineers; first += batchSize) {
      if (ended.aborted) return
      const length = Math.min(batchSize, engineers - first)
      await Promise.allSettled(Array.from({ length }, (_, index) => sessionOf('engineer', first + index)))
    }

    for (const id of CHECK_IDS) {
      if (ended.aborted) return
      updateCheck(id, { state: 'running' })
      try {
        const { passed, ...result } = await CHECKS[id](context)
        if (ended.aborted) return
        updateCheck(id, { ...result, state: passed ? 'passed' : 'failed' })
      } catch (error) {
        updateCheck(id, { state: 'failed', observed: whyFailed(error) })
      }
    }
    update({ phase: 'finished', totalMs: now() - startedAt })
  }

  return {
    run(onReport, concurrency = CROWD.requests) {
      if (current && !current.ended.signal.aborted) return current.done
      const ended = new AbortController()
      const done = runChecks(onReport, ended.signal, concurrency).finally(() => {
        if (current?.ended === ended) current = undefined
      })
      current = { ended, done }
      return done
    },
    stop() {
      current?.ended.abort()
    },
  }
}
