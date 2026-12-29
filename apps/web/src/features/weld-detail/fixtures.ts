import {
  PARAMETER_UNIT,
  Signals,
  WeldDetail,
  type EvidenceEntry,
  type EvidenceItem,
  type EvidenceState,
  type Parameter,
  type ParameterCheck,
  type ProcessWindow,
  type StateSpan,
  type WeldState,
} from '@weld/contracts'

/** Synthetic records for tests and previews, parsed by the contract when the module loads. */

const DURATION_MS = 12_000
const INTERVAL_MS = 50
const BUCKET_MS = 100

const uid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`

const WINDOW_LIMITS: Record<Parameter, Record<WeldState, [number, number]>> = {
  current: { steady: [205, 235], tack: [225, 260], gap: [185, 215] },
  voltage: { steady: [22, 26], tack: [23, 27], gap: [20, 24] },
  wire_feed_speed: { steady: [7, 9], tack: [8, 10], gap: [6, 8] },
  travel_speed: { steady: [5, 7], tack: [5, 7], gap: [3, 5] },
}

const windows: ProcessWindow[] = Object.entries(WINDOW_LIMITS).flatMap(([parameter, states]) =>
  Object.entries(states).map(([state, [min, max]]) => ({
    state: state as WeldState,
    parameter: parameter as Parameter,
    min,
    max,
  })),
)

const stateSpans: StateSpan[] = [
  { state: 'steady', startMs: 0, endMs: 3950 },
  { state: 'tack', startMs: 4000, endMs: 4950 },
  { state: 'steady', startMs: 5000, endMs: 7950 },
  { state: 'gap', startMs: 8000, endMs: 9950 },
  { state: 'steady', startMs: 10_000, endMs: DURATION_MS },
]

function check(parameter: Parameter, over: Partial<ParameterCheck> = {}): ParameterCheck {
  return {
    parameter,
    status: 'in_window',
    reason: null,
    coveragePct: 100,
    outsidePct: 0,
    ticksExpected: 225,
    ticksValid: 225,
    conflictCount: 0,
    longestGapMs: 0,
    excursionCount: 0,
    longestExcursionMs: 0,
    worstDeviationPct: null,
    ...over,
  }
}

const notMeasured = (parameter: Parameter): ParameterCheck =>
  check(parameter, {
    status: 'not_in_scope',
    coveragePct: null,
    outsidePct: null,
    ticksExpected: 0,
    ticksValid: 0,
  })

const evidenceEntry = (item: EvidenceItem, state: EvidenceState, detail: string): EvidenceEntry => ({
  item,
  state,
  detail,
})

const evidence: EvidenceEntry[] = [
  evidenceEntry('telemetry', 'present', 'Samples are stored at 20 Hz.'),
  evidenceEntry('state_timeline', 'present', 'The controller reported its states.'),
  evidenceEntry('video', 'present', 'A synthetic clip is attached.'),
  evidenceEntry('clock_alignment', 'present', 'The camera offset was measured at 40 ms.'),
  evidenceEntry('procedure', 'present', 'Windows of the procedure revision were applied.'),
  evidenceEntry('operator', 'absent', 'No operator was recorded.'),
  evidenceEntry('travel_speed', 'estimated', 'Derived from the programmed path.'),
]

const base: WeldDetail = {
  uid: uid(1),
  weldNo: 'W-000101',
  startedAt: '2026-12-28T14:05:00Z',
  durationMs: DURATION_MS,
  cell: { id: 1, name: 'Cell 1', site: 'Synthetic site', sourceClass: 'adaptive_robot' },
  procedure: { id: 1, code: 'WPS-SYN-01', revision: 2, process: 'GMAW' },
  job: 'JOB-SYN-7',
  part: 'PART-12',
  joint: 'J-3',
  pass: 1,
  status: 'in_window',
  scope: 'full',
  flagged: [],
  notVerifiable: [],
  longestExcursionMs: 0,
  maxOutsidePct: 0,
  worstDeviationPct: null,
  severity: null,
  hasVideo: false,
  rawAvailable: true,
  revisedAfterLateData: false,
  review: null,
  operator: 'Demo Operator',
  softwareVersion: 'synthetic-1.0',
  wireBatch: 'WB-7702',
  sampleIntervalMs: INTERVAL_MS,
  evaluation: {
    evaluationNo: 1,
    ruleVersion: '2026.1',
    thresholds: {
      arcStartExcludeMs: 500,
      arcEndExcludeMs: 300,
      minExcursionMs: 200,
      minCoveragePct: 95,
      maxOutsidePct: 5,
    },
    samplesSha256: '9f2c4e7a1b8d3056c4a9e1f7b2d8406a5c3e9b1d7f04a26e8c5b90d13a7e4f62',
    computedAt: '2026-12-28T14:06:00Z',
  },
  evaluationHistory: [
    { evaluationNo: 1, ruleVersion: '2026.1', status: 'in_window', computedAt: '2026-12-28T14:06:00Z' },
  ],
  windows,
  checks: [check('current'), check('voltage'), check('wire_feed_speed'), check('travel_speed')],
  excursions: [],
  unverifiedSpans: [],
  stateSpans,
  evidence,
  video: null,
  reviews: [],
}

type SeriesShape = {
  /** Replaces the value of the bucket that starts at `t`; null leaves the bucket empty. */
  override?: (t: number, parameter: Parameter) => number | null | undefined
}

function makeSignals(
  weldUid: string,
  parameters: Parameter[],
  spans: StateSpan[] | null,
  { override }: SeriesShape = {},
): Signals {
  const t = Array.from({ length: DURATION_MS / BUCKET_MS }, (_, index) => index * BUCKET_MS)
  return Signals.parse({
    weldUid,
    evaluationNo: 1,
    sampleIntervalMs: INTERVAL_MS,
    bucketMs: BUCKET_MS,
    series: parameters.map((parameter) => {
      const values = t.map((start) => {
        const replaced = override?.(start, parameter)
        if (replaced !== undefined) return replaced
        const state = spans?.findLast((span) => span.startMs <= start)?.state ?? 'steady'
        const [low, high] = WINDOW_LIMITS[parameter][state]
        return (low + high) / 2 + Math.sin(start / 400) * (high - low) * 0.1
      })
      return { parameter, unit: PARAMETER_UNIT[parameter], t, min: values, max: values }
    }),
  })
}

const allParameters: Parameter[] = ['current', 'voltage', 'wire_feed_speed', 'travel_speed']

export type Fixture = { detail: WeldDetail; signals: Signals }

/** Current drops below its window while steady; one bucket of voltage spikes without counting. */
const outOfWindowSignals = makeSignals(uid(1), allParameters, stateSpans, {
  override: (t, parameter) => {
    if (parameter === 'current' && t >= 6000 && t <= 7500) return t === 6500 ? 181 : 190
    return undefined
  },
})

export const outOfWindow: Fixture = {
  detail: WeldDetail.parse({
    ...base,
    status: 'out_of_window',
    flagged: ['current'],
    longestExcursionMs: 1500,
    maxOutsidePct: 13.8,
    worstDeviationPct: 80,
    severity: 'high',
    hasVideo: true,
    video: { url: '/media/showcase-pool.mp4', offsetMs: 40 },
    checks: [
      check('current', {
        status: 'out_of_window',
        excursionCount: 1,
        longestExcursionMs: 1500,
        outsidePct: 13.8,
        worstDeviationPct: 80,
      }),
      check('voltage'),
      check('wire_feed_speed'),
      check('travel_speed'),
    ],
    excursions: [
      {
        parameter: 'current',
        state: 'steady',
        startMs: 6000,
        endMs: 7500,
        direction: 'below',
        extreme: 181,
        limit: 205,
      },
    ],
    evaluationHistory: [
      { evaluationNo: 1, ruleVersion: '2026.1', status: 'out_of_window', computedAt: '2026-12-28T14:06:00Z' },
    ],
  }),
  signals: {
    ...outOfWindowSignals,
    series: outOfWindowSignals.series.map((series) =>
      series.parameter === 'voltage'
        ? { ...series, max: series.max.map((value, index) => (series.t[index] === 2000 ? 31 : value)) }
        : series,
    ),
  },
}

export const notVerifiable: Fixture = {
  detail: WeldDetail.parse({
    ...base,
    uid: uid(2),
    weldNo: 'W-000102',
    status: 'not_verifiable',
    notVerifiable: [{ parameter: 'voltage', reason: 'telemetry_gap' }],
    checks: [
      check('current'),
      check('voltage', {
        status: 'not_verifiable',
        reason: 'telemetry_gap',
        coveragePct: 94.7,
        ticksValid: 213,
        longestGapMs: 600,
      }),
      check('wire_feed_speed'),
      check('travel_speed'),
    ],
    unverifiedSpans: [
      { parameter: 'voltage', startMs: 3000, endMs: 3550, reason: 'telemetry_gap' },
      // A single tick: it must still be visible on the chart.
      { parameter: 'voltage', startMs: 9000, endMs: 9000, reason: 'conflicting_samples' },
    ],
  }),
  signals: makeSignals(uid(2), allParameters, stateSpans, {
    override: (t, parameter) => (parameter === 'voltage' && t >= 3000 && t < 3600 ? null : undefined),
  }),
}

export const partialScope: Fixture = {
  detail: WeldDetail.parse({
    ...base,
    uid: uid(3),
    weldNo: 'W-000103',
    cell: { id: 3, name: 'Cell 3', site: 'Synthetic site', sourceClass: 'sensor_package' },
    scope: 'partial',
    checks: [check('current'), check('voltage'), notMeasured('wire_feed_speed'), notMeasured('travel_speed')],
    stateSpans: null,
    evidence: [
      evidenceEntry('state_timeline', 'absent', 'No controller states came with this record.'),
      evidenceEntry('video', 'absent', 'This source records no clip.'),
    ],
  }),
  signals: makeSignals(uid(3), ['current', 'voltage'], null),
}

export const expiredRaw: Fixture = {
  detail: WeldDetail.parse({
    ...base,
    uid: uid(4),
    weldNo: 'W-000104',
    rawAvailable: false,
    evidence: [evidenceEntry('telemetry', 'expired', 'Raw samples passed their retention period.')],
  }),
  signals: makeSignals(uid(4), [], stateSpans),
}

export const revised: Fixture = {
  detail: WeldDetail.parse({
    ...base,
    uid: uid(5),
    weldNo: 'W-000105',
    revisedAfterLateData: true,
    evaluation: { ...base.evaluation, evaluationNo: 2, computedAt: '2026-12-28T15:00:00Z' },
    evaluationHistory: [
      {
        evaluationNo: 1,
        ruleVersion: '2026.1',
        status: 'not_verifiable',
        computedAt: '2026-12-28T14:06:00Z',
      },
      { evaluationNo: 2, ruleVersion: '2026.1', status: 'in_window', computedAt: '2026-12-28T15:00:00Z' },
    ],
    reviews: [
      {
        revision: 1,
        evaluationNo: 1,
        decision: 'needs_data',
        note: 'Waiting for the late telemetry.',
        reviewer: 'Demo Engineer',
        createdAt: '2026-12-28T14:20:00Z',
      },
      {
        revision: 2,
        evaluationNo: 2,
        decision: 'accept',
        note: '',
        reviewer: 'Demo Engineer',
        createdAt: '2026-12-28T15:10:00Z',
      },
    ],
  }),
  signals: { ...makeSignals(uid(5), allParameters, stateSpans), evaluationNo: 2 },
}

/** D8a: short bursts outside the window, none long enough to be an excursion on its own. */
export const shareOutside: Fixture = {
  detail: WeldDetail.parse({
    ...base,
    uid: uid(6),
    weldNo: 'W-000106',
    status: 'out_of_window',
    maxOutsidePct: 12,
    flagged: ['current'],
    checks: [
      check('current', { status: 'out_of_window', outsidePct: 12 }),
      check('voltage'),
      check('wire_feed_speed'),
      check('travel_speed'),
    ],
  }),
  signals: makeSignals(uid(6), allParameters, stateSpans, {
    override: (t, parameter) => (parameter === 'current' && t % 800 === 0 ? 240 : undefined),
  }),
}
