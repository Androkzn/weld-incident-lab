/**
 * An in-memory API that follows the ingestion contract and evaluates with @weld/core, with just
 * enough of the review API for a quality engineer to accept a record.
 */
import { ROUTES } from '@weld/contracts'
import type { Review, WeldDetail } from '@weld/contracts'
import { CloseRecord, INGEST_ROUTES, OpenRecord, SampleChunk } from '@weld/contracts/ingest'
import { DEFAULT_RULE, evaluateWeld } from '@weld/core'
import type { Evaluation, Sample } from '@weld/core'
import { referenceData } from '@weld/synth'
import type { Fetch } from '../src/link.ts'

type Weld = {
  uid: string
  cell: string
  open: OpenRecord
  close: CloseRecord | null
  samples: Sample[]
  seen: Set<string>
  instants: Set<number>
  evaluations: Evaluation[]
  revised: boolean
  reviews: Review[]
}

export type FakeServer = {
  fetch: Fetch
  welds: Map<string, Weld>
  /** Every request that arrived, as `METHOD path`, with the chunk number for chunks. */
  log: string[]
}

const NOW = '2026-01-01T00:00:00.000Z'
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

function evaluate(weld: Weld, durationMs: number): Evaluation {
  const reference = referenceData()
  const cell = reference.cells.find((row) => row.name === weld.cell)
  const source = reference.sourceClasses.find((row) => row.code === cell?.sourceClass)
  const procedure = reference.procedures.find(
    (row) => row.code === weld.open.procedure?.code && row.revision === weld.open.procedure.revision,
  )
  return evaluateWeld({
    durationMs,
    sampleIntervalMs: weld.open.sampleIntervalMs,
    samples: weld.samples,
    windows: procedure?.windows ?? [],
    measured: source?.parameters ?? [],
    hasStateTimeline: source?.hasStateTimeline ?? false,
    stateSpans: weld.close?.stateSpans,
    rule: DEFAULT_RULE,
  })
}

function detailOf(weld: Weld): WeldDetail {
  const evaluation = weld.evaluations.at(-1)
  if (!evaluation || !weld.close) throw new Error('not closed')
  const evaluationNo = weld.evaluations.length
  const last = weld.reviews.at(-1)
  return {
    uid: weld.uid,
    weldNo: weld.open.weldNo,
    startedAt: weld.open.startedAt,
    durationMs: weld.close.durationMs,
    cell: { id: 1, name: weld.cell, site: 'North Yard', sourceClass: 'adaptive_robot' },
    procedure: null,
    job: weld.open.job,
    part: weld.open.part,
    joint: weld.open.joint,
    pass: weld.open.pass,
    status: evaluation.status,
    scope: evaluation.scope,
    flagged: [],
    notVerifiable: [],
    longestExcursionMs: evaluation.longestExcursionMs,
    maxOutsidePct: evaluation.maxOutsidePct,
    worstDeviationPct: null,
    severity: null,
    hasVideo: false,
    rawAvailable: true,
    revisedAfterLateData: weld.revised,
    review: last
      ? {
          decision: last.decision,
          reviewer: last.reviewer,
          createdAt: last.createdAt,
          outdated: last.evaluationNo < evaluationNo,
        }
      : null,
    operator: weld.open.operator,
    softwareVersion: weld.open.softwareVersion,
    wireBatch: weld.open.wireBatch,
    sampleIntervalMs: weld.open.sampleIntervalMs,
    evaluation: {
      evaluationNo,
      ruleVersion: DEFAULT_RULE.version,
      thresholds: DEFAULT_RULE.thresholds,
      computedAt: NOW,
      samplesSha256: '',
    },
    evaluationHistory: [],
    windows: [],
    checks: evaluation.checks,
    excursions: evaluation.excursions,
    unverifiedSpans: evaluation.unverifiedSpans,
    stateSpans: weld.close.stateSpans,
    evidence: [],
    video: null,
    reviews: weld.reviews,
  }
}

function statusOf(weld: Weld) {
  return {
    uid: weld.uid,
    status: weld.evaluations.at(-1)?.status,
    evaluationNo: weld.evaluations.length,
    revisedAfterLateData: weld.revised,
  }
}

function addChunk(weld: Weld, chunk: SampleChunk) {
  const receipt = { stored: 0, repeated: 0, conflicting: 0, reevaluated: false }
  for (const sample of chunk.samples) {
    const text = JSON.stringify(sample)
    if (weld.seen.has(text)) {
      receipt.repeated += 1
      continue
    }
    if (weld.instants.has(sample.tMs)) receipt.conflicting += 1
    else receipt.stored += 1
    weld.seen.add(text)
    weld.instants.add(sample.tMs)
    weld.samples.push(sample)
  }
  if (weld.close && receipt.stored + receipt.conflicting > 0) {
    weld.evaluations.push(evaluate(weld, weld.close.durationMs))
    weld.revised = true
    receipt.reevaluated = true
  }
  return receipt
}

export function createFakeServer(): FakeServer {
  const welds = new Map<string, Weld>()
  const log: string[] = []
  const cells = new Map<string, string>()

  const route = (template: string, path: string) =>
    new RegExp(`^${template.replace(':uid', '([^/]+)')}$`).exec(path)

  const fetch: Fetch = async (url, init) => {
    const { pathname, searchParams } = new URL(url)
    const method = init?.method ?? 'GET'
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    const token = new Headers(init?.headers).get('authorization')?.replace('Bearer ', '') ?? ''
    const seq = pathname.endsWith('/chunks') ? ` ${SampleChunk.parse(body).seq}` : ''
    log.push(`${method} ${pathname}${seq}`)

    if (pathname === INGEST_ROUTES.cellSession) {
      const { cell } = body as { cell: string }
      cells.set(`cell-${cell}`, cell)
      return json({ accessToken: `cell-${cell}`, expiresAt: NOW })
    }
    if (pathname === ROUTES.demoSession) {
      return json({
        accessToken: 'qa',
        expiresAt: NOW,
        user: { name: 'QA', role: 'qa', tenant: { slug: 'northline', name: 'N', timeZone: 'UTC' } },
      })
    }
    if (pathname === INGEST_ROUTES.open) {
      const cell = cells.get(token)
      if (cell === undefined) return json({}, 401)
      const open = OpenRecord.parse(body)
      const existing = [...welds.values()].find((weld) => weld.open.weldNo === open.weldNo)
      if (existing) return json({ uid: existing.uid, created: false })
      const uid = `00000000-0000-4000-8000-${String(welds.size + 1).padStart(12, '0')}`
      welds.set(uid, {
        uid,
        cell,
        open,
        close: null,
        samples: [],
        seen: new Set(),
        instants: new Set(),
        evaluations: [],
        revised: false,
        reviews: [],
      })
      return json({ uid, created: true })
    }

    const chunks = route(INGEST_ROUTES.chunks, pathname)
    const close = route(INGEST_ROUTES.close, pathname)
    const review = route(ROUTES.reviews, pathname)
    const detail = route(ROUTES.weld, pathname)
    const weld = welds.get((chunks ?? close ?? review ?? detail)?.[1] ?? '')

    if (pathname === ROUTES.welds) {
      const items = [...welds.values()]
        .filter((entry) => entry.open.weldNo === searchParams.get('find'))
        .map(detailOf)
        .filter((item) => item.review === null || item.review.outdated)
      return json({ items, nextCursor: null })
    }
    if (!weld) return json({ error: { code: 'not_found', message: 'Weld', requestId: 'test' } }, 404)
    if (chunks) return json(addChunk(weld, SampleChunk.parse(body)))
    if (close) {
      if (!weld.close) {
        weld.close = CloseRecord.parse(body)
        weld.evaluations.push(evaluate(weld, weld.close.durationMs))
      }
      return json(statusOf(weld))
    }
    if (review) {
      const { decision, note, evaluationNo } = body as Review
      const saved = { revision: 1, evaluationNo, decision, note, reviewer: 'QA', createdAt: NOW }
      weld.reviews.push(saved)
      return json(saved, 201)
    }
    return json(detailOf(weld))
  }

  return { fetch, welds, log }
}
