import {
  ApiError,
  LiveCheck,
  ROUTES,
  SignedEvidencePackage,
  Signals,
  User,
  WeldDetail,
  WeldListPage,
  type CreateReview,
  type LiveCheckName,
  type Session,
} from '@weld/contracts'
import { DEFAULT_QUEUE_FILTERS, filtersToSearchParams } from '../queue/filtersCodec.ts'
import { formatDuration } from '../ui/format.ts'
import { describeStatus, read, UnexpectedAnswer, type Answer, type Send } from './client.ts'
import { checkRecovery, type Recovery } from './recovery.ts'
import {
  CROWD,
  groupsFor,
  type Load,
  median,
  QUEUE,
  WELD,
  type CheckId,
  type Concurrency,
  type Figure,
} from './report.ts'
import { isSigned, PublicKeys, withOneCharacterChanged } from './signature.ts'

/** The people the test signs in as. The visitor's own session is not touched. */
export const PEOPLE = {
  engineer: { tenant: 'northline', role: 'qa' },
  manager: { tenant: 'northline', role: 'manager' },
  auditor: { tenant: 'northline', role: 'auditor' },
  neighbour: { tenant: 'harbour', role: 'qa' },
} as const
export type Person = keyof typeof PEOPLE

export type Outcome = { passed: boolean; figure: Figure; observed: string }

export type Context = {
  send: Send
  concurrency: Load
  now: () => number
  /** Both throw when there is no session or no such weld, so every check that needs it says why. */
  sessionOf: (person: Person, index?: number) => Promise<Session>
  weldUid: () => Promise<string>
  /** Shows a part of the result while the check is running. */
  onQueueAnswer: (ms: number) => void
  onCrowdAnswer: (ms: number, group: Concurrency) => void
  onGroupComplete: (group: Concurrency, slowestMs: number) => void
  onReviewAnswer: (ms: number) => void
  onRecovery: (result: Recovery) => void
}

const weldPath = (route: string, uid: string): string => route.replace(':uid', encodeURIComponent(uid))

const late = (times: number[], limitMs: number): number => times.filter((ms) => ms > limitMs).length

/** Retry delays are already part of the browser time. */
function sentAgain(answers: Answer[]): string {
  const count = answers.filter((answer) => answer.sentAgain).length
  return count ? ` Includes retries for ${count} ${count === 1 ? 'request' : 'requests'}.` : ''
}

/** Refusals are answers in a form of their own. Anything else that is not one gets its own sentence. */
function isRefused(answer: Answer, status: number): boolean {
  if (answer.status === status) return ApiError.safeParse(answer.body).success
  if (answer.status === 200 || answer.status === 201) return false
  throw new UnexpectedAnswer(describeStatus(answer.status))
}

// AC1.5: time the same first page that opens for a quality engineer.
const queuePath = `${ROUTES.welds}?${filtersToSearchParams(DEFAULT_QUEUE_FILTERS)}`

async function loadQueue(send: Send, token: string): Promise<Answer> {
  const answer = await send(queuePath, { token })
  const { items } = read(answer, WeldListPage)
  if (
    items.some(
      ({ status, review }) => !DEFAULT_QUEUE_FILTERS.status?.includes(status) || review?.outdated === false,
    )
  ) {
    throw new UnexpectedAnswer('The queue included a weld outside the requested filters.')
  }
  return answer
}

async function queue({ send, sessionOf, onQueueAnswer }: Context): Promise<Outcome> {
  const { accessToken: token } = await sessionOf('engineer')
  const answers: Answer[] = []
  while (answers.length < QUEUE.requests) {
    const answer = await loadQueue(send, token)
    answers.push(answer)
    onQueueAnswer(answer.ms)
  }
  const times = answers.map(({ ms }) => ms)
  const serverTimes = answers.flatMap(({ serverMs }) =>
    serverMs !== null && Number.isFinite(serverMs) && serverMs >= 0 ? [serverMs] : [],
  )
  const slow = late(times, QUEUE.limitMs)
  const middle = `Browser median ${formatDuration(median(times))}.`
  const server = serverTimes.length ? ` Server median ${formatDuration(median(serverTimes))}.` : ''
  const missed = slow ? ` ${slow} exceeded ${formatDuration(QUEUE.limitMs)}.` : ''
  return {
    passed: slow === 0,
    figure: { value: formatDuration(Math.max(...times)), label: `slowest of ${times.length}` },
    observed: middle + server + missed + sentAgain(answers),
  }
}

/** All sessions are prepared before timing. A missing session fails only its own request. */
async function runGroup(context: Context, group: Concurrency, first: number) {
  const requests = Array.from({ length: group }, async (_, index) => {
    const { accessToken } = await context.sessionOf('engineer', first + index)
    const answer = await loadQueue(context.send, accessToken)
    context.onCrowdAnswer(answer.ms, group)
    return answer
  })
  const results = await Promise.allSettled(requests)
  const times = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value.ms] : []))
  if (times.length === group) context.onGroupComplete(group, Math.max(...times))
  return results
}

async function crowd(context: Context): Promise<Outcome> {
  // Disjoint session ranges let all three groups share the same wall-clock interval.
  let first = 0
  const groups = groupsFor(context.concurrency).map((group) => {
    const pending = runGroup(context, group, first)
    first += group
    return pending
  })
  const settled = (await Promise.all(groups)).flat()
  const concurrency = settled.length
  const answers = settled.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []))
  const refused = settled.find((result) => result.status === 'rejected')
  if (refused) {
    const reason = refused.reason instanceof UnexpectedAnswer ? ` ${refused.reason.message}` : ''
    throw new UnexpectedAnswer(
      `${answers.length} of ${concurrency} valid responses.${reason}${sentAgain(answers)}`,
    )
  }

  const times = answers.map(({ ms }) => ms)
  const slow = late(times, CROWD.limitMs)
  const missed = slow ? ` ${slow} exceeded ${formatDuration(CROWD.limitMs)}.` : ''
  const valid =
    concurrency === 1
      ? 'The request returned a valid queue.'
      : `All ${times.length} requests returned valid queues.`
  return {
    passed: slow === 0,
    figure: {
      value: formatDuration(Math.max(...times)),
      label: concurrency === 1 ? 'one request' : `slowest of ${times.length}`,
    },
    observed: valid + missed + sentAgain(answers),
  }
}

async function weld({ send, now, sessionOf, weldUid, onReviewAnswer }: Context): Promise<Outcome> {
  const [{ accessToken: token }, uid] = await Promise.all([sessionOf('engineer'), weldUid()])
  const answers: Answer[] = []
  const times: number[] = []
  while (times.length < WELD.runs) {
    const startedAt = now()
    const [record, readings] = await Promise.all([
      send(weldPath(ROUTES.weld, uid), { token }),
      send(weldPath(ROUTES.signals, uid), { token }),
    ])
    const detail = read(record, WeldDetail)
    const signals = read(readings, Signals)
    if (detail.uid !== uid || signals.weldUid !== uid) {
      throw new UnexpectedAnswer('The result or readings belong to a different weld.')
    }
    if (detail.evaluation.evaluationNo !== signals.evaluationNo) {
      throw new UnexpectedAnswer('The readings belong to a different evaluation.')
    }
    if (!signals.series.some(({ max }) => max.some((value) => value !== null))) {
      throw new UnexpectedAnswer('The weld returned no readings.')
    }
    const ms = now() - startedAt
    times.push(ms)
    answers.push(record, readings)
    onReviewAnswer(ms)
  }
  const slowest = Math.max(...times)
  const missed = slowest > WELD.limitMs ? ` Limit ${formatDuration(WELD.limitMs)} exceeded.` : ''
  return {
    passed: slowest <= WELD.limitMs,
    figure: { value: formatDuration(median(times)), label: `median of ${times.length}` },
    observed: `All ${times.length} results matched their readings. Slowest ${formatDuration(slowest)}.${missed}${sentAgain(answers)}`,
  }
}

/** The server does the work here: it knows the inside, and the browser asks it to look. */
const liveCheck =
  (name: LiveCheckName) =>
  async ({ send, sessionOf }: Context): Promise<Outcome> => {
    const { accessToken: token } = await sessionOf('engineer')
    const answer = await send(ROUTES.liveCheck.replace(':name', name), { method: 'POST', token })
    const { name: actual, passed, observed, durationMs } = read(answer, LiveCheck)
    if (actual !== name) throw new UnexpectedAnswer('The system returned a different check.')
    return { passed, observed, figure: { value: formatDuration(durationMs), label: 'on the server' } }
  }

async function lateData({ send, sessionOf, onRecovery }: Context): Promise<Outcome> {
  const { accessToken: token } = await sessionOf('engineer')
  const { recovery, observed } = await checkRecovery(send, token)
  onRecovery(recovery)
  return {
    passed: recovery.passed,
    observed,
    figure: { value: formatDuration(recovery.durationMs), label: 'server recovery' },
  }
}

async function evidence({ send, now, sessionOf, weldUid }: Context): Promise<Outcome> {
  const [{ accessToken: token }, uid] = await Promise.all([sessionOf('auditor'), weldUid()])
  const startedAt = now()
  const [signed, published] = await Promise.all([
    send(weldPath(ROUTES.evidencePackage, uid), { token }),
    send('/.well-known/jwks.json'),
  ])
  const { document, jws } = read(signed, SignedEvidencePackage)
  const keys = read(published, PublicKeys)
  const text = JSON.stringify(document)
  const changed = withOneCharacterChanged(text, Math.floor(text.length / 2))
  const genuineFits = await isSigned(text, jws, keys)
  // Without this second look, a check that accepts everything would pass as well.
  const changedFits = await isSigned(changed, jws, keys)
  return {
    passed: genuineFits && !changedFits,
    figure: { value: formatDuration(now() - startedAt), label: 'in total' },
    observed: !genuineFits
      ? 'The signature does not fit the record.'
      : changedFits
        ? 'A changed record was taken for the signed one.'
        : 'The signature fits. With one character of the record changed, it no longer does.',
  }
}

async function otherShop({ send, sessionOf, weldUid }: Context): Promise<Outcome> {
  const [{ accessToken: token, user }, uid] = await Promise.all([sessionOf('neighbour'), weldUid()])
  const answer = await send(weldPath(ROUTES.weld, uid), { token })
  const refused = isRefused(answer, 404)
  return {
    passed: refused,
    figure: { value: String(answer.status), label: refused ? 'not found' : 'answered' },
    observed: refused
      ? `${user.tenant.name} asked for it by its exact ID. For them it does not exist.`
      : `${user.tenant.name} could open it.`,
  }
}

async function otherRole({ send, sessionOf, weldUid }: Context): Promise<Outcome> {
  const [{ accessToken: token }, uid] = await Promise.all([sessionOf('manager'), weldUid()])
  const { evaluation } = read(await send(weldPath(ROUTES.weld, uid), { token }), WeldDetail)
  // Complete and valid, so that only the role can be the reason for a refusal.
  const decision: CreateReview = {
    decision: 'needs_data',
    note: 'Sent by the live test as a manager. This must be refused.',
    evaluationNo: evaluation.evaluationNo,
    idempotencyKey: `live-test-${crypto.randomUUID()}`,
  }
  const answer = await send(weldPath(ROUTES.reviews, uid), { method: 'POST', token, body: decision })
  const refused = isRefused(answer, 403)
  return {
    passed: refused,
    figure: { value: String(answer.status), label: refused ? 'refused' : 'accepted' },
    observed: refused
      ? 'A production manager can open the weld, but the decision was refused.'
      : 'The decision of a production manager was recorded.',
  }
}

async function changedToken({ send, sessionOf }: Context): Promise<Outcome> {
  const { accessToken } = await sessionOf('engineer')
  // The first character of the signature.
  const changed = withOneCharacterChanged(accessToken, accessToken.lastIndexOf('.') + 1)
  const [genuine, forged] = await Promise.all([
    send(ROUTES.me, { token: accessToken }),
    send(ROUTES.me, { token: changed }),
  ])
  read(genuine, User)
  const refused = isRefused(forged, 401)
  return {
    passed: refused,
    figure: { value: String(forged.status), label: refused ? 'not accepted' : 'accepted' },
    observed: refused
      ? 'The real one was accepted, the changed one was not.'
      : 'The changed one was accepted like the real one.',
  }
}

export const CHECKS: Record<CheckId, (context: Context) => Promise<Outcome>> = {
  queue,
  crowd,
  weld,
  excursion: liveCheck('excursion'),
  repeated_data: liveCheck('repeated_data'),
  lost_data: liveCheck('lost_data'),
  late_data: lateData,
  contradictory_data: liveCheck('contradictory_data'),
  repeated_decision: liveCheck('repeated_decision'),
  outdated_decision: liveCheck('outdated_decision'),
  evidence,
  other_shop: otherShop,
  other_role: otherRole,
  changed_token: changedToken,
}
