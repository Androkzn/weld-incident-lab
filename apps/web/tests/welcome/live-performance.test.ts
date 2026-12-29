import { ROUTES, type Session } from '@weld/contracts'
import { expect, it, vi } from 'vitest'
import { CHECKS, type Context } from '../../src/live-test/checks.ts'
import type { Answer, Send } from '../../src/live-test/client.ts'
import { NOT_RUN, type LiveTestReport } from '../../src/live-test/report.ts'
import { createLiveTest } from '../../src/live-test/run.ts'
import { createDataset, mockUid } from '../../src/mocks/dataset.ts'

const uid = mockUid(1, 0)
const weld = createDataset().get('northline')?.welds.get(uid)
if (!weld) throw new Error('Expected a sample weld')
const { detail, signals } = weld
const session: Session = {
  accessToken: 'test.session.token',
  expiresAt: '2099-01-01T00:00:00.000Z',
  user: { name: 'QA', role: 'qa', tenant: { slug: 'northline', name: 'Northline', timeZone: 'UTC' } },
}
const page = { items: [detail], nextCursor: null }
const answer = (body: unknown): Answer => ({ status: 200, body, ms: 40, serverMs: 6, sentAgain: false })

function withClient(send: Send): Context {
  return {
    send,
    concurrency: 10,
    sessionOf: async () => session,
    weldUid: async () => uid,
    now: () => 0,
    onReviewAnswer: vi.fn(),
    onQueueAnswer: vi.fn(),
    onCrowdAnswer: vi.fn(),
    onGroupComplete: vi.fn(),
    onRecovery: vi.fn(),
  }
}

it('AC1.5 loads the default queue twelve times in sequence and ten times concurrently', async () => {
  const concurrent: number[] = []
  let active = 0
  const send = vi.fn<Send>(async () => {
    concurrent.push(++active)
    await Promise.resolve()
    active--
    return { ...answer(page), sentAgain: concurrent.length === 1 }
  })
  const context = withClient(send)
  const queue = await CHECKS.queue(context)
  expect(queue.passed).toBe(true)
  expect(queue.observed).toContain('Browser median 40 ms. Server median 6 ms.')
  expect(queue.observed).toContain('retries for 1 request')
  expect((await CHECKS.crowd(context)).passed).toBe(true)
  expect(concurrent).toEqual([...Array.from({ length: 12 }, () => 1), 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  for (const [path] of send.mock.calls) {
    expect(path).toBe('/v1/welds?status=out_of_window%2Cnot_verifiable&review=unreviewed')
  }
})

it('AC1.5 rejects a queue containing a current decision', async () => {
  const review = { decision: 'accept', reviewer: 'QA', createdAt: detail.startedAt, outdated: false }
  const context = withClient(async () => answer({ ...page, items: [{ ...detail, review }] }))
  await expect(CHECKS.queue(context)).rejects.toThrow('outside the requested filters')
  expect(context.onQueueAnswer).not.toHaveBeenCalled()
})

it('AC14.1 rejects a passing result for another check', async () => {
  const context = withClient(async () =>
    answer({ name: 'lost_data', passed: true, observed: 'Done.', durationMs: 12 }),
  )
  await expect(CHECKS.excursion(context)).rejects.toThrow('different check')
})

it('AC14.6 counts only valid responses when one concurrent request fails', async () => {
  const send = vi
    .fn<Send>()
    .mockResolvedValue(answer(page))
    .mockResolvedValueOnce({ ...answer(null), status: 502 })
  const context = withClient(send)
  await expect(CHECKS.crowd(context)).rejects.toThrow(
    '9 of 10 valid responses. The system could not answer (status 502).',
  )
  expect(context.onCrowdAnswer).toHaveBeenCalledTimes(9)
})

it('AC14.6 reports the median time until both responses are validated but fails on a single slow pair', async () => {
  const samples = [100, 501, 350, 127, 180]
  let elapsed = 0
  const pending = [...samples]
  const send = vi.fn<Send>(async (path) =>
    answer(
      path.endsWith('/signals')
        ? {
            ...signals,
            get series() {
              // Validation reads this field after the transport has returned both answers.
              elapsed += pending.shift() ?? 0
              return signals.series
            },
          }
        : detail,
    ),
  )
  const context = withClient(send)
  const result = await CHECKS.weld({ ...context, now: () => elapsed })
  expect(send).toHaveBeenCalledTimes(10)
  expect(vi.mocked(context.onReviewAnswer).mock.calls.flat()).toEqual(samples)
  expect(result.figure).toEqual({ value: '180 ms', label: 'median of 5' })
  expect(result.observed).toContain('Slowest 501 ms')
  expect(result.passed).toBe(false)
})

it.each([
  [{ ...detail, uid: mockUid(1, 1) }, signals, 'different weld'],
  [detail, { ...signals, weldUid: mockUid(1, 1) }, 'different weld'],
  [detail, { ...signals, evaluationNo: signals.evaluationNo + 1 }, 'different evaluation'],
  [detail, { ...signals, series: [] }, 'no readings'],
  [detail, null, 'agreed form'],
] as const)('AC14.6 excludes an invalid pair from the chart %#', async (record, readings, reason) => {
  const context = withClient(async (path) => answer(path.endsWith('/signals') ? readings : record))
  await expect(CHECKS.weld(context)).rejects.toThrow(reason)
  expect(context.onReviewAnswer).not.toHaveBeenCalled()
})

it.each([1, 5, 10] as const)(
  'AC14.6 runs with %i simultaneous requests, five weld reads and separate recovery timing',
  async (concurrency) => {
    const recovery = { expected: 41, recovered: 41, duplicates: 0, durationMs: 11 }
    const reports: LiveTestReport[] = []
    const fetch = vi.fn(async (path: string) => {
      if (path === ROUTES.demoSession) return Response.json(session)
      if (path.startsWith(ROUTES.welds + '?')) return Response.json(page)
      if (path === ROUTES.weld.replace(':uid', uid)) return Response.json(detail)
      if (path === ROUTES.signals.replace(':uid', uid)) return Response.json(signals)
      if (path === ROUTES.liveCheck.replace(':name', 'late_data')) {
        return Response.json({
          name: 'late_data',
          observed: 'Recovered.',
          passed: true,
          durationMs: 45,
          recovery,
        })
      }
      // A failed health probe and unrelated checks must not prevent collecting the metrics.
      return new Response(null, { status: 500 })
    })
    const runner = createLiveTest({ base: '', fetch, now: () => 0 })
    await runner.run((report) => reports.push(report), concurrency)
    expect(reports.every((report) => report.concurrency === concurrency)).toBe(true)
    expect(reports.at(-1)?.crowdMs).toHaveLength(concurrency)
    expect(fetch.mock.calls.filter(([path]) => path.startsWith(ROUTES.welds + '?status='))).toHaveLength(
      12 + concurrency,
    )
    const final = reports.at(-1)
    expect(fetch.mock.calls.filter(([path]) => path === ROUTES.health)).toHaveLength(concurrency)
    expect(final?.wakeUpMs).toBeNull()
    expect(new Set(reports.map(({ reviewMs }) => reviewMs.length))).toEqual(new Set([0, 1, 2, 3, 4, 5]))
    expect(final?.recovery).toEqual({ ...recovery, passed: true })
    expect(final?.checks.find(({ id }) => id === 'late_data')?.figure?.value).toBe('11 ms')
    expect(final?.checks.filter(({ state }) => state === 'passed' || state === 'failed')).toHaveLength(14)
    expect(final?.phase).toBe('finished')
    expect(NOT_RUN.reviewMs).toEqual([])
    expect(NOT_RUN.recovery).toBeNull()
  },
)

it('AC14.6 compares complete bursts across runs, including slow ones, and clears a failed repeat', async () => {
  let elapsed = 0
  let queueRequests = 0
  let failAt = 0
  const runner = createLiveTest({
    base: '',
    now: () => elapsed,
    fetch: async (path) => {
      if (path === ROUTES.demoSession) return Response.json(session)
      if (path.startsWith(ROUTES.welds + '?status=')) {
        queueRequests++
        elapsed += 300
        if (queueRequests !== failAt) return Response.json(page)
      }
      return new Response(null, { status: 500 })
    },
  })
  const reports: LiveTestReport[] = []
  const record = (report: LiveTestReport) => reports.push(report)
  await runner.run(record, 1)
  const first = reports.at(-1)
  expect(first?.comparisonMs).toEqual({ 1: 300 })
  await runner.run(record, 5)
  const second = reports.at(-1)
  expect(second?.checks.find(({ id }) => id === 'crowd')?.state).toBe('failed')
  expect(second?.comparisonMs).toEqual({ 1: 300, 5: 1500 })
  // Fail the second request in the next burst after the twelve sequential reads.
  failAt = queueRequests + 14
  const start = reports.length
  await runner.run(record, 5)
  expect(reports[start]?.comparisonMs).toEqual({ 1: 300 })
  expect(reports.at(-1)?.crowdMs).toHaveLength(4)
  expect(reports.at(-1)?.comparisonMs).toEqual({ 1: 300 })
  expect(second?.comparisonMs).toEqual({ 1: 300, 5: 1500 })
  expect(first?.comparisonMs).toEqual({ 1: 300 })
})

it('AC14.6 sends all three groups together with separate sessions and never mixes their results with solo runs', async () => {
  let signedIn = 0
  let signingIn = 0
  let peakSignIns = 0
  let reading = 0
  let peakReads = 0
  const tokens: (string | null)[] = []
  const runner = createLiveTest({
    base: '',
    now: () => 0,
    fetch: async (path, init) => {
      if (path === ROUTES.demoSession) {
        const accessToken = `demo.${++signedIn}.signature`
        peakSignIns = Math.max(peakSignIns, ++signingIn)
        await Promise.resolve()
        signingIn--
        return Response.json({ ...session, accessToken })
      }
      if (path.startsWith(ROUTES.welds + '?status=')) {
        tokens.push(new Headers(init.headers).get('authorization'))
        peakReads = Math.max(peakReads, ++reading)
        await Promise.resolve()
        reading--
        return Response.json(page)
      }
      return new Response(null, { status: 500 })
    },
  })
  const reports: LiveTestReport[] = []
  const record = (report: LiveTestReport) => reports.push(report)
  await runner.run(record, 5)
  expect(new Set(tokens.slice(12)).size).toBe(5)
  const start = reports.length
  await runner.run(record, 'all')
  expect(reports[start]?.comparisonMs).toEqual({})
  expect(peakSignIns).toBeLessThanOrEqual(4)
  expect(signedIn).toBe(19)
  expect(peakReads).toBe(16)
  expect(new Set(tokens.slice(-16)).size).toBe(16)
  expect(tokens).not.toContain(null)
  expect(reports.at(-1)?.groupCounts).toEqual({ 1: 1, 5: 5, 10: 10 })
  expect(reports.at(-1)?.comparisonMs).toEqual({ 1: 0, 5: 0, 10: 0 })
  expect(reports.at(-1)?.crowdMs).toHaveLength(16)
  const restart = reports.length
  await runner.run(record)
  expect(reports[restart]?.comparisonMs).toEqual({})
  expect(reports.at(-1)?.comparisonMs).toEqual({ 5: 0 })
  expect(signedIn).toBe(19)
})

it('AC14.9 skips a missing session without substituting a shared one or dropping the other groups', async () => {
  let signedIn = 0
  let attempted = 0
  const runner = createLiveTest({
    base: '',
    now: () => 0,
    fetch: async (path) => {
      if (path === ROUTES.demoSession) {
        signedIn++
        // The fifth sign-in belongs to the first engineer in the five-person group.
        if (signedIn === 5) return new Response(null, { status: 500 })
        return Response.json({ ...session, accessToken: `demo.${signedIn}.signature` })
      }
      if (path.startsWith(ROUTES.welds + '?status=')) {
        attempted++
        return Response.json(page)
      }
      return new Response(null, { status: 500 })
    },
  })
  const reports: LiveTestReport[] = []
  await runner.run((report) => reports.push(report), 'all')
  const last = reports.at(-1)
  expect(signedIn).toBe(19)
  expect(attempted).toBe(12 + 15)
  expect(last?.groupCounts).toEqual({ 1: 1, 5: 4, 10: 10 })
  expect(last?.comparisonMs).toEqual({ 1: 0, 10: 0 })
  const crowd = last?.checks.find(({ id }) => id === 'crowd')
  expect(crowd?.state).toBe('failed')
  expect(crowd?.observed).toContain('Signing in failed')
})

it('AC14.9 cancels the remaining sign-in batches when the visitor leaves', async () => {
  let signedIn = 0
  const runner = createLiveTest({
    base: '',
    now: () => 0,
    fetch: async (path) => {
      if (path === ROUTES.demoSession && ++signedIn === 5) runner.stop()
      return Response.json(session)
    },
  })
  const reports: LiveTestReport[] = []
  await runner.run((report) => reports.push(report), 'all')
  expect(signedIn).toBe(5)
  expect(reports.at(-1)?.phase).toBe('running')
  expect(reports.at(-1)?.crowdMs).toHaveLength(0)
})
