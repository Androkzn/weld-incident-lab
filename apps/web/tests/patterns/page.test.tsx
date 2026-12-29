import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw/http'
import { describe, expect, it, vi } from 'vitest'
import { filtersFromSearchParams } from '../../src/queue/filtersCodec.ts'
import { renderApp, seedSession, server, setUpMockApi } from '../shell/harness.tsx'

setUpMockApi()

const comparison = () => screen.getByRole('region', { name: 'What the flagged welds have in common' })

describe('patterns on the overview', () => {
  async function openOverview() {
    const user = userEvent.setup()
    seedSession('manager')
    renderApp('/overview')
    await screen.findByText(/of the last 30 days share one thing/)
    return { chooseSevenDays: () => user.click(screen.getByRole('radio', { name: '7 days' })) }
  }

  it('AC16.4 the comparison before stays, under its own name, until the new one is there', async () => {
    const { chooseSevenDays } = await openOverview()
    let answer = () => {}
    const held = new Promise<void>((resolve) => (answer = resolve))
    const asked = vi.fn()
    // Returns nothing, so that the handler of the mock API answers after the wait.
    server.use(
      http.get('*/v1/patterns', async () => {
        asked()
        await held
      }),
    )
    await chooseSevenDays()
    await waitFor(() => expect(asked).toHaveBeenCalled())
    expect(screen.getByRole('radio', { name: '7 days' })).toBeChecked()
    expect(screen.getByText(/of the last 30 days share one thing/)).toBeVisible()
    expect(comparison()).toHaveAttribute('aria-busy', 'true')

    answer()
    expect(await screen.findByText(/flagged welds of the last 7 days/)).toBeVisible()
    expect(comparison()).toHaveAttribute('aria-busy', 'false')
  })

  it('AC16.4 the comparison of another period does not stand in for one that failed', async () => {
    const { chooseSevenDays } = await openOverview()
    server.use(http.get('*/v1/patterns', () => HttpResponse.json({}, { status: 500 })))
    await chooseSevenDays()
    expect(await screen.findByText(/The comparison is not available right now/)).toBeVisible()
    expect(screen.queryByText(/of the last \d+ days/)).not.toBeInTheDocument()
  })
})

describe('a wire batch from the comparison to the queue', () => {
  const batch = () => screen.findByRole('article', { name: 'Wire batch WB-7741' })

  it('AC16.3 the queue lists as many welds as the pattern counts', async () => {
    const user = userEvent.setup()
    seedSession('manager')
    const { router } = renderApp('/overview')
    await user.click(within(await batch()).getByRole('link', { name: 'Open these 15 welds' }))
    await waitFor(() => expect(router.url).toMatch(/^\/queue\?/))
    expect(filtersFromSearchParams(new URLSearchParams(router.url.split('?')[1]))).toMatchObject({
      wire: 'WB-7741',
      status: ['out_of_window'],
      finding: ['current'],
    })
    await waitFor(() => expect(document.querySelectorAll('a[href^="/welds/"]')).toHaveLength(15))
  })

  it('AC17.1 the quality engineer closes it, and it moves to the fixed causes', async () => {
    const user = userEvent.setup()
    seedSession('qa')
    renderApp('/overview')
    const card = within(await batch())
    await user.click(card.getByRole('button', { name: 'Cause fixed' }))
    await user.type(card.getByRole('textbox', { name: 'What was fixed?' }), 'Batch taken off all cells.')
    await user.click(card.getByRole('button', { name: 'Close this group' }))
    expect(await screen.findByRole('region', { name: 'Fixed causes' })).toHaveTextContent(
      'Wire batch WB-7741 (out of window): Batch taken off all cells.',
    )
    expect(screen.queryByRole('article', { name: 'Wire batch WB-7741' })).not.toBeInTheDocument()
  })
})
