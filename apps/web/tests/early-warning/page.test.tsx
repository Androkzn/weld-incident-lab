import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw/http'
import { describe, expect, it } from 'vitest'
import { renderApp, seedSession, server, setUpMockApi } from '../shell/harness.tsx'
import { makeReport, PLAYBOOK } from './fixtures.ts'

const api = setUpMockApi()

const asked = () => api.requests.filter(({ url }) => url.includes('/v1/early-warnings')).length

function openOverview(answer: () => Response) {
  server.use(
    http.get('*/v1/early-warnings', answer),
    http.get('*/v1/playbook', () => HttpResponse.json(PLAYBOOK)),
  )
  seedSession('manager')
  return renderApp('/overview')
}

describe('early warnings on the overview', () => {
  it('AC18.2 stands below the patterns and does not follow the chosen period', async () => {
    openOverview(() => HttpResponse.json(makeReport()))
    const card = await screen.findByRole('article', { name: /current moves towards its lower limit/ })
    expect(await within(card).findByText(/Check the contact tip of C-01/)).toBeVisible()
    const patterns = screen.getByRole('region', { name: 'What the flagged welds have in common' })
    const warning = screen.getByRole('region', { name: 'Early warning' })
    expect(patterns.nextElementSibling).toBe(warning)

    await userEvent.click(screen.getByRole('radio', { name: '7 days' }))
    await waitFor(() => expect(screen.getByRole('radio', { name: '7 days' })).toBeChecked())
    expect(card).toBeVisible()
    expect(asked()).toBe(1)
  })

  it('AC18.2 a failed request leaves one line and the rest of the page', async () => {
    openOverview(() => HttpResponse.json({}, { status: 500 }))
    expect(await screen.findByText('The early warning is not available right now.')).toBeVisible()
    expect(screen.getByRole('region', { name: 'What the flagged welds have in common' })).toBeVisible()
  })

  it('AC18.3 a warning opens the queue filtered to its cell', async () => {
    const { router } = openOverview(() => HttpResponse.json(makeReport()))
    await userEvent.click(await screen.findByRole('link', { name: 'Open the welds of C-01' }))
    await waitFor(() => expect(router.url).toMatch(/^\/queue\?cellId=1&from=/))
    expect(router.url).not.toContain('status=')
  })
})
