/*
 * The API as the spec describes it, over the synthetic dataset. Used by the tests (msw/node) and by
 * `npm run dev:mock` (the browser worker).
 */
import {
  CheckStatus,
  ClosePattern,
  CreateReview,
  DemoDataset,
  DemoSessionRequest,
  EarlyWarnings,
  EditPlaybook,
  EvidencePackage,
  SignedEvidencePackage,
  FilterOptions,
  PatternClosed,
  Playbook,
  PlaybookEntry,
  LiveCheckName,
  Review,
  Role,
  ROUTES,
  Session,
  Signals,
  SignalsQuery,
  Summary,
  SummaryQuery,
  Totals,
  User,
  WeldListItem,
  WeldListPage,
  WeldListQuery,
  type SignalSeries,
  type Finding,
} from '@weld/contracts'
import { LiveCheckResponse } from '@weld/contracts/recovery'
import { http, HttpResponse } from 'msw/http'
import {
  createDataset,
  DEMO_OPTIONS,
  LAST_INGESTED_AT,
  USER_NAMES,
  type MockDataset,
  type MockTenant,
  type MockWeld,
} from './dataset.ts'
import { isPlantedPattern, patternReport, type MockClosing } from './patterns.ts'
import { standardPlaybook } from './playbook.ts'

const SESSION_MS = 60 * 60 * 1000

const PACKAGE_STATEMENT =
  'Synthetic data. Supporting process evidence for a weld ID, not a code-compliant weld record.'

type Caller = { tenant: MockTenant; role: Role }

let requestNo = 0

function fail(status: number, code: string, message: string) {
  requestNo += 1
  return HttpResponse.json({ error: { code, message, requestId: `mock-req-${requestNo}` } }, { status })
}

const invalid = () => fail(400, 'invalid_request', 'The request does not match the contract.')
const notFound = () => fail(404, 'not_found', 'No such weld.')
const forbidden = () => fail(403, 'forbidden', 'Your role does not allow this.')

/** Sessions issued in the same millisecond still need distinct tokens in the parallel demo. */
export const mockToken = (tenant: string, role: Role, expiresMs: number): string =>
  `mock.${tenant}.${role}.${crypto.randomUUID()}.${expiresMs}`

function authenticate(dataset: MockDataset, request: Request): Caller | null {
  const [prefix, slug, roleName, , expires] = (request.headers.get('authorization') ?? '')
    .replace('Bearer ', '')
    .split('.')
  const tenant = dataset.get(slug ?? '')
  const role = Role.safeParse(roleName)
  if (prefix !== 'mock' || !tenant || !role.success || !(Number(expires) > Date.now())) return null
  return { tenant, role: role.data }
}

const userOf = ({ tenant, role }: Caller) =>
  User.parse({
    name: USER_NAMES[role],
    role,
    tenant: { slug: tenant.slug, name: tenant.name, timeZone: tenant.timeZone },
  })

type SortKey = [rank: number, severity: number, startedMs: number, uid: string]

// AC1.1: status, then severity, then newest. A mock weld has one excursion, so its depth times its length will do.
const sortKey = (item: WeldListItem): SortKey => [
  CheckStatus.options.indexOf(item.status),
  -item.longestExcursionMs * (item.worstDeviationPct ?? 0),
  -Date.parse(item.startedAt),
  item.uid,
]

function compareKeys(a: SortKey, b: SortKey): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3].localeCompare(b[3])
}

// Keyset, not offset: a decision recorded between two pages must not shift rows.
const encodeCursor = (item: WeldListItem): string => btoa(JSON.stringify(sortKey(item)))

function decodeCursor(cursor: string): SortKey | null {
  try {
    const [rank, severity, started, uid] = JSON.parse(atob(cursor)) as unknown[]
    if (typeof rank !== 'number' || typeof severity !== 'number' || typeof started !== 'number') return null
    return typeof uid === 'string' ? [rank, severity, started, uid] : null
  } catch {
    return null
  }
}

const inRange = (startedAt: string, from?: string, to?: string): boolean =>
  (!from || Date.parse(startedAt) >= Date.parse(from)) && (!to || Date.parse(startedAt) <= Date.parse(to))

const rows = (tenant: MockTenant): WeldListItem[] =>
  // Parsing with the list schema drops the detail-only fields.
  [...tenant.welds.values()].map((weld) => WeldListItem.parse(weld.detail))

function describeDataset(dataset: MockDataset): DemoDataset {
  const tenants = [...dataset.values()].map((tenant) => ({
    slug: tenant.slug,
    cells: tenant.cells.length,
    welds: tenant.welds.size,
    flagged: rows(tenant).filter((item) => item.status !== 'in_window').length,
  }))
  const welds = [...dataset.values()].flatMap((tenant) => [...tenant.welds.values()])
  const samples = welds.reduce((sum, { signals }) => sum + (signals.series[0]?.t.length ?? 0), 0)
  return { tenants, samples }
}

/** An outdated decision leaves the weld awaiting a new one (AC4.5). */
const isReviewed = (item: WeldListItem): boolean => item.review !== null && !item.review.outdated

/** The calendar day of an instant in the shop's zone. */
const dayIn = (timeZone: string, iso: string): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(iso),
  )

const softwareOf = (tenant: MockTenant, { uid }: WeldListItem): string | undefined =>
  tenant.welds.get(uid)?.detail.softwareVersion

const wireOf = (tenant: MockTenant, { uid }: WeldListItem): string | null | undefined =>
  tenant.welds.get(uid)?.detail.wireBatch

/** The welds of a mock shop start with the newest, and so do its batches. */
const wireBatchesOf = (tenant: MockTenant): string[] => [
  ...new Set([...tenant.welds.values()].flatMap(({ detail }) => detail.wireBatch ?? [])),
]

/** What the current evaluation found, by the status it gave. */
const findingsOf = ({ status, flagged, notVerifiable }: WeldListItem): Finding[] =>
  status === 'out_of_window' ? flagged : notVerifiable.map(({ reason }) => reason)

function comparePatterns(tenant: MockTenant, params: URLSearchParams, closing: MockClosing | undefined) {
  const query = SummaryQuery.safeParse(Object.fromEntries(params))
  return query.success ? HttpResponse.json(patternReport(tenant, query.data, closing)) : invalid()
}

function listWelds(tenant: MockTenant, params: URLSearchParams) {
  const raw: Record<string, string> = Object.fromEntries(params)
  if (params.has('status')) raw.status = params.getAll('status').join(',')
  const query = WeldListQuery.safeParse(raw)
  if (!query.success) return invalid()
  const { status, cellId, wpsId, software, wire, finding, from, to, review, hasVideo } = query.data
  const { scope, procedureLinked, find, cursor, limit } = query.data
  const after = cursor === undefined ? null : decodeCursor(cursor)
  if (cursor !== undefined && !after) return invalid()

  const matching = rows(tenant)
    .filter((item) => !status || status.includes(item.status))
    .filter((item) => cellId === undefined || item.cell.id === cellId)
    .filter((item) => wpsId === undefined || item.procedure?.id === wpsId)
    .filter((item) => software === undefined || softwareOf(tenant, item) === software)
    .filter((item) => wire === undefined || wireOf(tenant, item) === wire)
    .filter((item) => !finding || findingsOf(item).some((found) => finding.includes(found)))
    .filter((item) => inRange(item.startedAt, from, to))
    .filter((item) => !review || (review === 'reviewed') === isReviewed(item))
    .filter((item) => hasVideo === undefined || item.hasVideo === hasVideo)
    .filter((item) => !scope || item.scope === scope)
    .filter((item) => procedureLinked === undefined || (item.procedure !== null) === procedureLinked)
    .filter((item) => find === undefined || item.weldNo === find || item.job === find)
    .sort((a, b) => compareKeys(sortKey(a), sortKey(b)))
    .filter((item) => !after || compareKeys(sortKey(item), after) > 0)

  const items = matching.slice(0, limit)
  const last = items.at(-1)
  const nextCursor = matching.length > limit && last ? encodeCursor(last) : null
  return HttpResponse.json(WeldListPage.parse({ items, nextCursor }), {
    headers: { 'server-timing': 'app;dur=4.2' },
  })
}

function summarise(tenant: MockTenant, params: URLSearchParams) {
  const query = SummaryQuery.safeParse(Object.fromEntries(params))
  if (!query.success) return invalid()
  const { from, to } = query.data
  const items = rows(tenant).filter((item) => inRange(item.startedAt, from, to))
  const count = (subset: WeldListItem[]) => ({
    out_of_window: subset.filter((item) => item.status === 'out_of_window').length,
    not_verifiable: subset.filter((item) => item.status === 'not_verifiable').length,
    in_window: subset.filter((item) => item.status === 'in_window').length,
  })
  const day = (item: WeldListItem) => dayIn(tenant.timeZone, item.startedAt)
  const days = [...new Set(items.map(day))].sort()
  const procedures = [...tenant.procedures, null]
  return HttpResponse.json(
    Summary.parse({
      from: from ?? null,
      to: to ?? null,
      totals: count(items),
      awaitingReview: items.filter((item) => item.status !== 'in_window' && !isReviewed(item)).length,
      partialScope: items.filter((item) => item.scope === 'partial').length,
      byCell: tenant.cells.map((cell) => ({
        cell,
        counts: count(items.filter((item) => item.cell.id === cell.id)),
      })),
      byProcedure: procedures
        .map((procedure) => ({
          procedure,
          subset: items.filter((item) => (item.procedure?.id ?? null) === (procedure?.id ?? null)),
        }))
        .filter(({ subset }) => subset.length > 0)
        .map(({ procedure, subset }) => ({ procedure, counts: count(subset) })),
      byDay: days.map((date) => ({ date, counts: count(items.filter((item) => day(item) === date)) })),
    }),
  )
}

/** Min and max per bucket, so a one-sample spike survives (AC3.2). */
function downsample(series: SignalSeries, size: number): SignalSeries {
  const buckets = Array.from({ length: Math.ceil(series.t.length / size) }, (_, index) => index * size)
  const pick = (values: (number | null)[], start: number, reduce: (...numbers: number[]) => number) => {
    const present = values.slice(start, start + size).filter((value) => value !== null)
    return present.length ? reduce(...present) : null
  }
  return {
    ...series,
    t: buckets.map((start) => series.t[start] ?? 0),
    min: buckets.map((start) => pick(series.min, start, Math.min)),
    max: buckets.map((start) => pick(series.max, start, Math.max)),
  }
}

/** The part of a series between two instants, both included (AC3.7). */
function between(series: SignalSeries, fromMs: number, toMs: number): SignalSeries {
  const kept = series.t.flatMap((t, index) => (t >= fromMs && t <= toMs ? [index] : []))
  return {
    ...series,
    t: kept.map((index) => series.t[index] ?? 0),
    min: kept.map((index) => series.min[index] ?? null),
    max: kept.map((index) => series.max[index] ?? null),
  }
}

function signalsFor(weld: MockWeld, params: URLSearchParams) {
  const query = SignalsQuery.safeParse(Object.fromEntries(params))
  if (!query.success) return invalid()
  const { points, fromMs = 0, toMs = Number.POSITIVE_INFINITY } = query.data
  if (toMs <= fromMs) return invalid()
  const signals = {
    ...weld.signals,
    evaluationNo: weld.detail.evaluation.evaluationNo,
    series: weld.signals.series.map((series) => between(series, fromMs, toMs)),
  }
  const size = Math.ceil((signals.series[0]?.t.length ?? 0) / points)
  if (size <= 1) return HttpResponse.json(Signals.parse(signals))
  return HttpResponse.json(
    Signals.parse({
      ...signals,
      bucketMs: size * signals.sampleIntervalMs,
      series: signals.series.map((series) => downsample(series, size)),
    }),
  )
}

const base64Url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')

const KEY_ID = 'mock-key'

/** Compact ES256 JWS with a key made for this run, and the public half of that key (AC5.3). */
async function createSigner() {
  const usages: KeyUsage[] = ['sign', 'verify']
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, usages)
  const publicKey = { ...(await crypto.subtle.exportKey('jwk', keys.publicKey)), kid: KEY_ID }
  const sign = async (document_: unknown): Promise<string> => {
    const encode = (value: unknown) => base64Url(new TextEncoder().encode(JSON.stringify(value)))
    const content = `${encode({ alg: 'ES256', kid: KEY_ID })}.${encode(document_)}`
    const signature = await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      keys.privateKey,
      new TextEncoder().encode(content),
    )
    return `${content}.${base64Url(new Uint8Array(signature))}`
  }
  return { publicKey, sign }
}

export function createHandlers(dataset: MockDataset = createDataset()) {
  let signer: ReturnType<typeof createSigner> | undefined
  const theSigner = () => (signer ??= createSigner())
  /** Idempotency keys are unique per tenant (AC4.3). */
  const decisions = new Map<string, { fingerprint: string; review: Review }>()

  /** The fixed cause of each shop, and the closings already recorded by key (AC4.3). */
  const closings = new Map<string, MockClosing>()
  const recordedClosings = new Map<string, string>()

  /** The latest text of each entry, by shop (D15). */
  const playbooks = new Map([...dataset.keys()].map((slug) => [slug, standardPlaybook(slug)]))

  /** Wraps a handler in the token check every protected route shares (AC6.1). */
  const secured =
    (handle: (caller: Caller, request: Request, uid: string) => Response | Promise<Response>) =>
    ({ request, params }: { request: Request; params: { uid?: string | readonly string[] } }) => {
      const caller = authenticate(dataset, request)
      if (!caller) return fail(401, 'unauthorized', 'Sign in again.')
      return handle(caller, request, typeof params.uid === 'string' ? params.uid : '')
    }

  /** Another tenant's weld does not exist for this one (AC6.2). */
  const withWeld = (
    handle: (weld: MockWeld, caller: Caller, request: Request) => Response | Promise<Response>,
  ) =>
    secured((caller, request, uid) => {
      const weld = caller.tenant.welds.get(uid)
      return weld ? handle(weld, caller, request) : notFound()
    })

  const params = (request: Request) => new URL(request.url).searchParams
  const path = (route: string) => `*${route}`

  return [
    http.get(path(ROUTES.health), () => HttpResponse.json({ status: 'ok' })),
    http.get(path(ROUTES.demoOptions), () => HttpResponse.json(DEMO_OPTIONS)),
    http.get(path(ROUTES.demoDataset), () => HttpResponse.json(DemoDataset.parse(describeDataset(dataset)))),
    http.post(path(ROUTES.demoSession), async ({ request }) => {
      const body = DemoSessionRequest.safeParse(await request.json().catch(() => undefined))
      if (!body.success) return invalid()
      const tenant = dataset.get(body.data.tenant)
      if (!tenant) return fail(404, 'not_found', 'No such tenant.')
      const expiresMs = Date.now() + SESSION_MS
      return HttpResponse.json(
        Session.parse({
          accessToken: mockToken(tenant.slug, body.data.role, expiresMs),
          expiresAt: new Date(expiresMs).toISOString(),
          user: userOf({ tenant, role: body.data.role }),
        }),
      )
    }),
    http.get(
      path(ROUTES.me),
      secured((caller) => HttpResponse.json(userOf(caller))),
    ),
    http.get(
      path(ROUTES.filters),
      secured(({ tenant }) => {
        const times = rows(tenant)
          .map((item) => item.startedAt)
          .sort()
        return HttpResponse.json(
          FilterOptions.parse({
            cells: tenant.cells,
            procedures: tenant.procedures,
            range: { from: times[0] ?? null, to: times.at(-1) ?? null },
            softwareVersions: ['synthetic-1.0'],
            wireBatches: wireBatchesOf(tenant),
            lastIngestedAt: LAST_INGESTED_AT,
          }),
        )
      }),
    ),
    http.get(
      path(ROUTES.summary),
      secured(({ tenant }, request) => summarise(tenant, params(request))),
    ),
    http.get(
      path(ROUTES.totals),
      secured(async ({ tenant }, request) => {
        const summary = summarise(tenant, params(request))
        return summary.ok ? HttpResponse.json(Totals.parse(await summary.json())) : summary
      }),
    ),
    http.get(
      path(ROUTES.patterns),
      secured(({ tenant }, request) => comparePatterns(tenant, params(request), closings.get(tenant.slug))),
    ),
    http.post(
      path(ROUTES.patternClosings),
      secured(async ({ tenant, role }, request) => {
        if (role !== 'qa') return forbidden()
        const body = ClosePattern.safeParse(await request.json().catch(() => undefined))
        if (!body.success || !isPlantedPattern(body.data)) return invalid()
        const { idempotencyKey, seenUntil, note, status, factor } = body.data
        const key = `${tenant.slug}:${idempotencyKey}`
        const fingerprint = JSON.stringify([status, factor.dimension, factor.value, seenUntil, note])
        const earlier = recordedClosings.get(key)
        if (earlier !== undefined && earlier !== fingerprint) {
          return fail(409, 'idempotency_conflict', 'This key was already used for a different closing.')
        }
        if (earlier === undefined) {
          recordedClosings.set(key, fingerprint)
          const closedAt = new Date().toISOString()
          closings.set(tenant.slug, { seenUntil, note, closedBy: USER_NAMES[role], closedAt })
        }
        return HttpResponse.json(PatternClosed.parse({ closed: true }), {
          status: earlier === undefined ? 201 : 200,
        })
      }),
    ),
    // The mock welds only scatter, so no signal drifts towards a limit.
    http.get(
      path(ROUTES.earlyWarnings),
      secured(({ tenant }) => {
        const newest = rows(tenant)
          .map((item) => item.startedAt)
          .sort()
          .at(-1)
        return HttpResponse.json(
          EarlyWarnings.parse({ newest: newest ?? null, signals: 0, welds: 0, warnings: [] }),
        )
      }),
    ),
    http.get(
      path(ROUTES.playbook),
      secured(({ tenant }) =>
        HttpResponse.json(Playbook.parse({ entries: playbooks.get(tenant.slug) ?? [] })),
      ),
    ),
    http.post(
      path(ROUTES.playbook),
      secured(async ({ tenant, role }, request) => {
        if (role !== 'qa') return forbidden()
        const body = EditPlaybook.safeParse(await request.json().catch(() => undefined))
        if (!body.success) return invalid()
        const edited = { by: USER_NAMES[role], at: new Date().toISOString() }
        const entry = PlaybookEntry.parse({ ...body.data, edited })
        const isSame = (other: PlaybookEntry) =>
          other.dimension === entry.dimension &&
          other.status === entry.status &&
          other.finding === entry.finding
        const others = (playbooks.get(tenant.slug) ?? []).filter((other) => !isSame(other))
        playbooks.set(tenant.slug, [...others, entry])
        return HttpResponse.json(entry, { status: 201 })
      }),
    ),
    http.get(
      path(ROUTES.welds),
      secured(({ tenant }, request) => listWelds(tenant, params(request))),
    ),
    http.get(
      path(ROUTES.weld),
      withWeld((weld) => HttpResponse.json(weld.detail)),
    ),
    http.get(
      path(ROUTES.signals),
      withWeld((weld, _caller, request) => signalsFor(weld, params(request))),
    ),
    http.post(
      path(ROUTES.reviews),
      secured(async (caller, request, uid) => {
        if (caller.role !== 'qa') return forbidden()
        const body = CreateReview.safeParse(await request.json().catch(() => undefined))
        if (!body.success) return invalid()
        const weld = caller.tenant.welds.get(uid)
        if (!weld) return notFound()

        const { decision, note, evaluationNo, idempotencyKey } = body.data
        const key = `${caller.tenant.slug}:${idempotencyKey}`
        const fingerprint = JSON.stringify([uid, decision, note, evaluationNo])
        const earlier = decisions.get(key)
        if (earlier) {
          return earlier.fingerprint === fingerprint
            ? HttpResponse.json(earlier.review, { status: 201 })
            : fail(409, 'idempotency_conflict', 'This key was already used for a different decision.')
        }

        // AC4.5: a decision on an evaluation that has been replaced is refused.
        if (evaluationNo !== weld.detail.evaluation.evaluationNo) {
          return fail(409, 'stale_evaluation', 'The record was evaluated again.')
        }

        const review = Review.parse({
          revision: weld.detail.reviews.length + 1,
          evaluationNo,
          decision,
          note,
          reviewer: USER_NAMES[caller.role],
          createdAt: new Date().toISOString(),
        })
        decisions.set(key, { fingerprint, review })
        // AC4.2: a new revision is added; earlier ones stay.
        weld.detail = {
          ...weld.detail,
          reviews: [...weld.detail.reviews, review],
          review: { decision, reviewer: review.reviewer, createdAt: review.createdAt, outdated: false },
        }
        weld.audit.push({
          actor: review.reviewer,
          role: 'qa',
          action: 'review.created',
          at: review.createdAt,
        })
        return HttpResponse.json(review, { status: 201 })
      }),
    ),
    http.post(
      path(ROUTES.liveCheck),
      secured((_caller, request) => {
        const name = LiveCheckName.safeParse(new URL(request.url).pathname.split('/').at(-1))
        if (!name.success) return invalid()
        const observed = `Mock result for ${name.data}. No database was used.`
        const recovery =
          name.data === 'late_data'
            ? { expected: 41, recovered: 41, duplicates: 0, durationMs: 5.6 }
            : undefined
        return HttpResponse.json(
          LiveCheckResponse.parse({ name: name.data, passed: true, observed, durationMs: 12.3, recovery }),
        )
      }),
    ),
    http.get('*/.well-known/jwks.json', async () =>
      HttpResponse.json({ keys: [(await theSigner()).publicKey] }),
    ),
    http.get(
      path(ROUTES.evidencePackage),
      withWeld(async (weld, caller) => {
        if (caller.role === 'manager') return forbidden()
        const generatedAt = new Date().toISOString()
        const actor = USER_NAMES[caller.role]
        weld.audit.push({ actor, role: caller.role, action: 'evidence.exported', at: generatedAt })
        const document_ = EvidencePackage.parse({
          schemaVersion: '1',
          statement: PACKAGE_STATEMENT,
          generatedAt,
          generatedBy: actor,
          weld: weld.detail,
          rawSamplesMatchDigest: weld.detail.rawAvailable ? true : null,
          auditTrail: weld.audit,
        })
        const { sign } = await theSigner()
        const jws = await sign(document_)
        return HttpResponse.json(SignedEvidencePackage.parse({ document: document_, jws }))
      }),
    ),
  ]
}
