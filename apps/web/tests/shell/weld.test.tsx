import { CreateReview, SignedEvidencePackage } from '@weld/contracts'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay } from 'msw'
import { http, HttpResponse } from 'msw/http'
import { describe, expect, it, vi } from 'vitest'
import { mockUid } from '../../src/mocks/dataset.ts'
import { mockToken } from '../../src/mocks/handlers.ts'
import { renderApp, seedSession, server, setUpMockApi } from './harness.tsx'

vi.mock('../../src/features/overview/index.tsx', () => import('./fakeViews.tsx'))
vi.mock('../../src/features/review-queue/index.tsx', () => import('./fakeViews.tsx'))
vi.mock('../../src/features/weld-detail/index.tsx', () => import('./fakeViews.tsx'))

const api = setUpMockApi()
const uid = mockUid(1, 0)

const sentBodies = () =>
  Promise.all(
    api.requests
      .filter((request) => request.method === 'POST' && request.url.endsWith('/reviews'))
      .map(async (request) => CreateReview.parse(await request.clone().json())),
  )

const sentKeys = async () => (await sentBodies()).map((body) => body.idempotencyKey)

const message = (text: string | RegExp) =>
  waitFor(() => expect(screen.getByTestId('message')).toHaveTextContent(text))

describe('weld detail page', () => {
  it.each([
    ['qa', 'true', 'true'],
    ['manager', 'false', 'false'],
    ['auditor', 'false', 'true'],
  ] as const)('AC6.3 %s gets canReview %s and canExport %s', async (role, canReview, canExport) => {
    seedSession(role)
    renderApp(`/welds/${uid}`)
    expect(await screen.findByTestId('canReview')).toHaveTextContent(canReview)
    expect(screen.getByTestId('canExport')).toHaveTextContent(canExport)
    await waitFor(() => expect(screen.getByTestId('series')).toHaveTextContent('4'))
  })

  it('AC4.3 a retry after a network error reuses the key; a new attempt gets a new one', async () => {
    const user = userEvent.setup()
    seedSession('qa')
    server.use(http.post('*/v1/welds/:uid/reviews', () => HttpResponse.error(), { once: true }))
    renderApp(`/welds/${uid}`)
    await screen.findByTestId('weld')

    await user.click(screen.getByRole('button', { name: 'submit' }))
    await message(/could not be reached/)
    await user.click(screen.getByRole('button', { name: 'submit' }))
    await message('stored')
    await waitFor(() => expect(screen.getByTestId('revisions')).toHaveTextContent('1'))
    await user.click(screen.getByRole('button', { name: 'submit another' }))
    await message('stored')

    const keys = await sentKeys()
    expect(keys).toHaveLength(3)
    expect(keys[1]).toBe(keys[0])
    expect(keys[2]).not.toBe(keys[1])
    await waitFor(() => expect(screen.getByTestId('revisions')).toHaveTextContent('2'))
  })

  it('AC4.3 a refused attempt is not retried under the same key', async () => {
    const user = userEvent.setup()
    seedSession('qa')
    server.use(
      http.post(
        '*/v1/welds/:uid/reviews',
        () =>
          HttpResponse.json(
            { error: { code: 'forbidden', message: 'Not allowed.', requestId: 'req-9' } },
            { status: 403 },
          ),
        { once: true },
      ),
    )
    renderApp(`/welds/${uid}`)
    await screen.findByTestId('weld')
    await user.click(screen.getByRole('button', { name: 'submit' }))
    await message('Not allowed. (request req-9)')
    await user.click(screen.getByRole('button', { name: 'submit' }))
    await message('stored')
    const keys = await sentKeys()
    expect(keys[1]).not.toBe(keys[0])
  })

  it('AC4.5 a decision carries the evaluation on screen; a newer one is shown and nothing recorded', async () => {
    const user = userEvent.setup()
    seedSession('qa')
    renderApp(`/welds/${uid}`)
    await screen.findByTestId('weld')
    const weld = api.dataset.get('northline')?.welds.get(uid)
    if (!weld) throw new Error('missing fixture')
    weld.detail = { ...weld.detail, evaluation: { ...weld.detail.evaluation, evaluationNo: 2 } }
    const reads = () => api.requests.filter((request) => request.url.endsWith(uid)).length
    const before = reads()

    await user.click(screen.getByRole('button', { name: 'submit' }))
    await message(/evaluated again .* look once more/)
    expect(reads()).toBe(before + 1)
    expect(screen.getByTestId('revisions')).toHaveTextContent('0')
    // The store tells React about new data on the next frame, a moment after the message appears.
    await waitFor(() => expect(screen.getByTestId('evaluation')).toHaveTextContent('2'))

    await user.click(screen.getByRole('button', { name: 'submit' }))
    await message('stored')
    const bodies = await sentBodies()
    expect(bodies.map((body) => body.evaluationNo)).toEqual([1, 2])
    expect(bodies[1]?.idempotencyKey).not.toBe(bodies[0]?.idempotencyKey)
  })

  it('AC4.5 late data brings the new chart with the new evaluation, never the old one beside it', async () => {
    const user = userEvent.setup()
    seedSession('qa')
    const weld = api.dataset.get('northline')?.welds.get(uid)
    if (!weld) throw new Error('missing fixture')
    const complete = weld.signals
    const count = complete.series[0]?.t.length ?? 0
    const samples = () => screen.getByTestId('samples').textContent
    // The last sample is still in the cell when the weld is evaluated for the first time.
    weld.signals = {
      ...complete,
      series: complete.series.map((series) => ({
        ...series,
        t: series.t.slice(0, -1),
        min: series.min.slice(0, -1),
        max: series.max.slice(0, -1),
      })),
    }
    renderApp(`/welds/${uid}`)
    await waitFor(() => expect(samples()).toBe(String(count - 1)))
    await user.click(screen.getByRole('button', { name: 'zoom in' }))
    await waitFor(() => expect(screen.getByTestId('zoom')).not.toHaveTextContent('null'))

    weld.signals = complete
    weld.detail = { ...weld.detail, evaluation: { ...weld.detail.evaluation, evaluationNo: 2 } }
    const pairs = new Set<string>()
    const observer = new MutationObserver(() => {
      pairs.add(`${screen.getByTestId('evaluation').textContent}: ${samples()}`)
    })
    observer.observe(document.body, { subtree: true, childList: true, characterData: true })
    await user.click(screen.getByRole('button', { name: 'submit' }))
    await message(/evaluated again .* look once more/)
    await waitFor(() => expect(samples()).toBe(String(count)))
    observer.disconnect()
    expect(screen.getByTestId('evaluation')).toHaveTextContent('2')
    expect(screen.getByTestId('zoom')).toHaveTextContent('null')
    // Beside evaluation 2 the page showed nothing or the chart of evaluation 2.
    expect([...pairs].filter((pair) => pair.startsWith('2')).sort()).toEqual([`2: ${count}`, '2: loading'])
  })

  it('AC4.5 a chart that is newer than the result on screen brings the new result', async () => {
    seedSession('qa')
    const weld = api.dataset.get('northline')?.welds.get(uid)
    if (!weld) throw new Error('missing fixture')
    const first = weld.detail
    // The weld is evaluated again after its details were read and before its signals are.
    server.use(
      http.get(
        '*/v1/welds/:uid',
        () => {
          weld.detail = { ...first, evaluation: { ...first.evaluation, evaluationNo: 2 } }
          return HttpResponse.json(first)
        },
        { once: true },
      ),
      http.get(
        '*/v1/welds/:uid/signals',
        async () => {
          await delay(20)
        },
        { once: true },
      ),
    )
    renderApp(`/welds/${uid}`)
    await waitFor(() => expect(screen.getByTestId('evaluation')).toHaveTextContent('2'))
    await waitFor(() => expect(screen.getByTestId('samples')).not.toHaveTextContent('loading'))
  })

  it('AC3.7 zooming asks for that part and keeps the previous series until it arrives', async () => {
    const user = userEvent.setup()
    seedSession('qa')
    renderApp(`/welds/${uid}`)
    await waitFor(() => expect(screen.getByTestId('samples')).not.toHaveTextContent('loading'))
    const whole = screen.getByTestId('samples').textContent

    server.use(
      http.get('*/v1/welds/:uid/signals', async () => {
        await delay(50)
      }),
    )
    await user.click(screen.getByRole('button', { name: 'zoom in' }))
    expect(screen.getByTestId('samples').textContent).toBe(whole)
    expect(screen.getByTestId('zoom')).toHaveTextContent('null')

    await waitFor(() => expect(screen.getByTestId('zoom')).toHaveTextContent('{"fromMs":1000,"toMs":2000}'))
    // Instants 1000 to 2000 ms at 50 ms, both ends included.
    expect(screen.getByTestId('samples')).toHaveTextContent('21')

    await user.click(screen.getByRole('button', { name: 'zoom out' }))
    await waitFor(() => expect(screen.getByTestId('samples').textContent).toBe(whole))
    expect(screen.getByTestId('zoom')).toHaveTextContent('null')
  })

  it('AC5.1 export downloads the signed package exactly as the server sent it', async () => {
    const user = userEvent.setup()
    seedSession('auditor')
    const blobs: Blob[] = []
    URL.createObjectURL = vi.fn((blob: Blob) => {
      blobs.push(blob)
      return 'blob:test'
    })
    URL.revokeObjectURL = vi.fn()
    const names: string[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      if (this.download) names.push(this.download)
    })

    const sent = '{"jws":"a.b.c",  "document":DOCUMENT}'
    const real: unknown = await (
      await fetch(`${window.location.origin}/v1/welds/${uid}/evidence-package`, {
        headers: { authorization: `Bearer ${mockToken('northline', 'auditor', Date.now() + 60_000)}` },
      })
    ).json()
    // Odd spacing and key order, which parsing and writing again would not keep.
    const raw = sent.replace('DOCUMENT', JSON.stringify(SignedEvidencePackage.parse(real).document))
    server.use(
      http.get(
        '*/v1/welds/:uid/evidence-package',
        () => new HttpResponse(raw, { headers: { 'content-type': 'application/json' } }),
      ),
    )
    renderApp(`/welds/${uid}`)
    await user.click(await screen.findByRole('button', { name: 'export' }))
    await waitFor(() => expect(names).toHaveLength(1))
    expect(names[0]).toMatch(/^weld-W-[0-9]+-evidence\.json$/)
    expect(await blobs[0]?.text()).toBe(raw)
    vi.restoreAllMocks()
  })

  it('AC6.2 a weld of another tenant is not found', async () => {
    seedSession('qa')
    renderApp(`/welds/${mockUid(2, 0)}`)
    expect(await screen.findByRole('heading', { name: 'Weld not found' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to the review queue' })).toBeInTheDocument()
  })
})
