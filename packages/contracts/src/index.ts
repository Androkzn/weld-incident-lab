import { z } from 'zod'

/**
 * Shared API contract for Weld Review.
 *
 * apps/api validates requests and responses against these schemas and apps/web takes its types
 * from them, so the two cannot drift. Terms are defined in docs/spec.md, section 3.
 */

// ---------- Vocabulary ----------

export const Role = z.enum(['qa', 'manager', 'auditor'])
export type Role = z.infer<typeof Role>

/** Status of a whole weld (spec D10). */
export const CheckStatus = z.enum(['out_of_window', 'not_verifiable', 'in_window'])
export type CheckStatus = z.infer<typeof CheckStatus>

/** Status of one parameter of a weld (spec D9). */
export const ParameterStatus = z.enum(['out_of_window', 'not_verifiable', 'in_window', 'not_in_scope'])
export type ParameterStatus = z.infer<typeof ParameterStatus>

export const Parameter = z.enum(['current', 'voltage', 'wire_feed_speed', 'travel_speed'])
export type Parameter = z.infer<typeof Parameter>

export const PARAMETER_UNIT: Record<Parameter, string> = {
  current: 'A',
  voltage: 'V',
  wire_feed_speed: 'm/min',
  travel_speed: 'mm/s',
}

export const WeldState = z.enum(['steady', 'tack', 'gap'])
export type WeldState = z.infer<typeof WeldState>

export const SourceClass = z.enum(['adaptive_robot', 'pipe_cobot', 'sensor_package'])
export type SourceClass = z.infer<typeof SourceClass>

/** Why a parameter could not be verified, in priority order (spec D9). */
export const NotVerifiableReason = z.enum([
  'sampling_too_slow',
  'samples_after_end',
  'no_window_defined',
  'conflicting_samples',
  'telemetry_gap',
  'insufficient_coverage',
])
export type NotVerifiableReason = z.infer<typeof NotVerifiableReason>

export const CheckScope = z.enum(['full', 'partial'])
export type CheckScope = z.infer<typeof CheckScope>

export const EvidenceItem = z.enum([
  'telemetry',
  'state_timeline',
  'video',
  'clock_alignment',
  'procedure',
  'operator',
  'travel_speed',
])
export type EvidenceItem = z.infer<typeof EvidenceItem>

export const EvidenceState = z.enum(['present', 'estimated', 'absent', 'expired'])
export type EvidenceState = z.infer<typeof EvidenceState>

export const ReviewDecision = z.enum(['inspect', 'accept', 'needs_data'])
export type ReviewDecision = z.infer<typeof ReviewDecision>

export const ReviewFilter = z.enum(['unreviewed', 'reviewed'])
export type ReviewFilter = z.infer<typeof ReviewFilter>

const IsoDateTime = z.iso.datetime({ offset: true })

// ---------- Errors ----------

export const ApiError = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    requestId: z.string(),
  }),
})
export type ApiError = z.infer<typeof ApiError>

// ---------- Session ----------

export const DemoSessionRequest = z.object({
  /** Made up by the browser and kept in its tab, so that a visitor stays one person when the role changes. */
  visitor: z.uuid().optional(),
  tenant: z.string().min(1).max(64),
  role: Role,
})
export type DemoSessionRequest = z.infer<typeof DemoSessionRequest>

export const User = z.object({
  name: z.string(),
  role: Role,
  tenant: z.object({
    slug: z.string(),
    name: z.string(),
    /** IANA name. Days and times are shown in the shop's zone, not the viewer's. */
    timeZone: z.string(),
  }),
})
export type User = z.infer<typeof User>

export const Session = z.object({
  accessToken: z.string(),
  expiresAt: IsoDateTime,
  user: User,
})
export type Session = z.infer<typeof Session>

/** Tenants and roles offered on the demo sign-in screen. */
export const DemoOptions = z.object({
  tenants: z.array(z.object({ slug: z.string(), name: z.string() })),
  roles: z.array(Role),
})
export type DemoOptions = z.infer<typeof DemoOptions>

/** What the demo holds, tenant by tenant. For the first page, so it needs no token. */
export const DemoDataset = z.object({
  tenants: z.array(
    z.object({
      slug: z.string(),
      cells: z.int().nonnegative(),
      /** Closed weld records. */
      welds: z.int().nonnegative(),
      /** Of these, out of window or not verifiable. */
      flagged: z.int().nonnegative(),
    }),
  ),
  /** Over all tenants, from the planner's statistics: counting them would read millions of rows. */
  samples: z.int().nonnegative(),
})
export type DemoDataset = z.infer<typeof DemoDataset>

// ---------- Reference data for filters ----------

export const CellRef = z.object({
  id: z.number().int(),
  name: z.string(),
  site: z.string(),
  sourceClass: SourceClass,
})
export type CellRef = z.infer<typeof CellRef>

export const WpsRef = z.object({
  id: z.number().int(),
  code: z.string(),
  revision: z.number().int(),
  process: z.string(),
})
export type WpsRef = z.infer<typeof WpsRef>

export const FilterOptions = z.object({
  cells: z.array(CellRef),
  procedures: z.array(WpsRef),
  softwareVersions: z.array(z.string()),
  /** Batches of welding wire, the most recently used first. */
  wireBatches: z.array(z.string()),
  /** Start time of the oldest and newest weld of this tenant; null when there are none. */
  range: z.object({ from: IsoDateTime.nullable(), to: IsoDateTime.nullable() }),
  lastIngestedAt: IsoDateTime.nullable(),
})
export type FilterOptions = z.infer<typeof FilterOptions>

// ---------- Review queue ----------

/** A list in a query string: `a,b` or a repeated parameter. */
function queryList<T extends z.ZodType>(item: T) {
  return z.preprocess((value) => (typeof value === 'string' ? value.split(',') : value), z.array(item).max(8))
}

/** What a check found: a parameter that left its window, or the reason why one could not be verified. */
export const Finding = z.enum([...Parameter.options, ...NotVerifiableReason.options])
export type Finding = z.infer<typeof Finding>

/** The two results a person has to look at. */
export const FlaggedStatus = CheckStatus.extract(['out_of_window', 'not_verifiable'])
export type FlaggedStatus = z.infer<typeof FlaggedStatus>

export const WeldListQuery = z.object({
  status: queryList(CheckStatus).optional(),
  cellId: z.coerce.number().int().optional(),
  wpsId: z.coerce.number().int().optional(),
  /** Exact controller software version. */
  software: z.string().trim().min(1).max(64).optional(),
  /** Exact batch number of the welding wire. */
  wire: z.string().trim().min(1).max(32).optional(),
  /** Welds with at least one of these findings on their current evaluation. */
  finding: queryList(Finding).optional(),
  from: IsoDateTime.optional(),
  to: IsoDateTime.optional(),
  review: ReviewFilter.optional(),
  /** `true` or `false`. Not z.coerce.boolean(): that reads the string "false" as true. */
  hasVideo: z.stringbool().optional(),
  /** `partial`: the source does not measure every parameter. */
  scope: CheckScope.optional(),
  /** `false`: welds that are not linked to a procedure. */
  procedureLinked: z.stringbool().optional(),
  /** Exact weld number or job number. */
  find: z.string().trim().min(1).max(64).optional(),
  cursor: z.string().max(256).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
})
export type WeldListQuery = z.infer<typeof WeldListQuery>

export const ReviewSummary = z.object({
  decision: ReviewDecision,
  reviewer: z.string(),
  createdAt: IsoDateTime,
  /** True when the record was evaluated again after this decision: the weld needs a new one (AC4.5). */
  outdated: z.boolean(),
})
export type ReviewSummary = z.infer<typeof ReviewSummary>

/** How far a weld out of window left its limits, in three steps (D8b). Not how bad the weld is. */
export const SeverityLevel = z.enum(['high', 'medium', 'low'])
export type SeverityLevel = z.infer<typeof SeverityLevel>

/** Welds out of window in each step of severity. */
export const SeverityCounts = z.object({
  high: z.number().int(),
  medium: z.number().int(),
  low: z.number().int(),
})
export type SeverityCounts = z.infer<typeof SeverityCounts>

/**
 * From which severity (D8b) a weld is called high or medium. The unit is milliseconds at a full window width
 * past the limit: 400 is 0.4 s at one width, or 0.8 s at half of it. Starting values for a welding engineer to set
 * (spec section 6). They name a step and change no order.
 */
export const SEVERITY_STEPS = { high: 400, medium: 150 } as const

export function severityLevel(severity: number): SeverityLevel | null {
  if (severity <= 0) return null
  if (severity >= SEVERITY_STEPS.high) return 'high'
  return severity >= SEVERITY_STEPS.medium ? 'medium' : 'low'
}

/** The step of the weld in the middle when all are lined up by severity. Null when none is counted. */
export function typicalSeverity({ high, medium, low }: SeverityCounts): SeverityLevel | null {
  const middle = (high + medium + low) / 2
  if (middle === 0) return null
  if (high >= middle) return 'high'
  return high + medium >= middle ? 'medium' : 'low'
}

export const WeldListItem = z.object({
  uid: z.uuid(),
  weldNo: z.string(),
  startedAt: IsoDateTime,
  durationMs: z.number().int(),
  cell: CellRef,
  procedure: WpsRef.nullable(),
  job: z.string(),
  part: z.string(),
  joint: z.string(),
  pass: z.number().int(),
  status: CheckStatus,
  scope: CheckScope,
  /** Parameters with an excursion. Empty unless status is out_of_window. */
  flagged: z.array(Parameter),
  /** Parameters that could not be verified, each with its reason. */
  notVerifiable: z.array(z.object({ parameter: Parameter, reason: NotVerifiableReason })),
  longestExcursionMs: z.number().int(),
  /** Largest share of valid ticks outside the window over the checked parameters, in percent. */
  maxOutsidePct: z.number(),
  /** Furthest reading of an excursion past its limit, in percent of the window width. Null without one. */
  worstDeviationPct: z.number().nullable(),
  /** Null unless status is out_of_window: missing readings have no severity. */
  severity: SeverityLevel.nullable(),
  hasVideo: z.boolean(),
  rawAvailable: z.boolean(),
  revisedAfterLateData: z.boolean(),
  review: ReviewSummary.nullable(),
})
export type WeldListItem = z.infer<typeof WeldListItem>

export const WeldListPage = z.object({
  items: z.array(WeldListItem),
  /** Opaque. Null on the last page. */
  nextCursor: z.string().nullable(),
})
export type WeldListPage = z.infer<typeof WeldListPage>

export const SummaryQuery = z.object({
  from: IsoDateTime.optional(),
  to: IsoDateTime.optional(),
})
export type SummaryQuery = z.infer<typeof SummaryQuery>

const StatusCounts = z.object({
  out_of_window: z.number().int(),
  not_verifiable: z.number().int(),
  in_window: z.number().int(),
})

export const Summary = z.object({
  from: IsoDateTime.nullable(),
  to: IsoDateTime.nullable(),
  totals: StatusCounts,
  /** Welds that are out of window or not verifiable and have no decision on their current evaluation. */
  awaitingReview: z.number().int(),
  /** Welds whose source does not measure every checked parameter. */
  partialScope: z.number().int(),
  byCell: z.array(z.object({ cell: CellRef, counts: StatusCounts })),
  byProcedure: z.array(z.object({ procedure: WpsRef.nullable(), counts: StatusCounts })),
  /** Calendar days in the tenant's time zone. */
  byDay: z.array(z.object({ date: z.iso.date(), counts: StatusCounts })),
})
export type Summary = z.infer<typeof Summary>

/** The counts above the review queue, for the same period. Far cheaper than the summary: nothing is grouped. */
export const Totals = Summary.pick({ totals: true, awaitingReview: true })
export type Totals = z.infer<typeof Totals>

const PatternCounts = { flagged: z.number().int(), welds: z.number().int() }

const PatternFactorRef = z.discriminatedUnion('dimension', [
  z.object({ dimension: z.literal('software'), version: z.string() }),
  z.object({ dimension: z.literal('cell'), cell: CellRef }),
  z.object({ dimension: z.literal('procedure'), procedure: WpsRef }),
  z.object({ dimension: z.literal('wire'), batch: z.string() }),
])

/** What was done about a cause that is closed. The note is the experience the next person starts from. */
export const PastFix = z.object({
  factor: PatternFactorRef,
  note: z.string(),
  closedBy: z.string(),
  closedAt: IsoDateTime,
})
export type PastFix = z.infer<typeof PastFix>

/** One thing flagged welds have in common (spec D13). A lead, not a proven cause. */
export const Pattern = z.object({
  status: FlaggedStatus,
  factor: PatternFactorRef,
  findings: z.array(Finding).min(1),
  ...PatternCounts,
  otherFlagged: z.number().int(),
  otherWelds: z.number().int(),
  /** Of the flagged welds. Null for not verifiable: what was not measured has no severity (D8b). */
  severity: SeverityCounts.nullable(),
  /** The cells behind it, the most flagged welds first. */
  cells: z.array(z.object({ cell: CellRef, ...PatternCounts })),
  /** Set when the same pattern was closed before and stands out again among the welds since (AC17.2). */
  returned: z.object({ note: z.string(), closedBy: z.string(), closedAt: IsoDateTime }).nullable(),
  /**
   * What this shop did about the same kind of pattern elsewhere: same status and dimension, another cell,
   * version, procedure or wire batch. Newest first, two at most (AC19.4).
   */
  fixedBefore: z.array(PastFix).max(2),
})
export type Pattern = z.infer<typeof Pattern>

/** A cause that was fixed. Its pattern is left out until the welds since then show it again. */
export const ClosedPattern = z.object({
  status: FlaggedStatus,
  factor: PatternFactorRef,
  note: z.string(),
  closedBy: z.string(),
  closedAt: IsoDateTime,
  /** Welds of the factor since then, and those of them with the same status, inside the period. */
  weldsSince: z.number().int(),
  flaggedSince: z.number().int(),
  /** True when the pattern stands out again. */
  hasReturned: z.boolean(),
})
export type ClosedPattern = z.infer<typeof ClosedPattern>

export const PatternReport = z.object({
  from: IsoDateTime.nullable(),
  to: IsoDateTime.nullable(),
  /** Flagged welds in the period, and how many of them belong to a pattern. */
  flagged: z.number().int(),
  covered: z.number().int(),
  /** In order of priority (D13): out of window first, then the most welds beyond the ordinary rate. */
  patterns: z.array(Pattern),
  /** What was counted for this answer: every one of these was compared with all other welds. */
  compared: z.object({
    welds: z.number().int(),
    cells: z.number().int(),
    versions: z.number().int(),
    procedures: z.number().int(),
    /** Batches of welding wire. */
    batches: z.number().int(),
  }),
  /** Newest closing first. */
  closed: z.array(ClosedPattern),
  /** Start of the newest weld that was compared; null when there are none. */
  newest: IsoDateTime.nullable(),
})
export type PatternReport = z.infer<typeof PatternReport>

/** Closes a pattern: the cause was found and fixed. It decides nothing about the welds themselves. */
export const ClosePattern = z.object({
  status: FlaggedStatus,
  factor: z.discriminatedUnion('dimension', [
    z.object({ dimension: z.literal('software'), value: z.string().trim().min(1).max(64) }),
    z.object({ dimension: z.literal('cell'), value: z.number().int() }),
    z.object({ dimension: z.literal('procedure'), value: z.number().int() }),
    z.object({ dimension: z.literal('wire'), value: z.string().trim().min(1).max(32) }),
  ]),
  /** `newest` of the report the person saw. Later welds are compared on their own. */
  seenUntil: IsoDateTime,
  note: z.string().trim().min(1).max(500),
  idempotencyKey: z.string().min(8).max(64),
})
export type ClosePattern = z.infer<typeof ClosePattern>

export const PatternClosed = z.object({ closed: z.literal(true) })
export type PatternClosed = z.infer<typeof PatternClosed>

// ---------- Early warnings ----------

/**
 * A signal whose margin to a limit shrinks steadily while its welds are still in window (spec D14). The
 * trend carried on, not a promise.
 */
export const EarlyWarning = z.object({
  cell: CellRef,
  parameter: Parameter,
  limit: z.enum(['upper', 'lower']),
  /**
   * Margin to that limit in percent of the window width: nine in ten welds of a day had at least this much.
   * Read from the straight line through the last 14 days, at its start and at its end.
   */
  marginBeforePct: z.number(),
  marginPct: z.number(),
  /** Days after the newest weld until it is used up, at the paces of the last 7 and 14 days. `from` is the earlier. */
  daysLeft: z.object({ from: z.number().int().nonnegative(), to: z.number().int().nonnegative() }),
  /** Welds behind the last 14 days. */
  welds: z.number().int(),
  /** Up to 28 calendar days in the tenant's time zone, oldest first. Days with too few welds are left out. */
  days: z.array(z.object({ date: z.iso.date(), marginPct: z.number(), welds: z.number().int() })),
  /** What this shop did before when this cell, or else another one, left its limits. Two at most. */
  fixedBefore: z.array(PastFix).max(2),
})
export type EarlyWarning = z.infer<typeof EarlyWarning>

export const EarlyWarnings = z.object({
  /** Start of the newest weld; null when there are none. The rule looks back from here. */
  newest: IsoDateTime.nullable(),
  /** Signals (one parameter of one cell) with enough welds to judge, and the welds of the last 14 days. */
  signals: z.number().int(),
  welds: z.number().int(),
  /** Fewest days left first. */
  warnings: z.array(EarlyWarning),
})
export type EarlyWarnings = z.infer<typeof EarlyWarnings>

// ---------- Playbook ----------

/** Which patterns an entry is for. Without a finding it is the general one of its dimension and status. */
const PlaybookKey = {
  dimension: z.enum(['cell', 'software', 'procedure', 'wire']),
  status: FlaggedStatus,
  finding: Finding.nullable(),
}

/**
 * What a person can write. `{name}` stands for the cell, version, procedure or wire batch and `{signals}` for
 * the signals that were found.
 */
const PlaybookText = {
  /** Where to look first. Null in an entry for one finding, which only adds steps before the general ones. */
  look: z.string().trim().min(1).max(300).nullable(),
  steps: z.array(z.string().trim().min(1).max(200)).min(1).max(6),
  /** A note to start from when closing. Null in an entry for one finding. */
  example: z.string().trim().min(1).max(300).nullable(),
}

/** What this shop does about a kind of pattern (spec D15). Every shop has its own. */
export const PlaybookEntry = z.object({
  ...PlaybookKey,
  ...PlaybookText,
  /** Null for the standard text a shop starts with. */
  edited: z.object({ by: z.string(), at: IsoDateTime }).nullable(),
})
export type PlaybookEntry = z.infer<typeof PlaybookEntry>

export const Playbook = z.object({ entries: z.array(PlaybookEntry) })
export type Playbook = z.infer<typeof Playbook>

/** Adds a revision; the ones before stay. General entries need `look` and `example`, the others have neither. */
export const EditPlaybook = z
  .object({ ...PlaybookKey, ...PlaybookText })
  .refine(
    ({ finding, look, example }) =>
      (look !== null) === (finding === null) && (example !== null) === (finding === null),
    { message: 'Only a general entry has a place to look and an example, and it needs both.' },
  )
export type EditPlaybook = z.infer<typeof EditPlaybook>

// ---------- Weld detail ----------

export const ProcessWindow = z.object({
  state: WeldState,
  parameter: Parameter,
  min: z.number(),
  max: z.number(),
})
export type ProcessWindow = z.infer<typeof ProcessWindow>

export const RuleThresholds = z.object({
  arcStartExcludeMs: z.number().int().nonnegative(),
  arcEndExcludeMs: z.number().int().nonnegative(),
  minExcursionMs: z.number().int().positive(),
  minCoveragePct: z.number().min(0).max(100),
  maxOutsidePct: z.number().min(0).max(100),
})
export type RuleThresholds = z.infer<typeof RuleThresholds>

export const ParameterCheck = z.object({
  parameter: Parameter,
  status: ParameterStatus,
  reason: NotVerifiableReason.nullable(),
  /** Valid ticks as a percentage of expected ticks. Null when the parameter is not in scope. */
  coveragePct: z.number().nullable(),
  /** Valid ticks outside the window as a percentage of valid ticks. Null when there are none. */
  outsidePct: z.number().nullable(),
  ticksExpected: z.number().int(),
  ticksValid: z.number().int(),
  conflictCount: z.number().int(),
  longestGapMs: z.number().int(),
  excursionCount: z.number().int(),
  longestExcursionMs: z.number().int(),
  /** Largest distance outside the window, as a percentage of the window width. Null without an excursion. */
  worstDeviationPct: z.number().nullable(),
})
export type ParameterCheck = z.infer<typeof ParameterCheck>

export const Excursion = z.object({
  parameter: Parameter,
  state: WeldState,
  startMs: z.number().int(),
  endMs: z.number().int(),
  direction: z.enum(['above', 'below']),
  extreme: z.number(),
  limit: z.number(),
})
export type Excursion = z.infer<typeof Excursion>

/** A stretch where the record cannot rule an excursion out. Times are the first and last tick. */
export const UnverifiedSpan = z.object({
  parameter: Parameter,
  startMs: z.number().int(),
  endMs: z.number().int(),
  reason: NotVerifiableReason.extract(['no_window_defined', 'conflicting_samples', 'telemetry_gap']),
})
export type UnverifiedSpan = z.infer<typeof UnverifiedSpan>

export const StateSpan = z.object({
  state: WeldState,
  startMs: z.number().int(),
  endMs: z.number().int(),
})
export type StateSpan = z.infer<typeof StateSpan>

export const EvidenceEntry = z.object({
  item: EvidenceItem,
  state: EvidenceState,
  /** One plain sentence saying what is there or why it is not. */
  detail: z.string(),
})
export type EvidenceEntry = z.infer<typeof EvidenceEntry>

export const Review = z.object({
  revision: z.number().int(),
  /** The evaluation the reviewer was looking at (AC4.5). */
  evaluationNo: z.number().int(),
  decision: ReviewDecision,
  note: z.string(),
  reviewer: z.string(),
  createdAt: IsoDateTime,
})
export type Review = z.infer<typeof Review>

export const WeldVideo = z.object({
  url: z.string(),
  /**
   * Measured camera-versus-telemetry offset, null when unknown. The clip starts this long after arc
   * start: weld time = clip time + offsetMs.
   */
  offsetMs: z.number().int().nullable(),
})
export type WeldVideo = z.infer<typeof WeldVideo>

export const WeldDetail = WeldListItem.extend({
  operator: z.string().nullable(),
  softwareVersion: z.string(),
  /** Batch number of the welding wire. Null when the source did not record it. */
  wireBatch: z.string().nullable(),
  sampleIntervalMs: z.number().int(),
  evaluation: z.object({
    evaluationNo: z.number().int(),
    ruleVersion: z.string(),
    thresholds: RuleThresholds,
    computedAt: IsoDateTime,
    /** SHA-256 of the raw samples as they were evaluated. Kept after the samples expire. */
    samplesSha256: z.string(),
  }),
  /** Every evaluation of this record, oldest first; the last entry is the current one (spec AC2.9, AC3.6). */
  evaluationHistory: z.array(
    z.object({
      evaluationNo: z.number().int(),
      ruleVersion: z.string(),
      status: CheckStatus,
      computedAt: IsoDateTime,
    }),
  ),
  /** The limits this evaluation used, copied at evaluation time (D12). */
  windows: z.array(ProcessWindow),
  checks: z.array(ParameterCheck),
  excursions: z.array(Excursion),
  unverifiedSpans: z.array(UnverifiedSpan),
  /** Null when the source reports no state timeline. */
  stateSpans: z.array(StateSpan).nullable(),
  evidence: z.array(EvidenceEntry),
  video: WeldVideo.nullable(),
  reviews: z.array(Review),
})
export type WeldDetail = z.infer<typeof WeldDetail>

// ---------- Signals ----------

export const SignalsQuery = z.object({
  /** Upper bound of points per series. Fewer samples than this are returned as recorded. */
  points: z.coerce.number().int().min(50).max(4000).default(800),
  /** Limits the series to a part of the weld, so zooming in brings back detail. */
  fromMs: z.coerce.number().int().min(0).optional(),
  toMs: z.coerce.number().int().min(1).optional(),
})
export type SignalsQuery = z.infer<typeof SignalsQuery>

export const SignalSeries = z.object({
  parameter: Parameter,
  unit: z.string(),
  /** Bucket start, ms from arc start. */
  t: z.array(z.number()),
  /** Lowest and highest reading in each bucket. Equal when the series is not downsampled. Null for an empty bucket. */
  min: z.array(z.number().nullable()),
  max: z.array(z.number().nullable()),
})
export type SignalSeries = z.infer<typeof SignalSeries>

export const Signals = z.object({
  weldUid: z.uuid(),
  /** The evaluation in force when the samples were read. A chart belongs to a result only if it is the same one. */
  evaluationNo: z.number().int(),
  sampleIntervalMs: z.number().int(),
  /** Width of one bucket. Null when samples are returned as recorded. */
  bucketMs: z.number().nullable(),
  series: z.array(SignalSeries),
})
export type Signals = z.infer<typeof Signals>

// ---------- Decisions ----------

export const CreateReview = z.object({
  decision: ReviewDecision,
  note: z.string().max(500).default(''),
  /** The evaluation on screen. If a newer one exists the server answers 409 stale_evaluation. */
  evaluationNo: z.number().int().positive(),
  idempotencyKey: z
    .string()
    .min(8)
    .max(128)
    .regex(/^[A-Za-z0-9._:-]+$/),
})
export type CreateReview = z.infer<typeof CreateReview>

// ---------- Evidence package ----------

export const AuditEvent = z.object({
  actor: z.string(),
  role: z.string(),
  action: z.string(),
  at: IsoDateTime,
})
export type AuditEvent = z.infer<typeof AuditEvent>

export const EvidencePackage = z.object({
  schemaVersion: z.literal('1'),
  /** Fixed statement of what this document is and is not (spec AC5.2). */
  statement: z.string(),
  generatedAt: IsoDateTime,
  generatedBy: z.string(),
  weld: WeldDetail,
  /**
   * Whether the raw samples still held match the digest taken at evaluation time. Null when they
   * have expired.
   */
  rawSamplesMatchDigest: z.boolean().nullable(),
  auditTrail: z.array(AuditEvent),
})
export type EvidencePackage = z.infer<typeof EvidencePackage>

/**
 * What the export downloads. `jws` is a compact JWS (ES256) whose payload is `document`; anyone can
 * verify it with the keys at /.well-known/jwks.json, long after the export.
 */
export const SignedEvidencePackage = z.object({ document: EvidencePackage, jws: z.string() })
export type SignedEvidencePackage = z.infer<typeof SignedEvidencePackage>

// ---------- Live checks ----------

/**
 * What a visitor can have the deployed system prove. The server sends a small weld through the real
 * ingestion into the real database, or records a real decision, looks at the outcome and rolls back.
 */
export const LiveCheckName = z.enum([
  'excursion',
  'repeated_data',
  'lost_data',
  'late_data',
  'contradictory_data',
  'repeated_decision',
  'outdated_decision',
])
export type LiveCheckName = z.infer<typeof LiveCheckName>

export const LiveCheck = z.object({
  name: LiveCheckName,
  passed: z.boolean(),
  /** What was observed: one sentence with its numbers. */
  observed: z.string(),
  /** Time on the server, the database included. */
  durationMs: z.number().nonnegative(),
})
export type LiveCheck = z.infer<typeof LiveCheck>

// ---------- Routes ----------

/** Path templates, shared so the client and server agree on spelling. */
export const ROUTES = {
  health: '/healthz',
  demoOptions: '/v1/auth/demo-options',
  demoSession: '/v1/auth/demo-session',
  demoDataset: '/v1/demo-dataset',
  me: '/v1/me',
  filters: '/v1/filters',
  summary: '/v1/summary',
  totals: '/v1/totals',
  patterns: '/v1/patterns',
  patternClosings: '/v1/patterns/closings',
  earlyWarnings: '/v1/early-warnings',
  playbook: '/v1/playbook',
  welds: '/v1/welds',
  weld: '/v1/welds/:uid',
  signals: '/v1/welds/:uid/signals',
  reviews: '/v1/welds/:uid/reviews',
  evidencePackage: '/v1/welds/:uid/evidence-package',
  liveCheck: '/v1/live-checks/:name',
} as const
