import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { LiveTest } from '../../src/features/welcome/LiveTest.tsx'
import { NOT_RUN, type CheckId, type CheckReport, type LiveTestReport } from '../../src/live-test/report.ts'

function live(report: LiveTestReport, onRun = vi.fn()) {
  return <LiveTest report={report} system="the local API" onRun={onRun} />
}

function running(states: Partial<Record<CheckId, CheckReport['state']>>): LiveTestReport {
  return {
    ...NOT_RUN,
    phase: 'running',
    checks: NOT_RUN.checks.map((check) => ({ ...check, state: states[check.id] ?? 'waiting' })),
  }
}

it('AC12.1 shows only three metrics and keeps all fourteen checks accessible from the keyboard', async () => {
  const user = userEvent.setup()
  render(live(NOT_RUN))
  expect(screen.getAllByRole('article')).toHaveLength(3)
  expect(screen.getByRole('article', { name: 'Parallel requests' })).toBeVisible()
  const summary = screen.getByText('Technical checks')
  const details = summary.closest('details')
  if (!details) throw new Error('Missing technical checks disclosure')
  expect(details).not.toHaveAttribute('open')
  // jsdom focuses native disclosures by keyboard but does not implement Enter on summary.
  document.body.focus()
  await user.tab({ shift: true })
  expect(summary).toHaveFocus()
  await user.click(summary)
  expect(details).toHaveAttribute('open')
  expect(within(details).getAllByRole('listitem')).toHaveLength(14)
  expect(within(details).getByText(/Each selected queue request/)).toBeVisible()
  expect(within(details).getByText(/One shop cannot open/)).toBeVisible()
})

it('shows the median of actual record and signal reads without masking a slow read', () => {
  const { rerender } = render(live({ ...running({ weld: 'running' }), reviewMs: [240, 120] }))
  const latency = within(screen.getByRole('article', { name: 'Review latency' }))
  expect(latency.getByText('180 ms')).toBeVisible()
  expect(latency.getByText(/2 of 5 reads/)).toBeVisible()
  expect(latency.getByText('Running')).toBeVisible()
  rerender(live({ ...running({ weld: 'failed' }), reviewMs: [240, 120, 90, 800, 160] }))
  const reads = within(latency.getByRole('list', { name: 'Time for each read' }))
  expect(reads.getAllByRole('listitem').map((row) => row.textContent)).toEqual([
    '240 ms',
    '120 ms',
    '90 ms',
    '800 ms',
    '160 ms',
  ])
  expect(latency.getByText('160 ms', { selector: 'strong' })).toBeVisible()
  expect(latency.getByText('Failed')).toBeVisible()
})

it('AC7.2 follows the two trials and never claims a successful sync on a failed response', () => {
  const { rerender } = render(live(running({ lost_data: 'running' })))
  const card = within(screen.getByRole('article', { name: 'Data recovery' }))
  const stages = card.getByRole('list', { name: 'Simulated recovery stages' })
  expect(stages).toHaveTextContent('Outage Running')
  rerender(live(running({ lost_data: 'passed', late_data: 'running' })))
  expect(stages).toHaveTextContent('Buffered Running')
  expect(stages).toHaveTextContent('Synced Waiting')
  const failed = running({ lost_data: 'passed', late_data: 'failed' })
  rerender(live(failed))
  expect(stages).toHaveTextContent('Synced Failed')
  expect(card.queryByText(/duplicates/)).toBeNull()
  rerender(
    live({
      ...failed,
      recovery: { expected: 20, recovered: 19, duplicates: 1, durationMs: 71, passed: false },
    }),
  )
  expect(card.getByText('19 / 20')).toBeVisible()
  expect(card.getByText(/1 duplicate · 71 ms/)).toBeVisible()
  expect(stages).toHaveTextContent('Synced Failed')
})

it('clears old readings, green checks and details on rerun and ignores repeated clicks', async () => {
  const user = userEvent.setup()
  const onRun = vi.fn()
  const done: LiveTestReport = {
    ...NOT_RUN,
    phase: 'finished',
    totalMs: 2413,
    wakeUpMs: 50,
    checks: NOT_RUN.checks.map((check) => ({ ...check, state: 'passed', observed: 'Verified last run.' })),
    reviewMs: [90, 150, 135, 200, 230],
    recovery: { expected: 20, recovered: 20, duplicates: 0, durationMs: 41, passed: true },
  }
  const { rerender } = render(live(done, onRun))
  await user.click(screen.getByText('Technical checks'))
  expect(screen.getAllByText('Verified last run.')).toHaveLength(14)
  expect(screen.getByText('20 / 20')).toBeVisible()
  expect(screen.getByText(/0 duplicates · 41 ms/)).toBeVisible()
  expect(screen.getByText('14 of 14 checks passed')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Run again' }))
  rerender(live(running({}), onRun))
  expect(screen.queryByText('20 / 20')).toBeNull()
  expect(screen.queryByText(/duplicates ·/)).toBeNull()
  expect(screen.queryByText('150 ms')).toBeNull()
  expect(screen.queryByText('Verified last run.')).toBeNull()
  expect(screen.queryByText(/Warm-up took/)).toBeNull()
  expect(screen.queryAllByText('Passed')).toHaveLength(0)
  await user.click(screen.getByRole('button', { name: 'Running…' }))
  expect(onRun).toHaveBeenCalledTimes(1)
})

it('AC14.6 selects a real queue burst, keeps complete comparisons and locks the load during a run', async () => {
  const user = userEvent.setup()
  const onRun = vi.fn()
  const { rerender } = render(live(NOT_RUN, onRun))
  const load = within(screen.getByRole('article', { name: 'Parallel requests' }))
  const five = load.getByRole('button', { name: /^5 requests/ })
  expect(load.getByText('5 users · AWS account limit of 10 concurrent Lambda calls')).toBeVisible()
  expect(five).toHaveAttribute('aria-pressed', 'true')
  await user.click(screen.getByRole('button', { name: 'Run the live test' }))
  expect(onRun).toHaveBeenCalledWith(5)
  rerender(
    live(
      { ...running({ crowd: 'running' }), concurrency: 5, comparisonMs: { 1: 95 }, crowdMs: [147] },
      onRun,
    ),
  )
  expect(five).toBeDisabled()
  expect(load.getByText('95 ms')).toBeVisible()
  expect(load.getByText('1 of 5 valid')).toBeVisible()
  expect(load.queryByText('147 ms')).toBeNull()
  rerender(
    live(
      {
        ...running({ crowd: 'failed' }),
        phase: 'finished',
        concurrency: 5,
        comparisonMs: { 1: 95 },
        crowdMs: [147],
      },
      onRun,
    ),
  )
  expect(load.getByText('Failed')).toBeVisible()
  expect(five).toBeEnabled()
  await user.click(load.getByRole('button', { name: /^1 request / }))
  expect(load.getByText('95 ms', { selector: 'strong' })).toBeVisible()
  expect(load.queryByText('Failed')).toBeNull()
})

it('never presents simulated API responses as live measurements in mock mode', () => {
  vi.stubEnv('VITE_MOCK', '1')
  try {
    render(live(NOT_RUN))
    expect(screen.getByText(/unavailable in mock mode/)).toBeVisible()
    expect(screen.queryByRole('button')).toBeNull()
  } finally {
    vi.unstubAllEnvs()
  }
})

it('AC14.6 keeps a five-user result when the ten-user run is incomplete', async () => {
  const user = userEvent.setup()
  const onRun = vi.fn()
  const { rerender } = render(live(NOT_RUN, onRun))
  const card = within(screen.getByRole('article', { name: 'Parallel requests' }))
  await user.click(card.getByRole('button', { name: /^10 requests/ }))
  await user.click(screen.getByRole('button', { name: 'Run the live test' }))
  expect(onRun).toHaveBeenCalledWith(10)
  rerender(
    live(
      {
        ...running({ crowd: 'failed' }),
        phase: 'finished',
        concurrency: 10,
        comparisonMs: { 5: 230 },
        groupCounts: { 10: 9 },
        crowdMs: Array.from({ length: 9 }, () => 104),
      },
      onRun,
    ),
  )
  expect(card.getByText('9 of 10 valid')).toBeVisible()
  expect(card.getByText('9/10')).toBeVisible()
  expect(card.getByText('230 ms')).toBeVisible()
  expect(card.getByText('Failed')).toBeVisible()
  await user.click(card.getByRole('button', { name: /^5 requests/ }))
  expect(card.getByText('230 ms', { selector: 'strong' })).toBeVisible()
  expect(card.getByText('5 users · AWS account limit of 10 concurrent Lambda calls')).toBeVisible()
})
