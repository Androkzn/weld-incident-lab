import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw/http'
import { describe, expect, it, vi } from 'vitest'
import { FACTS } from '../../src/features/welcome/facts.ts'
import { LiveTest } from '../../src/features/welcome/LiveTest.tsx'
import { NOT_RUN, type CheckReport, type LiveTestReport } from '../../src/live-test/report.ts'
import { SESSION_KEY } from '../../src/session/storage.ts'
import { renderApp, seedSession, server, setUpMockApi } from '../shell/harness.tsx'

const api = setUpMockApi()

const AWS = 'the running system on AWS'
const section = () => within(screen.getByRole('region', { name: 'Live test' }))
const openChecks = async () => {
  const summary = section().getByText('Technical checks')
  const details = summary.closest('details')
  if (!details) throw new Error('No technical checks')
  await userEvent.click(summary)
  expect(details).toBeVisible()
  return within(details)
}
const metric = (name: string) => within(section().getByRole('article', { name }))
const button = () => section().getByRole('button', { name: /^(Run the live test|Running…|Run again)$/ })

function report(states: CheckReport['state'][], rest: Partial<LiveTestReport> = {}): LiveTestReport {
  const checks = NOT_RUN.checks.map((check, index) => {
    const state = states[index] ?? 'waiting'
    const done = state === 'passed' || state === 'failed'
    return {
      ...check,
      state,
      observed: done ? `Seen in check ${index + 1}.` : '',
      figure: done ? { value: `${index + 1} ms`, label: 'on the server' } : null,
    }
  })
  return { ...NOT_RUN, phase: 'running', checks, ...rest }
}

const all = (state: CheckReport['state']) => NOT_RUN.checks.map(() => state)

describe('AC14.5 the live test on the first page', () => {
  it('AC14.5 shows 14 requirements and no measured figure before it has run', async () => {
    render(<LiveTest report={NOT_RUN} system={AWS} onRun={vi.fn()} />)
    const rows = (await openChecks()).getAllByRole('listitem')
    expect(rows).toHaveLength(14)
    for (const row of rows) expect(row).toHaveTextContent(/Waiting .+\.–$/)
    expect(rows[4]).toHaveTextContent('Data sent twice is stored once.')
    for (const name of ['Review latency', 'Parallel requests', 'Data recovery']) {
      expect(metric(name).getByText('–', { selector: 'strong' })).toBeVisible()
    }
    expect(button()).toHaveAccessibleName('Run the live test')
    expect(section().getByText(/against the running system on AWS/)).toBeVisible()
  })

  it('AC14.5 keeps project figures out of live results and leaves each load unmeasured', () => {
    render(<LiveTest report={NOT_RUN} system={AWS} onRun={vi.fn()} />)
    for (const value of Object.values(FACTS)) expect(section().queryByText(value)).toBeNull()
    const choices = within(section().getByRole('group', { name: 'Choose parallel queue requests' }))
    const loads = choices.getAllByRole('button')
    expect(loads).toHaveLength(3)
    expect(choices.queryByRole('button', { name: 'All groups' })).toBeNull()
    for (const name of ['1 request', '5 requests', '10 requests']) {
      expect(
        choices.getByRole('button', { name: `${name} · no measurement`, pressed: name === '5 requests' }),
      ).toBeVisible()
    }
  })

  it('AC14.5 gives every state a word and an icon and shows results for each measured metric', async () => {
    const states = ['passed', 'passed', 'failed', 'passed', 'running'] as const
    render(
      <LiveTest
        report={report([...states], {
          reviewMs: [110, 130, 90, 600, 100],
          concurrency: 5,
          crowdMs: [200, 340, 300, 130, 90],
          comparisonMs: { 5: 340 },
        })}
        system={AWS}
        onRun={vi.fn()}
      />,
    )
    const rows = (await openChecks()).getAllByRole('listitem')
    const words = rows.map((row) => /Waiting|Running|Passed|Failed/.exec(row.textContent)?.[0])
    expect(words.slice(0, 6)).toEqual(['Passed', 'Passed', 'Failed', 'Passed', 'Running', 'Waiting'])
    expect(new Set([1, 2, 4, 5].map((index) => rows[index]?.querySelector('svg')?.innerHTML)).size).toBe(4)
    expect(rows[2]).toHaveTextContent('Failed Seen in check 3.3 ms on the server')
    expect(metric('Review latency').getByText('110 ms', { selector: 'strong' })).toBeVisible()
    expect(metric('Parallel requests').getByText('340 ms', { selector: 'strong' })).toBeVisible()
    expect(metric('Parallel requests').getByText('5 of 5 valid')).toBeVisible()
    expect(metric('Data recovery').getByText('–', { selector: 'strong' })).toBeVisible()
  })

  it('AC14.5 announces the start and the outcome, not every row', () => {
    const view = (now: LiveTestReport) => <LiveTest report={now} system={AWS} onRun={vi.fn()} />
    const { rerender } = render(view(report(['running'])))
    const status = section().getByRole('status')
    const announced = status.textContent
    expect(announced).toBe('Running 14 checks…')
    rerender(view(report(['passed', 'failed', 'running'])))
    expect(status).toHaveTextContent(announced)

    rerender(view(report(all('passed'), { phase: 'finished', totalMs: 6210 })))
    expect(status).toHaveTextContent('14 of 14 checks passed')
    expect(status).toHaveTextContent('Completed in 6.2 s')
    expect(button()).toHaveAccessibleName('Run again')
  })

  it('AC14.8 counts honestly when something failed', () => {
    const outcome = (states: CheckReport['state'][]) => report(states, { phase: 'finished', totalMs: 6210 })
    const view = (now: LiveTestReport) => <LiveTest report={now} system={AWS} onRun={vi.fn()} />
    const { rerender } = render(view(outcome(all('passed').with(6, 'failed'))))
    expect(section().getByRole('status')).toHaveTextContent(
      /^13 of 14 checks passed\s*1 failed\. See technical checks\.$/,
    )
    rerender(view(outcome(all('failed'))))
    expect(section().getByRole('status')).toHaveTextContent(
      /^0 of 14 checks passed\s*14 failed\. See technical checks\.$/,
    )
  })

  it('AC14.6 says what was not counted', async () => {
    const view = (wakeUpMs: number | null) => (
      <LiveTest report={report([], { wakeUpMs })} system={AWS} onRun={vi.fn()} />
    )
    const { rerender } = render(view(null))
    const details = await openChecks()
    expect(details.queryByText(/Warm-up took/)).toBeNull()
    rerender(view(240))
    expect(details.getByText('Warm-up took 240 ms and is excluded from the latency results.')).toBeVisible()
    rerender(view(1430))
    expect(details.getByText('Warm-up took 1.4 s and is excluded from the latency results.')).toBeVisible()
  })
})

describe('AC14.9 a run from the first page', () => {
  const outcome = () => section().findByText('14 of 14 checks passed', {}, { timeout: 5000 })

  it('AC14.9 runs, keeps the focus on the button and runs again without a new sign-in', async () => {
    const user = userEvent.setup()
    renderApp('/')
    const signIns = () => api.requests.filter((request) => request.url.endsWith('/demo-session')).length
    button().focus()
    await user.keyboard('{Enter}')
    // Whoever presses twice gets one test.
    await user.keyboard('{Enter}')
    await waitFor(() => expect(button()).toHaveAttribute('aria-disabled', 'true'))
    expect(await outcome()).toBeVisible()
    expect(button()).toHaveFocus()
    expect(api.requests.filter((request) => request.url.endsWith('/healthz'))).toHaveLength(5)
    expect((await openChecks()).getByText(/Server median 4 ms/)).toBeVisible()
    expect(metric('Data recovery').getByText('41 / 41')).toBeVisible()
    expect(metric('Data recovery').getByText(/0 duplicates · 6 ms/)).toBeVisible()
    expect(signIns()).toBe(8)

    const queueRequests = () =>
      api.requests.filter(({ url }) => new URL(url).searchParams.get('review') === 'unreviewed').length
    expect(queueRequests()).toBe(12 + 5)
    const parallel = metric('Parallel requests')
    expect(parallel.getByText('5 of 5 valid')).toBeVisible()
    const five = parallel.getByRole('button', { name: /^5 requests · \d/ })
    await user.click(parallel.getByRole('button', { name: /^1 request / }))
    expect(five).toHaveAttribute('aria-pressed', 'false')
    await user.click(button())
    await waitFor(() => expect(section().queryByText('14 of 14 checks passed')).toBeNull())
    expect(await outcome()).toBeVisible()
    expect(queueRequests()).toBe(12 + 5 + 12 + 1)
    expect(parallel.getByRole('button', { name: '10 requests · no measurement' })).toBeVisible()
    expect(five).toHaveAccessibleName(/^5 requests · \d/)
    expect(parallel.getByText('1 of 1 valid')).toBeVisible()
    expect(signIns()).toBe(8)
    // Two whole runs: on a busy machine they take longer than the usual five seconds.
  }, 20_000)

  it('AC14.9 leaves the session of the visitor alone', async () => {
    seedSession('manager', 'harbour')
    const mine = sessionStorage.getItem(SESSION_KEY)
    const user = userEvent.setup()
    renderApp('/')
    await user.click(button())
    expect(await outcome()).toBeVisible()
    expect(sessionStorage.getItem(SESSION_KEY)).toBe(mine)
    expect(screen.getByRole('banner')).toHaveTextContent(/production manager/i)

    const token = (JSON.parse(mine ?? '{}') as { accessToken: string }).accessToken
    const tested = api.requests.filter((request) => request.url.includes('/v1/live-checks/'))
    expect(tested).toHaveLength(7)
    for (const { headers } of tested) expect(headers.get('authorization')).not.toBe(`Bearer ${token}`)
  })

  it('AC14.8 names the reason in the row and goes on', async () => {
    server.use(http.post('*/v1/live-checks/late_data', () => HttpResponse.json({}, { status: 500 })))
    const user = userEvent.setup()
    renderApp('/')
    await user.click(button())
    expect(await section().findByText('13 of 14 checks passed', {}, { timeout: 5000 })).toBeVisible()
    const rows = (await openChecks()).getAllByRole('listitem')
    expect(rows[6]).toHaveTextContent('Failed The system could not answer (status 500).')
    expect(rows[13]).toHaveTextContent('Passed')
  })
})
