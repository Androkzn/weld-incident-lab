import type { CheckStatus, Parameter, ReviewDecision, SourceClass } from '@weld/contracts'
import { createHash } from 'node:crypto'
import { canonicalSamples, type Sample } from '@weld/core'
import pg from 'pg'
import { OWNER_URL, createDatabase } from './database.ts'

export const PARAMETERS: Parameter[] = ['current', 'voltage', 'wire_feed_speed', 'travel_speed']
export const URGENCY: Record<CheckStatus, number> = { out_of_window: 2, not_verifiable: 1, in_window: 0 }
const THRESHOLDS = {
  arcStartExcludeMs: 500,
  arcEndExcludeMs: 300,
  minExcursionMs: 200,
  minCoveragePct: 95,
  maxOutsidePct: 5,
}
const WINDOWS = [{ state: 'steady', parameter: 'current', min: 150, max: 210 }]
export const TIME_ZONE = 'America/Edmonton'
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

/** The readings of the conflict record, written out by hand in the canonical form. */
export const CONFLICT_CANONICAL = '0,180,22.5,,,steady\n50,181,22.5,,,steady\n50,195.5,,,,steady\n'

export type FixtureCell = { id: number; sourceClass: SourceClass }

export type FixtureWeld = {
  id: string
  uid: string
  tenant: 'alpha' | 'beta'
  weldNo: string
  cellId: number
  wpsId: number | null
  /** UTC with microseconds, so that text order is time order. */
  startedAt: string
  status: CheckStatus
  longestExcursionMs: number
  severity: number
  hasVideo: boolean
  review: ReviewDecision | null
  scope: 'full' | 'partial'
  job: string
  evaluationNo: number
  /** The evaluation the decision was made on. */
  reviewEvaluationNo: number | null
}

export type Fixture = {
  /** Closed records only: what the API may show. */
  welds: FixtureWeld[]
  /** Records still being received. */
  open: { id: string; uid: string; weldNo: string }[]
  cells: { robot: FixtureCell; sensor: FixtureCell; cobot: FixtureCell; beta: FixtureCell }
  wps: { a: number; b: number; beta: number }
  /** Named records that single tests are about. */
  special: Record<
    'spike' | 'conflict' | 'revised' | 'expired' | 'sensor' | 'unknownClock' | 'bare' | 'betaWeld',
    FixtureWeld
  >
  owner: pg.Client
  close(): Promise<void>
}

export const SPIKE = { durationMs: 60_000, intervalMs: 50, atMs: 31_250, value: 999 }

type WeldOptions = {
  tenant?: 'alpha' | 'beta'
  cell: FixtureCell
  wpsId?: number | null
  startedAt: string
  status: CheckStatus
  longestExcursionMs?: number
  severity?: number
  durationMs?: number
  videoOffsetMs?: number | null
  hasVideo?: boolean
  operator?: string | null
  rawAvailable?: boolean
  review?: ReviewDecision | null
  evaluationNo?: number
  reviewEvaluationNo?: number
  job?: string
  samplesSha256?: string
}

export async function buildFixture(): Promise<Fixture> {
  await createDatabase()
  const owner = new pg.Client({ connectionString: OWNER_URL })
  await owner.connect()

  async function insert(table: string, row: Record<string, unknown>): Promise<Record<string, unknown>> {
    const columns = Object.keys(row)
    const places = columns.map((_, index) => `$${index + 1}`)
    const result = await owner.query(
      `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${places.join(', ')}) RETURNING *`,
      Object.values(row),
    )
    return result.rows[0] as Record<string, unknown>
  }

  const tenants = {
    alpha: Number(
      (await insert('tenant', { slug: 'alpha', name: 'Alpha Fabrication', time_zone: TIME_ZONE })).id,
    ),
    beta: Number((await insert('tenant', { slug: 'beta', name: 'Beta Fabrication' })).id),
  }
  const classes: [SourceClass, Parameter[], boolean, boolean][] = [
    ['adaptive_robot', PARAMETERS, true, true],
    ['pipe_cobot', PARAMETERS, false, false],
    ['sensor_package', ['current', 'voltage', 'wire_feed_speed'], false, true],
  ]
  for (const [code, parameters, timeline, video] of classes) {
    await insert('source_class', {
      code,
      label: `${code} (test)`,
      parameters,
      has_state_timeline: timeline,
      has_video: video,
      assumption_note: 'test assumption',
    })
  }

  async function cell(
    tenant: 'alpha' | 'beta',
    name: string,
    sourceClass: SourceClass,
  ): Promise<FixtureCell> {
    const row = await insert('cell', {
      tenant_id: tenants[tenant],
      name,
      site: 'Test site',
      source_class: sourceClass,
    })
    return { id: Number(row.id), sourceClass }
  }
  const cells = {
    robot: await cell('alpha', 'Cell 1', 'adaptive_robot'),
    sensor: await cell('alpha', 'Cell 2', 'sensor_package'),
    cobot: await cell('alpha', 'Cell 3', 'pipe_cobot'),
    beta: await cell('beta', 'Cell 1', 'adaptive_robot'),
  }

  async function procedure(tenant: 'alpha' | 'beta', code: string, revision: number): Promise<number> {
    const row = await insert('wps', { tenant_id: tenants[tenant], code, revision, process: 'GMAW' })
    await insert('wps_window', {
      wps_id: row.id,
      tenant_id: tenants[tenant],
      state: 'steady',
      parameter: 'current',
      min_value: 150,
      max_value: 210,
    })
    return Number(row.id)
  }
  const wps = {
    a: await procedure('alpha', 'WPS-A', 1),
    b: await procedure('alpha', 'WPS-B', 2),
    beta: await procedure('beta', 'WPS-A', 1),
  }

  for (const month of ['2026-09-01', '2026-10-01', '2026-11-01']) {
    await owner.query('SELECT ensure_sample_partition($1)', [month])
  }

  const welds: FixtureWeld[] = []

  async function weld(options: WeldOptions): Promise<FixtureWeld> {
    const tenant = options.tenant ?? 'alpha'
    const tenantId = tenants[tenant]
    const number = welds.length + 1
    const wpsId = options.wpsId === undefined ? (tenant === 'beta' ? wps.beta : wps.a) : options.wpsId
    const scope = options.cell.sourceClass === 'sensor_package' ? 'partial' : 'full'
    const excursionMs = options.longestExcursionMs ?? 0
    const severity = options.severity ?? 0
    const hasVideo = options.hasVideo ?? false
    const review = options.review ?? null
    const evaluationNo = options.evaluationNo ?? 1
    const reviewEvaluationNo = review ? (options.reviewEvaluationNo ?? evaluationNo) : null
    const job = options.job ?? 'JOB-1'
    const row = await insert('weld', {
      tenant_id: tenantId,
      cell_id: options.cell.id,
      wps_id: wpsId,
      weld_no: `W-${1000 + number}`,
      job,
      part: 'PART-1',
      joint: 'J1',
      pass: 1,
      operator: options.operator === undefined ? 'Synthetic operator' : options.operator,
      software_version: '1.0.0',
      started_at: options.startedAt,
      duration_ms: options.durationMs ?? 10_000,
      closed_at: '2026-11-30T12:00:00Z',
      sample_interval_ms: 50,
      raw_available: options.rawAvailable ?? true,
      video_key: hasVideo ? `clips/w-${number}.mp4` : null,
      video_offset_ms: options.videoOffsetMs ?? null,
      last_ingested_at: '2026-11-30T12:00:00Z',
      check_status: options.status,
      check_scope: scope,
      longest_excursion_ms: excursionMs,
      severity,
      evaluation_no: evaluationNo,
      review_decision: review,
      review_evaluation_no: reviewEvaluationNo,
    })
    const stored: FixtureWeld = {
      id: String(row.id),
      uid: String(row.uid),
      tenant,
      weldNo: `W-${1000 + number}`,
      cellId: options.cell.id,
      wpsId,
      startedAt: options.startedAt,
      status: options.status,
      longestExcursionMs: excursionMs,
      severity,
      hasVideo,
      review,
      scope,
      job,
      evaluationNo,
      reviewEvaluationNo,
    }
    welds.push(stored)
    // Earlier evaluations of a revised record found nothing.
    for (let earlier = 1; earlier < evaluationNo; earlier += 1) {
      await evaluation(stored, earlier, 'in_window', sha256(''))
    }
    await evaluation(stored, evaluationNo, options.status, options.samplesSha256 ?? sha256(''))
    if (review) {
      await insert('review', {
        tenant_id: tenantId,
        weld_id: stored.id,
        revision: 1,
        evaluation_no: reviewEvaluationNo,
        decision: review,
        note: 'seeded',
        reviewer: 'Earlier reviewer',
        reviewer_id: 'seed:reviewer',
        idempotency_key: `seeded-${number}`,
        body_hash: 'seeded',
        created_at: '2026-11-30T12:00:00Z',
      })
    }
    return stored
  }

  /** One result per parameter: the status of the weld is carried by one of them. */
  async function evaluation(
    target: FixtureWeld,
    evaluationNo: number,
    status: CheckStatus,
    samplesSha256: string,
  ): Promise<void> {
    await insert('weld_evaluation', {
      tenant_id: tenants[target.tenant],
      weld_id: target.id,
      evaluation_no: evaluationNo,
      rule_version: '2026.1',
      thresholds: JSON.stringify(THRESHOLDS),
      windows: JSON.stringify(WINDOWS),
      check_status: status,
      check_scope: target.scope,
      longest_excursion_ms: target.longestExcursionMs,
      samples_sha256: samplesSha256,
      computed_at: `2026-12-0${evaluationNo}T00:00:00Z`,
    })
    for (const parameter of PARAMETERS) {
      const inScope = !(target.scope === 'partial' && parameter === 'travel_speed')
      const flagged = status === 'out_of_window' && parameter === 'current'
      const unverified = status === 'not_verifiable' && parameter === 'voltage'
      const parameterStatus = !inScope
        ? 'not_in_scope'
        : flagged
          ? 'out_of_window'
          : unverified
            ? 'not_verifiable'
            : 'in_window'
      await insert('weld_check', {
        tenant_id: tenants[target.tenant],
        weld_id: target.id,
        evaluation_no: evaluationNo,
        parameter,
        status: parameterStatus,
        reason: unverified ? 'telemetry_gap' : null,
        coverage_pct: inScope ? 100 : null,
        outside_pct: inScope ? (flagged ? 12.5 : 0) : null,
        ticks_expected: inScope ? 185 : 0,
        ticks_valid: inScope ? 185 : 0,
      })
    }
  }

  // Ties on every sort key, and start times that differ only in microseconds.
  const statuses: CheckStatus[] = ['out_of_window', 'not_verifiable', 'in_window']
  const alphaCells = [cells.robot, cells.sensor, cells.cobot]
  for (let index = 0; index < 110; index += 1) {
    const status = statuses[index % 3] ?? 'in_window'
    const day = String(1 + (index % 4)).padStart(2, '0')
    const microseconds = String(index % 3).padStart(6, '0')
    await weld({
      cell: alphaCells[Math.floor(index / 3) % 3] ?? cells.robot,
      wpsId: index % 5 === 0 ? wps.b : wps.a,
      startedAt: `2026-10-${day}T08:00:00.${microseconds}Z`,
      status,
      longestExcursionMs: status === 'out_of_window' ? 200 * (1 + (index % 2)) : 0,
      // The longer excursions are the less severe ones, so an order by length cannot pass for the right one.
      severity: status === 'out_of_window' ? 100 * (2 - (index % 2)) : 0,
      hasVideo: index % 4 === 0,
      review: index % 7 === 0 ? 'accept' : null,
      // Every fourth decision was made before a re-evaluation, so it is outdated.
      evaluationNo: index % 28 === 0 ? 2 : 1,
      reviewEvaluationNo: 1,
      job: `JOB-${index % 6}`,
    })
  }

  const spikeSamples: Sample[] = []
  for (let tMs = 0; tMs <= SPIKE.durationMs; tMs += SPIKE.intervalMs) {
    spikeSamples.push({
      tMs,
      current: tMs === SPIKE.atMs ? SPIKE.value : 180,
      voltage: 22.5,
      wireFeedSpeed: 8,
      travelSpeed: 6,
      state: 'steady',
    })
  }
  const spike = await weld({
    cell: cells.robot,
    startedAt: '2026-11-02T09:00:00.000000Z',
    status: 'out_of_window',
    longestExcursionMs: 400,
    severity: 300,
    durationMs: SPIKE.durationMs,
    hasVideo: true,
    videoOffsetMs: 40,
    samplesSha256: sha256(canonicalSamples(spikeSamples)),
  })
  const conflict = await weld({
    cell: cells.robot,
    startedAt: '2026-11-02T10:00:00.000000Z',
    status: 'not_verifiable',
    durationMs: 2000,
    hasVideo: true,
    videoOffsetMs: 250,
    samplesSha256: sha256(CONFLICT_CANONICAL),
  })
  const revised = await weld({
    cell: cells.robot,
    startedAt: '2026-11-03T10:00:00.000000Z',
    status: 'out_of_window',
    longestExcursionMs: 600,
    severity: 900,
    evaluationNo: 2,
  })
  const expired = await weld({
    cell: cells.robot,
    startedAt: '2026-09-01T10:00:00.000000Z',
    status: 'in_window',
    rawAvailable: false,
    // The digest of nothing would say that no sample ever arrived.
    samplesSha256: sha256('dropped with their partition'),
  })
  const sensor = await weld({
    cell: cells.sensor,
    startedAt: '2026-11-04T10:00:00.000000Z',
    status: 'in_window',
  })
  const unknownClock = await weld({
    cell: cells.sensor,
    startedAt: '2026-11-04T11:00:00.000000Z',
    status: 'in_window',
    hasVideo: true,
  })
  const bare = await weld({
    cell: cells.cobot,
    startedAt: '2026-11-04T12:00:00.000000Z',
    status: 'not_verifiable',
    wpsId: null,
    operator: null,
  })

  for (let index = 0; index < 12; index += 1) {
    await weld({
      tenant: 'beta',
      cell: cells.beta,
      startedAt: `2026-10-0${1 + (index % 4)}T08:00:00.000000Z`,
      status: statuses[index % 3] ?? 'in_window',
    })
  }
  const betaWeld = welds.at(-1) ?? spike

  // Records still being received: no duration, no evaluation.
  const open: Fixture['open'] = []
  for (let index = 0; index < 3; index += 1) {
    const row = await insert('weld', {
      tenant_id: tenants.alpha,
      cell_id: cells.robot.id,
      wps_id: wps.a,
      weld_no: `W-OPEN-${index}`,
      job: 'JOB-1',
      part: 'PART-1',
      joint: 'J1',
      pass: 1,
      software_version: '1.0.0',
      started_at: '2026-11-20T10:00:00Z',
      sample_interval_ms: 50,
      last_ingested_at: '2026-11-30T12:00:00Z',
    })
    open.push({ id: String(row.id), uid: String(row.uid), weldNo: `W-OPEN-${index}` })
  }
  await insert('weld_unverified_span', {
    tenant_id: tenants.alpha,
    weld_id: conflict.id,
    evaluation_no: 1,
    parameter: 'current',
    start_ms: 500,
    end_ms: 700,
    reason: 'conflicting_samples',
  })

  // Samples. current 180 everywhere except the single-sample spike.
  await owner.query(
    `INSERT INTO weld_sample
       (tenant_id, recorded_on, weld_id, t_ms, current_a, voltage_v, wire_feed_mpm, travel_mm_s, state)
     SELECT $1, '2026-11-02', $2, t, CASE WHEN t = $3 THEN $4::real ELSE 180 END, 22.5, 8, 6, 0
       FROM generate_series(0, $5::int, $6::int) AS t`,
    [tenants.alpha, spike.id, SPIKE.atMs, SPIKE.value, SPIKE.durationMs, SPIKE.intervalMs],
  )
  await owner.query(
    `INSERT INTO weld_sample (tenant_id, recorded_on, weld_id, t_ms, variant, current_a, voltage_v, state)
     VALUES ($1, '2026-11-02', $2, 0, 0, 180, 22.5, 0),
            ($1, '2026-11-02', $2, 50, 1, 195.5, NULL, 0),
            ($1, '2026-11-02', $2, 50, 0, 181, 22.5, 0)`,
    [tenants.alpha, conflict.id],
  )

  await insert('weld_excursion', {
    tenant_id: tenants.alpha,
    weld_id: spike.id,
    evaluation_no: 1,
    parameter: 'current',
    state: 'steady',
    start_ms: 31_000,
    end_ms: 31_400,
    direction: 'above',
    extreme_value: SPIKE.value,
    limit_value: 210,
  })
  await insert('weld_state_span', {
    tenant_id: tenants.alpha,
    weld_id: spike.id,
    state: 'steady',
    start_ms: 0,
    end_ms: SPIKE.durationMs,
  })

  return {
    welds,
    open,
    cells,
    wps,
    special: { spike, conflict, revised, expired, sensor, unknownClock, bare, betaWeld },
    owner,
    close: () => owner.end(),
  }
}

/** The order of AC1.1, computed independently of the API. */
export function queueOrder(welds: readonly FixtureWeld[]): FixtureWeld[] {
  return [...welds].sort(
    (a, b) =>
      URGENCY[b.status] - URGENCY[a.status] ||
      b.severity - a.severity ||
      b.startedAt.localeCompare(a.startedAt) ||
      Number(b.id) - Number(a.id),
  )
}
