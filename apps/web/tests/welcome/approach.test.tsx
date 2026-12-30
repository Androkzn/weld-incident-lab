import { screen, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw/http'
import { describe, expect, it, vi } from 'vitest'
import { formatCount } from '../../src/ui/format.ts'
import { ROLE_LABEL } from '../../src/ui/vocabulary.ts'
import { renderApp, server, setUpMockApi } from '../shell/harness.tsx'

vi.mock('../../src/features/overview/index.tsx', () => import('../shell/fakeViews.tsx'))
vi.mock('../../src/features/review-queue/index.tsx', () => import('../shell/fakeViews.tsx'))

const api = setUpMockApi()

const section = () =>
  within(screen.getByRole('region', { name: 'From thousands of incidents to a few causes' }))
const funnel = () => within(section().getByLabelText('From welds to causes'))

describe('AC16.6 the approach on the first page', () => {
  it('AC16.6 follows directly after the roles', () => {
    renderApp('/')
    const headings = screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.id)
    expect(headings[headings.indexOf('roles') + 1]).toBe('approach')
  })

  it('AC16.6 narrows from the welds of the system to a few causes, with its real counts', async () => {
    renderApp('/')
    const welds = [...api.dataset.values()].flatMap((tenant) => [...tenant.welds.values()])
    const flagged = welds.filter(({ detail }) => detail.status !== 'in_window')
    expect(await funnel().findByText(formatCount(welds.length))).toBeInTheDocument()
    expect(funnel().getByText(formatCount(flagged.length))).toBeInTheDocument()
    expect(funnel().getByText('A few causes')).toBeInTheDocument()
  })

  it('AC16.6 invents no figure when the counts cannot be read', async () => {
    server.use(http.get('*/v1/demo-dataset', () => HttpResponse.json({}, { status: 500 })))
    renderApp('/')
    await vi.waitFor(() =>
      expect(api.requests.some(({ url }) => url.endsWith('/v1/demo-dataset'))).toBe(true),
    )
    expect(funnel().getAllByText('…')).toHaveLength(2)
  })

  it('AC16.6 says what each of the three roles gains', () => {
    renderApp('/')
    const gains = within(section().getByRole('list', { name: 'What each role gains' })).getAllByRole(
      'listitem',
    )
    expect(gains).toHaveLength(3)
    for (const [index, label] of Object.values(ROLE_LABEL).entries()) {
      expect(gains[index]).toHaveTextContent(label)
    }
  })

  it('AC16.6 says that the example was planted and that a pattern is only a lead', () => {
    renderApp('/')
    const example = section()
      .getByText(/An example you can open/)
      .closest('p')
    expect(example).toHaveTextContent(/planted this case in the generated data on purpose/)
    expect(example).toHaveTextContent(/a lead to check, not a proven cause/)
  })
})
