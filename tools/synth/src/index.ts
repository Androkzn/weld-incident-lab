import type {
  CheckStatus,
  Parameter,
  ProcessWindow,
  ReviewDecision,
  SourceClass,
  StateSpan,
} from '@weld/contracts'
import type { EvaluateInput, Rule, Sample } from '@weld/core'
import { createRandom } from './random.ts'
import type { Random } from './random.ts'
import { buildReferenceData } from './reference.ts'
import { buildReviews } from './reviews.ts'
import { EXPECTED_STATUS, SCENARIOS, buildScenarioSignals, drawScenario } from './scenarios.ts'
import {
  SHOWCASE_CELL,
  SHOWCASE_DURATION_MS,
  SHOWCASE_ENTRIES,
  SHOWCASE_PROCEDURE,
  SHOWCASE_TENANT,
  showcaseRecord,
} from './showcase.ts'
import { SAMPLE_INTERVAL_MS } from './signals.ts'
import { wireBatches, type WireBatchOf } from './wire.ts'

export { PLAYBOOKS } from './playbook.ts'
export { SCENARIO_SHARES } from './scenarios.ts'
export { PLANTED_BATCH } from './wire.ts'

/**
 * Deterministic synthetic weld records for seeding, tests and the cell simulator.
 * The same options give the same records on every machine: no clock and no Math.random.
 * Nothing here is production data, and every consumer says so where a person can see it.
 *
 * The exported names and types in this file are a frozen contract: the database seed, the API
 * tests and the simulator are built against them.
 */

export type SeedProfile = 'ci' | 'dev' | 'full'

/**
 * Each scenario reproduces one condition a real shop produces. The generator states the status it
 * intends, and a test checks that the evaluator in @weld/core reaches the same one.
 */
export type Scenario =
  /** Every measured parameter stays inside its window. */
  | 'clean'
  /** A parameter leaves its window for less than minExcursionMs: not an excursion (AC2.1). */
  | 'short_blip'
  /** A parameter leaves its window for longer than minExcursionMs (AC2.1). */
  | 'drift_excursion'
  /** The controller enters tack or gap; values move but stay inside that state's window (AC2.3). */
  | 'adaptive_switch'
  /** In tack or gap the value leaves that state's own window (AC2.3). */
  | 'adaptive_excursion'
  /** The uplink drops long enough to hide an excursion (AC2.4). */
  | 'telemetry_gap'
  /** Out-of-window readings interrupted by lost samples (AC2.10). */
  | 'gap_beside_deviation'
  /** An excursion in one place and a gap in another: still out of window (AC2.7). */
  | 'excursion_with_gap'
  /** Many single lost samples: coverage falls below minCoveragePct. */
  | 'low_coverage'
  /** A resent chunk disagrees with the first one (AC2.5). */
  | 'conflicting_samples'
  /** A chunk sent twice with identical content: no effect (AC7.1). */
  | 'duplicate_chunk'
  /** The record is not linked to a procedure revision (AC2.6). */
  | 'no_procedure'
  /** A chunk arrives after the record was closed and changes the result (AC7.2). */
  | 'late_data'

export type SourceClassRow = {
  code: SourceClass
  label: string
  parameters: Parameter[]
  hasStateTimeline: boolean
  hasVideo: boolean
  /** The public statement or reasoning this row rests on, in one sentence. */
  assumptionNote: string
}

/** Reference rows, addressed by natural keys so the loader can map them to database ids. */
export type ReferenceData = {
  sourceClasses: SourceClassRow[]
  /** `timeZone` is an IANA name. */
  tenants: { slug: string; name: string; timeZone: string }[]
  cells: { tenant: string; name: string; site: string; sourceClass: SourceClass }[]
  procedures: {
    tenant: string
    code: string
    revision: number
    process: string
    description: string
    windows: ProcessWindow[]
  }[]
}

export type GeneratedWeld = {
  /** Position in the generated sequence, oldest first. */
  index: number
  /** Tenant slug. */
  tenant: string
  /** Cell name, unique inside the tenant. */
  cell: string
  procedure: { code: string; revision: number } | null
  weldNo: string
  job: string
  part: string
  joint: string
  pass: number
  operator: string | null
  softwareVersion: string
  /** Batch number of the welding wire. Null when the cell does not record it. */
  wireBatch: string | null
  startedAt: Date
  durationMs: number
  sampleIntervalMs: number
  scenario: Scenario
  /** As received when the record was closed: may be unordered, repeated or incomplete. */
  samples: Sample[]
  /** Received after the record was closed. Merging them causes a second evaluation (AC7.2). */
  lateSamples: Sample[]
  /** Null when the source class reports no state timeline. */
  stateSpans: StateSpan[] | null
  video: { key: string; offsetMs: number | null } | null
  /** False when the record is older than the raw retention period: results stay, samples are not stored. */
  rawRetained: boolean
  /** Decisions already taken on this record, oldest first. */
  reviews: { decision: ReviewDecision; note: string; reviewer: string; at: Date }[]
  /** Status the generator intends from `samples` alone. */
  expectedStatusAtClose: CheckStatus
  /** Status it intends once `lateSamples` are merged. Equal to the one at close when there are none. */
  expectedStatus: CheckStatus
}

export type ProfilePlan = {
  welds: number
  /** Calendar days the records are spread over, ending at `now`. */
  days: number
  /** Records younger than this keep their raw samples. */
  rawRetentionDays: number
}

export type GenerateOptions = {
  profile: SeedProfile
  /** Any integer. The same seed gives the same records. */
  seed: number
  /** Reference instant. The newest record starts shortly before it. */
  now: Date
  /** Half-open slice of record indexes, so a load can run in parts. Default: every record. */
  range?: { from: number; to: number }
  /** False leaves out the planted wear (AC18.4), as in data loaded before it existed. Default: true. */
  wear?: boolean
}

/** Size of each profile. `full` satisfies AC8.1. */
export const PROFILE_PLAN: Record<SeedProfile, ProfilePlan> = {
  ci: { welds: 300, days: 45, rawRetentionDays: 30 },
  dev: { welds: 30_000, days: 180, rawRetentionDays: 30 },
  full: { welds: 210_000, days: 365, rawRetentionDays: 100 },
}

/** Arc time of a record, uniform between the two. `ci` is shorter so that tests stay fast. */
export const DURATION_RANGE_MS: Record<SeedProfile, { min: number; max: number }> = {
  ci: { min: 5_000, max: 9_000 },
  dev: { min: 8_000, max: 32_000 },
  full: { min: 8_000, max: 32_000 },
}

/** The hand-built records on top of the recorded weld, base first. They are in every profile. */
export const SHOWCASE: readonly { tenant: string; weldNo: string; demonstrates: string }[] =
  SHOWCASE_ENTRIES.map(({ weldNo, demonstrates }) => ({ tenant: SHOWCASE_TENANT, weldNo, demonstrates }))

const DAY_MS = 86_400_000
const MINUTE_MS = 60_000
/** Generated records end here; the showcase records fill the time after it. */
const SHOWCASE_LEAD_MS = 180 * MINUTE_MS
const SHOWCASE_SPACING_MS = 20 * MINUTE_MS
/** In `ci`, one record of each scenario is placed on purpose: chance alone would miss the rare ones. */
const CI_FORCED = { first: 100, stride: 12 }

/** Tenants, source classes, cells and procedures with their state windows. */
export function referenceData(): ReferenceData {
  return buildReferenceData()
}

function cellOf(reference: ReferenceData, tenant: string, name: string): ReferenceData['cells'][number] {
  const cell = reference.cells.find((row) => row.tenant === tenant && row.name === name)
  if (cell === undefined) {
    throw new Error(`unknown cell ${tenant}/${name}`)
  }
  return cell
}

function sourceClassOf(reference: ReferenceData, code: SourceClass): SourceClassRow {
  const row = reference.sourceClasses.find((candidate) => candidate.code === code)
  if (row === undefined) {
    throw new Error(`unknown source class ${code}`)
  }
  return row
}

function windowsOf(
  reference: ReferenceData,
  tenant: string,
  procedure: GeneratedWeld['procedure'],
): ProcessWindow[] {
  if (procedure === null) {
    return []
  }
  const found = reference.procedures.find(
    (row) => row.tenant === tenant && row.code === procedure.code && row.revision === procedure.revision,
  )
  if (found === undefined) {
    throw new Error(`unknown procedure ${tenant}/${procedure.code} rev ${procedure.revision}`)
  }
  return found.windows
}

/**
 * Builds the evaluator input for a record: the windows of its procedure and the parameters its
 * source class measures. Pass `weld.samples`, or those merged with `weld.lateSamples`.
 */
export function toEvaluateInput(
  weld: GeneratedWeld,
  reference: ReferenceData,
  samples: readonly Sample[],
  rule: Rule,
): EvaluateInput {
  const cell = cellOf(reference, weld.tenant, weld.cell)
  const source = sourceClassOf(reference, cell.sourceClass)
  return {
    durationMs: weld.durationMs,
    sampleIntervalMs: weld.sampleIntervalMs,
    samples,
    windows: windowsOf(reference, weld.tenant, weld.procedure),
    measured: source.parameters,
    hasStateTimeline: source.hasStateTimeline,
    stateSpans: weld.stateSpans,
    rule,
  }
}

type Context = GenerateOptions & { reference: ReferenceData; wireBatchOf: WireBatchOf }

/** Job, part and joint numbers: invented, only shaped like shop identifiers. */
function identity(random: Random) {
  return {
    job: `J-${random.int(2400, 2479)}`,
    part: `SP-${String(random.int(1, 900)).padStart(4, '0')}`,
    joint: `W${random.int(1, 12)}`,
    pass: random.int(1, 4),
  }
}

const SOFTWARE_VERSIONS: Record<SourceClass, string[]> = {
  adaptive_robot: ['4.2.0', '4.2.1'],
  pipe_cobot: ['2.8.3', '2.9.0'],
  sensor_package: ['1.4.2'],
}

/**
 * A cause hidden on purpose (D13): during the last part of the period the robots of the first shop, at two
 * sites, also run this version, and most of their wire feed deviations happen on it. No robot stands out by
 * itself. Only the version is chosen by the finding; the signals and results are those of any other weld.
 */
export const PLANTED_VERSION = '4.3.0'
const PLANTED = { tenant: 'northline', sourceClass: 'adaptive_robot', lastPart: 0.25 } as const
/** Share of the records, counted from the newest, among which the planted version can appear. */
export const PLANTED_LAST_PART = PLANTED.lastPart
const PLANTED_SHARE = { feedDeviates: 0.8, other: 0.15 }
/** Keeps these draws apart from those of the record, which stay as they were. */
const PLANTED_STREAM = 1_000_000_000

function softwareVersionOf(
  { profile, seed }: Context,
  index: number,
  cell: ReferenceData['cells'][number],
  { usualVersion, feedDeviates }: { usualVersion: string; feedDeviates: boolean },
): string {
  const isAffected =
    cell.tenant === PLANTED.tenant &&
    cell.sourceClass === PLANTED.sourceClass &&
    index >= PROFILE_PLAN[profile].welds * (1 - PLANTED.lastPart)
  if (!isAffected) return usualVersion
  const share = feedDeviates ? PLANTED_SHARE.feedDeviates : PLANTED_SHARE.other
  return createRandom(seed, PLANTED_STREAM + index).chance(share) ? PLANTED_VERSION : usualVersion
}

/**
 * A wear planted on purpose (AC18.4): over the last days of the period the current of one cell sinks towards
 * its lower limit, and no reading crosses it. The index decides and not `now`, for the same reason as with
 * the version: a database that is already loaded can be brought to the same data at any later time.
 */
const WEAR = { tenant: 'northline', cell: 'C-01', days: 21, lostPct: 20, wobblePct: 1.3 } as const
/** One stream per day of the wear, apart from the streams of the records and of the planted version. */
const WEAR_STREAM = 2_000_000_000

/** Index of the first record that can be worn. */
function wearStart(profile: SeedProfile): number {
  const { welds, days } = PROFILE_PLAN[profile]
  return Math.ceil(welds * (1 - WEAR.days / days))
}

/** Whether the planted wear (AC18.4) changes the readings of this record. Its result is never changed. */
export function isWorn(
  profile: SeedProfile,
  weld: Pick<GeneratedWeld, 'index' | 'tenant' | 'cell'>,
): boolean {
  return weld.tenant === WEAR.tenant && weld.cell === WEAR.cell && weld.index >= wearStart(profile)
}

/** How far the wear has moved the current, in percent of the window width. Negative is lower. */
function wearShiftPct({ profile, seed }: Context, index: number): number {
  const { welds, days } = PROFILE_PLAN[profile]
  const elapsedDays = ((index - wearStart(profile)) * days) / welds
  const wobble = createRandom(seed, WEAR_STREAM + Math.floor(elapsedDays)).next() * 2 - 1
  return wobble * WEAR.wobblePct - (elapsedDays / WEAR.days) * WEAR.lostPct
}

function rawRetained(context: Context, startedAt: Date): boolean {
  const ageMs = context.now.getTime() - startedAt.getTime()
  return ageMs <= PROFILE_PLAN[context.profile].rawRetentionDays * DAY_MS
}

/** Evenly spread over the plan's days, with jitter smaller than the spacing so order is kept. */
function startTime(context: Context, random: Random, index: number): Date {
  const plan = PROFILE_PLAN[context.profile]
  const count = plan.welds - SHOWCASE_ENTRIES.length
  const spacing = (plan.days * DAY_MS - SHOWCASE_LEAD_MS) / count
  const first = context.now.getTime() - plan.days * DAY_MS
  return new Date(first + Math.floor((index + random.next() * 0.8) * spacing))
}

function forcedScenario(profile: SeedProfile, index: number): Scenario | null {
  const offset = index - CI_FORCED.first
  if (profile !== 'ci' || offset < 0 || offset % CI_FORCED.stride !== 0) {
    return null
  }
  return SCENARIOS[offset / CI_FORCED.stride] ?? null
}

function ordinaryWeld(context: Context, index: number): GeneratedWeld {
  const { reference } = context
  const random = createRandom(context.seed, index)
  const forced = forcedScenario(context.profile, index)
  // Forced scenarios include the adaptive ones, which need a state timeline.
  const cells =
    forced === null ? reference.cells : reference.cells.filter((c) => c.sourceClass === 'adaptive_robot')
  const cell = random.pick(cells)
  const source = sourceClassOf(reference, cell.sourceClass)
  const scenario = forced ?? drawScenario(random, cell.name, source.hasStateTimeline)
  const procedure = random.pick(reference.procedures.filter((row) => row.tenant === cell.tenant))
  const range = DURATION_RANGE_MS[context.profile]
  const durationMs =
    random.int(range.min / SAMPLE_INTERVAL_MS, range.max / SAMPLE_INTERVAL_MS) * SAMPLE_INTERVAL_MS
  const startedAt = startTime(context, random, index)
  const expected = EXPECTED_STATUS[scenario]

  const worn =
    context.wear !== false && isWorn(context.profile, { index, tenant: cell.tenant, cell: cell.name })
  // A record without a linked procedure was still welded to one, so its signals look the same.
  const { deviating, ...signals } = buildScenarioSignals(
    random,
    scenario,
    {
      durationMs,
      windows: procedure.windows,
      measured: source.parameters,
      aimShiftPct: worn ? { current: wearShiftPct(context, index) } : {},
    },
    source.hasStateTimeline,
  )

  const identified = identity(random)
  const operator = random.chance(0.04) ? null : `op.${String(random.int(1, 14)).padStart(2, '0')}`
  const usualVersion = random.pick(SOFTWARE_VERSIONS[cell.sourceClass])

  return {
    index,
    tenant: cell.tenant,
    cell: cell.name,
    procedure: scenario === 'no_procedure' ? null : { code: procedure.code, revision: procedure.revision },
    weldNo: `W-${100_000 + index}`,
    ...identified,
    operator,
    softwareVersion: softwareVersionOf(context, index, cell, {
      usualVersion,
      feedDeviates: expected.final === 'out_of_window' && deviating.includes('wire_feed_speed'),
    }),
    wireBatch: context.wireBatchOf({
      index,
      cell,
      deviating: expected.final === 'out_of_window' ? deviating : [],
    }),
    startedAt,
    durationMs,
    sampleIntervalMs: SAMPLE_INTERVAL_MS,
    scenario,
    ...signals,
    video: null,
    rawRetained: rawRetained(context, startedAt),
    reviews: buildReviews(random, startedAt, context.now, expected.final !== 'in_window'),
    expectedStatusAtClose: expected.atClose,
    expectedStatus: expected.final,
  }
}

function showcaseWeld(context: Context, index: number): GeneratedWeld {
  const position = PROFILE_PLAN[context.profile].welds - 1 - index
  const { entry, samples, lateSamples, stateSpans, video } = showcaseRecord(position, context.seed)
  const startedAt = new Date(context.now.getTime() - (position + 1) * SHOWCASE_SPACING_MS)
  const expected = EXPECTED_STATUS[entry.scenario]
  return {
    index,
    tenant: SHOWCASE_TENANT,
    cell: SHOWCASE_CELL,
    procedure: { ...SHOWCASE_PROCEDURE },
    weldNo: entry.weldNo,
    job: 'J-2480',
    part: 'SP-0042',
    joint: 'W3',
    pass: 2,
    operator: 'op.02',
    softwareVersion: '4.2.1',
    wireBatch: context.wireBatchOf({
      index,
      cell: cellOf(context.reference, SHOWCASE_TENANT, SHOWCASE_CELL),
      // The dip of the showcase weld is one of the current. Variants that hide it are not out of window.
      deviating: expected.final === 'out_of_window' ? ['current'] : [],
    }),
    startedAt,
    durationMs: SHOWCASE_DURATION_MS,
    sampleIntervalMs: SAMPLE_INTERVAL_MS,
    scenario: entry.scenario,
    samples,
    lateSamples,
    stateSpans,
    video,
    rawRetained: rawRetained(context, startedAt),
    reviews: [],
    expectedStatusAtClose: expected.atClose,
    expectedStatus: expected.final,
  }
}

/**
 * Yields records oldest first. The record at a given index depends only on the profile, the seed,
 * `now` and that index, so any slice can be generated without the ones before it.
 */
export function* generateWelds(options: GenerateOptions): Generator<GeneratedWeld> {
  const { welds, days } = PROFILE_PLAN[options.profile]
  const reference = referenceData()
  const context: Context = {
    ...options,
    reference,
    wireBatchOf: wireBatches({ seed: options.seed, welds, days }, reference),
  }
  const from = Math.max(0, options.range?.from ?? 0)
  const to = Math.min(welds, options.range?.to ?? welds)
  for (let index = from; index < to; index += 1) {
    const isShowcase = index >= welds - SHOWCASE_ENTRIES.length
    yield isShowcase ? showcaseWeld(context, index) : ordinaryWeld(context, index)
  }
}
