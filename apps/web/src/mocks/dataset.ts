/*
 * Synthetic data for the mock API. Deterministic: the same code gives the same welds, so a screen
 * or a test that names one finds it again. Every object is parsed by its contract schema on creation.
 */
import {
  AuditEvent,
  CellRef,
  DemoOptions,
  Parameter,
  PARAMETER_UNIT,
  Signals,
  WeldDetail,
  WpsRef,
  type CheckStatus,
  type Excursion,
  type NotVerifiableReason,
  type ParameterCheck,
  type ProcessWindow,
  type Review,
  type ReviewDecision,
  type Role,
  type StateSpan,
  type UnverifiedSpan,
  type WeldState,
  severityLevel,
} from '@weld/contracts'

export const RULE_VERSION = '2026.1'
export const LAST_INGESTED_AT = '2026-12-28T12:05:00.000Z'
export const WELD_COUNT = 120
export const OTHER_TENANT_WELD_COUNT = 8

const NEWEST_START_MS = Date.parse('2026-12-28T11:30:00.000Z')
const WELD_SPACING_MS = 2.5 * 60 * 60 * 1000
const INTERVAL_MS = 50
const THRESHOLDS = {
  arcStartExcludeMs: 500,
  arcEndExcludeMs: 300,
  minExcursionMs: 200,
  minCoveragePct: 95,
  maxOutsidePct: 5,
}

export const DEMO_OPTIONS = DemoOptions.parse({
  tenants: [
    { slug: 'harbour', name: 'Harbour Pipe Works' },
    { slug: 'northline', name: 'Northline Fabrication' },
  ],
  roles: ['qa', 'manager', 'auditor'],
})

export const TIME_ZONES: Record<string, string> = {
  northline: 'America/Vancouver',
  harbour: 'America/Halifax',
}

export const USER_NAMES: Record<Role, string> = {
  qa: 'Quality engineer',
  manager: 'Production manager',
  auditor: 'Auditor',
}

const CELLS = [
  { id: 1, name: 'Cell A1', site: 'Bay 1', sourceClass: 'adaptive_robot' },
  { id: 2, name: 'Cell B2', site: 'Bay 2', sourceClass: 'pipe_cobot' },
  { id: 3, name: 'Cell C3', site: 'Bay 3', sourceClass: 'sensor_package' },
].map((cell) => CellRef.parse(cell))

const OTHER_CELLS = [CellRef.parse({ id: 11, name: 'Cell L1', site: 'Shop', sourceClass: 'pipe_cobot' })]

const PROCEDURES = [
  { id: 1, code: 'WPS-101', revision: 3, process: 'GMAW' },
  { id: 2, code: 'WPS-204', revision: 1, process: 'FCAW' },
].map((wps) => WpsRef.parse(wps))

/** The batch that the cells share where the current leaves its window. Planted, like the one in the seed. */
export const PLANTED_BATCH = 'WB-7741'
const ORDINARY_BATCH = 'WB-7702'

const BASE_WINDOW: Record<Parameter, readonly [number, number]> = {
  current: [210, 250],
  voltage: [22, 26],
  wire_feed_speed: [7, 9],
  travel_speed: [5, 7],
}

// D5: each state has its own window.
const STATE_SHIFT: Record<WeldState, number> = { steady: 0, tack: 0.25, gap: -0.25 }

export type MockWeld = {
  detail: WeldDetail
  signals: Signals
  audit: AuditEvent[]
}

export type MockTenant = {
  slug: string
  name: string
  timeZone: string
  cells: CellRef[]
  procedures: WpsRef[]
  welds: Map<string, MockWeld>
}

export type MockDataset = Map<string, MockTenant>

function at<T>(list: readonly T[], index: number): T {
  const value = list[index % list.length]
  if (value === undefined) throw new Error('mock dataset: empty list')
  return value
}

/** Small repeatable noise in [-1, 1]. */
const noise = (seed: number): number => ((Math.imul(seed + 1, 2654435761) >>> 0) % 2001) / 1000 - 1

const round = (value: number): number => Math.round(value * 100) / 100

export function mockUid(tenantNo: number, index: number): string {
  return `00000000-0000-4000-8000-${tenantNo}${String(index).padStart(11, '0')}`
}

function windowFor(parameter: Parameter, state: WeldState): ProcessWindow {
  const [min, max] = BASE_WINDOW[parameter]
  const shift = (max - min) * STATE_SHIFT[state]
  return { state, parameter, min: round(min + shift), max: round(max + shift) }
}

/**
 * Used on every cell, so that none stands out beside the batch: most welds out of window, and enough others
 * for both sides to hold 50 welds (D13). One record in six arrives without a batch (AC16.9).
 */
function wireBatchOf(tenantNo: number, index: number): string | null {
  const kind = index % 6
  if (kind === 5) return null
  const isPlanted = kind === 0 ? index % 60 !== 24 : kind === 2 || (kind === 3 && index % 30 < 20)
  return tenantNo === 1 && isPlanted ? PLANTED_BATCH : ORDINARY_BATCH
}

type Plan = {
  index: number
  status: CheckStatus
  cell: CellRef
  measured: Parameter[]
  durationMs: number
  /** The parameter carrying the finding, if the status has one. */
  subject: Parameter
  reason: NotVerifiableReason | null
  excursionMs: number
  rawAvailable: boolean
}

function makePlan(index: number, cells: readonly CellRef[]): Plan {
  const status = at<CheckStatus>(
    ['out_of_window', 'not_verifiable', 'in_window', 'in_window', 'not_verifiable', 'in_window'],
    index,
  )
  const cell = at(cells, Math.floor(index / 6))
  // Only the adaptive cell reports travel speed here, so the others are partial checks (D10).
  const measured = Parameter.options.filter(
    (parameter) => cell.sourceClass === 'adaptive_robot' || parameter !== 'travel_speed',
  )
  let reason: NotVerifiableReason | null = null
  if (status === 'not_verifiable') {
    reason = at<NotVerifiableReason>(
      ['telemetry_gap', 'conflicting_samples', 'insufficient_coverage', 'no_window_defined'],
      Math.floor(index / 3),
    )
    // A missing window needs a state other than steady, which only a state timeline reports.
    if (reason === 'no_window_defined' && cell.sourceClass !== 'adaptive_robot') reason = 'telemetry_gap'
  }
  return {
    index,
    status,
    cell,
    measured,
    durationMs: 8000 + (index % 7) * 1000,
    subject: at(measured, index),
    reason,
    // The first weld has the longest excursion, so it heads the queue.
    excursionMs: status !== 'out_of_window' ? 0 : index === 0 ? 2200 : 200 + (index % 9) * 100,
    rawAvailable: index < 110,
  }
}

function stateSpans(plan: Plan): StateSpan[] | null {
  if (plan.cell.sourceClass !== 'adaptive_robot') return null
  return [
    { state: 'steady', startMs: 0, endMs: 4000 },
    { state: 'tack', startMs: 4000, endMs: 4600 },
    { state: 'steady', startMs: 4600, endMs: 5500 },
    { state: 'gap', startMs: 5500, endMs: 6800 },
    { state: 'steady', startMs: 6800, endMs: plan.durationMs },
  ]
}

const EXCURSION_START_MS = 2500
const EXCURSION_DEPTH_PCT = 30
const HOLE_START_MS = 3000

function isHole(plan: Plan, tick: number): boolean {
  const ms = tick * INTERVAL_MS
  if (plan.reason === 'telemetry_gap') return ms >= HOLE_START_MS && ms < HOLE_START_MS + 500
  if (plan.reason === 'insufficient_coverage') return tick % 12 === 0
  if (plan.reason === 'conflicting_samples') return tick === 60 || tick === 61
  return false
}

function makeSignals(uid: string, evaluationNo: number, plan: Plan, spans: StateSpan[] | null): Signals {
  const ticks = Math.floor(plan.durationMs / INTERVAL_MS)
  const t = Array.from({ length: ticks }, (_, tick) => tick * INTERVAL_MS)
  const series = plan.measured.map((parameter, order) => {
    const values = t.map((ms, tick) => {
      if (parameter === plan.subject && isHole(plan, tick)) return null
      const state = spans?.find((span) => ms >= span.startMs && ms < span.endMs)?.state ?? 'steady'
      const { min, max } = windowFor(parameter, state)
      const excursion =
        parameter === plan.subject &&
        plan.excursionMs > 0 &&
        ms >= EXCURSION_START_MS &&
        ms <= EXCURSION_START_MS + plan.excursionMs
      if (excursion) return round(max + ((max - min) * EXCURSION_DEPTH_PCT) / 100)
      return round((min + max) / 2 + noise(plan.index * 7919 + order * 977 + tick) * (max - min) * 0.2)
    })
    return { parameter, unit: PARAMETER_UNIT[parameter], t, min: values, max: values }
  })
  return Signals.parse({
    weldUid: uid,
    evaluationNo,
    sampleIntervalMs: INTERVAL_MS,
    bucketMs: null,
    series: plan.rawAvailable ? series : [],
  })
}

/** Ticks outside the window as a share of all ticks (D8a). */
function outsidePct(plan: Plan, expected: number): number {
  if (plan.excursionMs === 0) return 0
  return round(((plan.excursionMs / INTERVAL_MS + 1) / expected) * 100)
}

function makeUnverifiedSpans(plan: Plan): UnverifiedSpan[] {
  const span = (startMs: number, endMs: number, reason: UnverifiedSpan['reason']) => [
    { parameter: plan.subject, startMs, endMs, reason },
  ]
  if (plan.reason === 'telemetry_gap') return span(HOLE_START_MS, HOLE_START_MS + 450, plan.reason)
  if (plan.reason === 'conflicting_samples') return span(3000, 3050, plan.reason)
  if (plan.reason === 'no_window_defined') return span(5500, 6750, plan.reason)
  return []
}

function makeChecks(plan: Plan): ParameterCheck[] {
  const expected = Math.floor((plan.durationMs - 800) / INTERVAL_MS) + 1
  return Parameter.options.map((parameter) => {
    const check: ParameterCheck = {
      parameter,
      status: 'in_window',
      reason: null,
      coveragePct: 100,
      outsidePct: 0,
      ticksExpected: expected,
      ticksValid: expected,
      conflictCount: 0,
      longestGapMs: 0,
      excursionCount: 0,
      longestExcursionMs: 0,
      worstDeviationPct: null,
    }
    if (!plan.measured.includes(parameter)) {
      return {
        ...check,
        status: 'not_in_scope',
        coveragePct: null,
        outsidePct: null,
        ticksExpected: 0,
        ticksValid: 0,
      }
    }
    if (parameter !== plan.subject) return check
    if (plan.excursionMs > 0) {
      return {
        ...check,
        status: 'out_of_window',
        excursionCount: 1,
        outsidePct: outsidePct(plan, expected),
        longestExcursionMs: plan.excursionMs,
        worstDeviationPct: EXCURSION_DEPTH_PCT,
      }
    }
    if (!plan.reason) return check
    const lost: Record<NotVerifiableReason, number> = {
      sampling_too_slow: 0,
      samples_after_end: 0,
      telemetry_gap: 10,
      conflicting_samples: 2,
      insufficient_coverage: 14,
      no_window_defined: 0,
    }
    const valid = expected - lost[plan.reason]
    return {
      ...check,
      status: 'not_verifiable',
      reason: plan.reason,
      ticksValid: valid,
      coveragePct: round((valid / expected) * 100),
      conflictCount: plan.reason === 'conflicting_samples' ? 2 : 0,
      longestGapMs: plan.reason === 'telemetry_gap' ? 500 : 0,
    }
  })
}

function makeExcursions(plan: Plan): Excursion[] {
  if (plan.excursionMs === 0) return []
  const { min, max } = windowFor(plan.subject, 'steady')
  return [
    {
      parameter: plan.subject,
      state: 'steady',
      startMs: EXCURSION_START_MS,
      endMs: EXCURSION_START_MS + plan.excursionMs,
      direction: 'above',
      extreme: round(max + ((max - min) * EXCURSION_DEPTH_PCT) / 100),
      limit: max,
    },
  ]
}

function makeEvidence(plan: Plan, hasVideo: boolean, offsetMs: number | null): WeldDetail['evidence'] {
  const adaptive = plan.cell.sourceClass === 'adaptive_robot'
  return [
    plan.rawAvailable
      ? { item: 'telemetry', state: 'present', detail: 'Raw samples are stored for this weld.' }
      : { item: 'telemetry', state: 'expired', detail: 'Raw samples passed their retention period.' },
    adaptive
      ? { item: 'state_timeline', state: 'present', detail: 'The controller reported its state.' }
      : { item: 'state_timeline', state: 'absent', detail: 'This source reports no state timeline.' },
    hasVideo
      ? { item: 'video', state: 'present', detail: 'A synthetic weld-pool clip is attached.' }
      : { item: 'video', state: 'absent', detail: 'No clip arrived with this record.' },
    hasVideo && offsetMs !== null
      ? { item: 'clock_alignment', state: 'estimated', detail: `The measured offset is ${offsetMs} ms.` }
      : { item: 'clock_alignment', state: 'absent', detail: 'The camera offset is unknown.' },
    { item: 'procedure', state: 'present', detail: 'The procedure revision and its windows are on file.' },
    { item: 'operator', state: 'present', detail: 'An operator is named on the record.' },
    adaptive
      ? { item: 'travel_speed', state: 'present', detail: 'Travel speed was recorded.' }
      : { item: 'travel_speed', state: 'absent', detail: 'This source does not measure travel speed.' },
  ]
}

function makeWeld(tenantNo: number, index: number, cells: readonly CellRef[]): MockWeld {
  const plan = makePlan(index, cells)
  const uid = mockUid(tenantNo, index)
  const startedMs = NEWEST_START_MS - index * WELD_SPACING_MS
  const startedAt = new Date(startedMs).toISOString()
  const computedAt = new Date(startedMs + 60_000).toISOString()
  const procedure = at(PROCEDURES, index)
  const hasVideo = plan.cell.sourceClass !== 'sensor_package' && index % 5 !== 0
  const offsetMs = hasVideo ? at([40, null, 140], index) : null
  const revised = index % 17 === 3
  const spans = stateSpans(plan)

  const reviews: Review[] =
    index % 4 === 1
      ? [
          {
            revision: 1,
            evaluationNo: 1,
            decision: at<ReviewDecision>(['inspect', 'accept', 'needs_data'], index),
            note: 'Synthetic review note.',
            reviewer: USER_NAMES.qa,
            createdAt: new Date(startedMs + 3_600_000).toISOString(),
          },
        ]
      : []

  // D9: a state without a window is what makes the subject not verifiable.
  const windows = (['steady', 'tack', 'gap'] as const)
    .filter((state) => spans !== null || state === 'steady')
    .flatMap((state) => plan.measured.map((parameter) => windowFor(parameter, state)))
    .filter(
      (window) =>
        !(plan.reason === 'no_window_defined' && window.state === 'gap' && window.parameter === plan.subject),
    )

  const evaluationHistory = [
    ...(revised
      ? [{ evaluationNo: 1, ruleVersion: RULE_VERSION, status: 'not_verifiable', computedAt }]
      : []),
    { evaluationNo: revised ? 2 : 1, ruleVersion: RULE_VERSION, status: plan.status, computedAt },
  ]
  const latest = reviews.at(-1)
  const evaluationNo = revised ? 2 : 1

  const detail = WeldDetail.parse({
    uid,
    // The first weld carries the number of the showcase record.
    weldNo:
      tenantNo === 1 && index === 0 ? 'W-990001' : `W-${tenantNo}${String(1000 - index).padStart(4, '0')}`,
    startedAt,
    durationMs: plan.durationMs,
    cell: plan.cell,
    procedure,
    job: `JOB-${400 + Math.floor(index / 12)}`,
    part: `Part ${1 + (index % 9)}`,
    joint: `J${1 + (index % 4)}`,
    pass: 1 + (index % 3),
    status: plan.status,
    scope: plan.measured.length === Parameter.options.length ? 'full' : 'partial',
    flagged: plan.status === 'out_of_window' ? [plan.subject] : [],
    notVerifiable: plan.reason ? [{ parameter: plan.subject, reason: plan.reason }] : [],
    longestExcursionMs: plan.excursionMs,
    worstDeviationPct: plan.excursionMs > 0 ? EXCURSION_DEPTH_PCT : null,
    severity: severityLevel((plan.excursionMs * EXCURSION_DEPTH_PCT) / 100),
    maxOutsidePct: outsidePct(plan, Math.floor((plan.durationMs - 800) / INTERVAL_MS) + 1),
    hasVideo,
    rawAvailable: plan.rawAvailable,
    revisedAfterLateData: revised,
    review: latest
      ? {
          decision: latest.decision,
          reviewer: latest.reviewer,
          createdAt: latest.createdAt,
          // AC4.5: a decision on an earlier evaluation no longer covers the weld.
          outdated: latest.evaluationNo < evaluationNo,
        }
      : null,
    operator: `Operator ${1 + (index % 5)}`,
    softwareVersion: 'synthetic-1.0',
    wireBatch: wireBatchOf(tenantNo, index),
    sampleIntervalMs: INTERVAL_MS,
    evaluation: {
      evaluationNo,
      ruleVersion: RULE_VERSION,
      thresholds: THRESHOLDS,
      computedAt,
      // A stand-in: the mock does not hash its samples.
      samplesSha256: (tenantNo * 100_000 + index).toString(16).padStart(64, '0'),
    },
    evaluationHistory,
    windows,
    checks: makeChecks(plan),
    excursions: makeExcursions(plan),
    unverifiedSpans: makeUnverifiedSpans(plan),
    stateSpans: spans,
    evidence: makeEvidence(plan, hasVideo, offsetMs),
    video: hasVideo ? { url: '/media/showcase-pool.mp4', offsetMs } : null,
    reviews,
  })

  const audit = reviews.map((review) =>
    AuditEvent.parse({ actor: review.reviewer, role: 'qa', action: 'review.created', at: review.createdAt }),
  )
  return { detail, signals: makeSignals(uid, evaluationNo, plan, spans), audit }
}

function makeTenant(tenantNo: number, cells: CellRef[], count: number): MockTenant {
  const slug = tenantNo === 1 ? 'northline' : 'harbour'
  const option = DEMO_OPTIONS.tenants.find((tenant) => tenant.slug === slug)
  if (!option) throw new Error(`mock dataset: unknown tenant ${slug}`)
  const welds = Array.from({ length: count }, (_, index) => makeWeld(tenantNo, index, cells))
  return {
    ...option,
    timeZone: TIME_ZONES[slug] ?? 'UTC',
    cells,
    procedures: PROCEDURES,
    welds: new Map(welds.map((weld) => [weld.detail.uid, weld])),
  }
}

export function createDataset(): MockDataset {
  const tenants = [makeTenant(1, CELLS, WELD_COUNT), makeTenant(2, OTHER_CELLS, OTHER_TENANT_WELD_COUNT)]
  return new Map(tenants.map((tenant) => [tenant.slug, tenant]))
}
