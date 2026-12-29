import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeAll, expect, it, vi } from 'vitest'
import { LiveTest } from '../../src/features/welcome/LiveTest.tsx'
import { NOT_RUN } from '../../src/live-test/report.ts'

// jsdom exposes the open attribute but does not implement native dialog controls.
beforeAll(() => {
  const prototype = HTMLDialogElement.prototype
  if (typeof prototype.showModal === 'function') return
  prototype.showModal = function () {
    this.open = true
  }
  prototype.close = function () {
    this.open = false
    this.dispatchEvent(new Event('close'))
  }
  return () => {
    Reflect.deleteProperty(prototype, 'showModal')
    Reflect.deleteProperty(prototype, 'close')
  }
})

const topics = [
  { title: 'Review latency', explanation: /median/i },
  { title: 'Parallel requests', explanation: /1, 5 or 10 users per run/i },
  { title: 'Data recovery', explanation: /duplicate/i },
]

it('offers help only on the three metrics, outside the technical checks', async () => {
  const user = userEvent.setup()
  render(<LiveTest system="the local API" report={NOT_RUN} onRun={vi.fn()} />)
  const summary = screen.getByText('Technical checks')
  await user.click(summary)
  const checks = summary.closest('details')
  if (!checks) throw new Error('Missing technical checks disclosure')
  expect(checks).toHaveAttribute('open')
  expect(within(checks).queryAllByRole('button')).toHaveLength(0)
  expect(screen.getAllByRole('button', { name: /^About / })).toHaveLength(topics.length)
  expect(screen.queryByRole('dialog')).toBeNull()
})

it.each(topics)(
  'opens and closes the $title explanation without running the test',
  async ({ title, explanation }) => {
    const user = userEvent.setup()
    const onRun = vi.fn()
    render(<LiveTest system="the local API" report={NOT_RUN} onRun={onRun} />)
    const card = screen.getByRole('article', { name: title })
    const help = within(card).getByRole('button', { name: 'About ' + title })
    expect(help).toHaveAttribute('aria-haspopup', 'dialog')
    await user.click(help)
    const dialog = screen.getByRole('dialog', { name: title })
    expect(dialog).toHaveAttribute('open')
    expect(dialog).toHaveTextContent(explanation)
    if (title === 'Parallel requests') {
      expect(dialog).toHaveTextContent('10 concurrent Lambda executions')
      expect(dialog).toHaveTextContent('100 requests per second')
      expect(dialog).toHaveTextContent('burst capacity of 200 requests')
    }
    await user.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(onRun).not.toHaveBeenCalled()
  },
)
