import {
  EarlyWarnings,
  PatternReport,
  Playbook,
  Signals,
  Summary,
  Totals,
  WeldListPage,
} from '@weld/contracts'
import { describe, expect, it } from 'vitest'
import { mockUid } from '../../src/mocks/dataset.ts'
import { mockToken } from '../../src/mocks/handlers.ts'
import { setUpMockApi } from './harness.tsx'

setUpMockApi()

const call = (path: string, role: 'qa' | 'manager', body?: unknown) =>
  fetch(`http://localhost:3000${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: `Bearer ${mockToken('northline', role, Date.now() + 60_000)}` },
    body: body ? JSON.stringify(body) : undefined,
  })

const reviews = `/v1/welds/${mockUid(1, 0)}/reviews`
const decision = { decision: 'accept', note: '', evaluationNo: 1, idempotencyKey: 'key-00000001' }

describe('mock API keeps the spec rules', () => {
  it('AC1.1 lists by status, then severity, then newest', async () => {
    const { items } = WeldListPage.parse(await (await call('/v1/welds?limit=100', 'qa')).json())
    const rank = { out_of_window: 0, not_verifiable: 1, in_window: 2 }
    const severity = (item: (typeof items)[number]) => item.longestExcursionMs * (item.worstDeviationPct ?? 0)
    const sorted = [...items].sort(
      (a, b) =>
        rank[a.status] - rank[b.status] ||
        severity(b) - severity(a) ||
        Date.parse(b.startedAt) - Date.parse(a.startedAt),
    )
    expect(items.map((item) => item.uid)).toEqual(sorted.map((item) => item.uid))
  })

  it('AC4.1 refuses a decision and an export from a manager', async () => {
    expect((await call(reviews, 'manager', decision)).status).toBe(403)
    expect((await call(`/v1/welds/${mockUid(1, 0)}/evidence-package`, 'manager')).status).toBe(403)
  })

  it('AC4.5 refuses a decision on an evaluation that was replaced', async () => {
    const response = await call(reviews, 'qa', { ...decision, evaluationNo: 2 })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: { code: 'stale_evaluation' } })
  })

  it('AC0.2 counts days in the shop time zone, not in UTC', async () => {
    // 02:00 UTC on the 27th is still the evening of the 26th in Vancouver.
    const query = 'from=2026-12-27T01:00:00Z&to=2026-12-27T03:00:00Z'
    const summary = Summary.parse(await (await call(`/v1/summary?${query}`, 'qa')).json())
    expect(summary.byDay.map((day) => day.date)).toEqual(['2026-12-26'])
  })

  it('AC1.6 the totals are those of the summary', async () => {
    const body = async (path: string): Promise<unknown> => (await call(path, 'qa')).json()
    const { totals, awaitingReview } = Summary.parse(await body('/v1/summary'))
    expect(await body('/v1/totals')).toEqual(Totals.parse({ totals, awaitingReview }))
  })

  it('AC3.7 returns only the instants of the range asked for', async () => {
    const path = `/v1/welds/${mockUid(1, 0)}/signals?fromMs=500&toMs=700`
    const signals = Signals.parse(await (await call(path, 'qa')).json())
    expect(signals.series[0]?.t).toEqual([500, 550, 600, 650, 700])
  })

  it('AC4.3 replays the same key and body, and refuses the key with another body', async () => {
    const first: unknown = await (await call(reviews, 'qa', decision)).json()
    expect(await (await call(reviews, 'qa', decision)).json()).toEqual(first)
    expect((await call(reviews, 'qa', { ...decision, note: 'changed' })).status).toBe(409)
  })

  it('AC19.2 keeps an edit for the shop, and refuses one from a manager', async () => {
    const entries = async () => Playbook.parse(await (await call('/v1/playbook', 'manager')).json()).entries
    const before = await entries()
    const [first] = before
    if (!first) throw new Error('missing entry')
    const { dimension, status, finding, look, example } = first
    const edit = { dimension, status, finding, look, steps: ['Ask the shift lead.'], example }
    expect((await call('/v1/playbook', 'manager', edit)).status).toBe(403)
    expect((await call('/v1/playbook', 'qa', { ...edit, look: null })).status).toBe(400)
    expect((await call('/v1/playbook', 'qa', edit)).status).toBe(201)
    const after = await entries()
    expect(after).toHaveLength(before.length)
    expect(after.find((entry) => entry.edited)).toMatchObject(edit)
  })

  it('AC19.5 says what was compared', async () => {
    const { compared } = PatternReport.parse(await (await call('/v1/patterns', 'qa')).json())
    expect(compared).toEqual({ welds: 120, cells: 3, versions: 1, procedures: 2, batches: 2 })
  })

  it('AC18.2 names no early warning', async () => {
    const early = EarlyWarnings.parse(await (await call('/v1/early-warnings', 'qa')).json())
    expect(early).toMatchObject({ signals: 0, welds: 0, warnings: [] })
  })
})
