import { createHash } from 'node:crypto'
import {
  Finding,
  SEVERITY_STEPS,
  type ClosePattern,
  type FlaggedStatus,
  type Pattern,
  type PatternReport,
  type SummaryQuery,
} from '@weld/contracts'
import { belongsTo, findPatterns, type PatternFactor, type PatternGroup } from '@weld/core'
import type pg from 'pg'
import type { Principal } from '../auth/tokens.ts'
import { idempotencyConflict, invalidRequest } from '../errors.ts'
import { recordAudit } from './audit.ts'
import { closingsFor, isSameFactor, readNames, toPastFixes } from './closings.ts'
import type { ReadContext } from './detail.ts'
import { LISTED } from './overview.ts'

type GroupRow = {
  cell_id: number
  wps_id: number | null
  software_version: string
  wire_batch: string | null
  urgency: number
  findings: string[] | null
  closed_for: FlaggedStatus[]
  welds: number
  high: number
  medium: number
  newest: Date
}

const STATUS_OF_URGENCY: Record<number, PatternGroup['status']> = { 2: 'out_of_window', 1: 'not_verifiable' }

/**
 * What a weld `w` has in the dimension named by an SQL expression, as text. Null for a dimension that is not
 * listed, so that one added later matches nothing instead of the wrong column.
 */
const valueIn = (dimension: string): string => `CASE ${dimension}
         WHEN 'cell' THEN w.cell_id::text
         WHEN 'software' THEN w.software_version
         WHEN 'procedure' THEN w.wps_id::text
         WHEN 'wire' THEN w.wire_batch END`

/** The results for which a closing in $3 accounts for a weld: it shares the factor and was there already. */
const CLOSED_FOR = `ARRAY(
  SELECT c.status
    FROM jsonb_to_recordset($3::jsonb)
         AS c(status text, dimension text, value text, seen_until timestamptz)
   WHERE w.started_at <= c.seen_until
     AND c.value = ${valueIn('c.dimension')}
   ORDER BY c.status)`

/** Every weld of the period, counted by what a pattern can be about. The findings of flagged welds only. */
const GROUPS = `
  SELECT cell_id, wps_id, software_version, wire_batch, urgency, findings, closed_for,
         count(*)::int AS welds, max(started_at) AS newest,
         count(*) FILTER (WHERE severity >= $4)::int AS high,
         count(*) FILTER (WHERE severity >= $5 AND severity < $4)::int AS medium
    FROM (SELECT w.cell_id, w.wps_id, w.software_version, w.wire_batch, w.urgency, w.started_at,
                 0 AS severity, NULL::text[] AS findings, ${CLOSED_FOR} AS closed_for
            FROM weld w WHERE urgency = 0 AND ${LISTED}
          UNION ALL
          SELECT w.cell_id, w.wps_id, w.software_version, w.wire_batch, w.urgency, w.started_at,
                 w.severity, f.findings, ${CLOSED_FOR} AS closed_for
            FROM (SELECT * FROM weld WHERE urgency > 0 AND ${LISTED}) w
            CROSS JOIN LATERAL (
              SELECT array_agg(DISTINCT CASE k.status WHEN 'out_of_window' THEN k.parameter ELSE k.reason END) AS findings
                FROM weld_check k
               WHERE k.weld_id = w.id AND k.evaluation_no = w.evaluation_no AND k.status = w.check_status) f
         ) AS listed
   GROUP BY cell_id, wps_id, software_version, wire_batch, urgency, findings, closed_for`

const weldsIn = (groups: readonly PatternGroup[]): number => groups.reduce((sum, { welds }) => sum + welds, 0)

/** AC19.5: how much was counted for this answer. Welds without a procedure or a batch count as welds only. */
function comparedIn(groups: readonly PatternGroup[]): PatternReport['compared'] {
  return {
    welds: weldsIn(groups),
    cells: new Set(groups.map(({ cellId }) => cellId)).size,
    versions: new Set(groups.map(({ softwareVersion }) => softwareVersion)).size,
    procedures: new Set(groups.flatMap(({ wpsId }) => wpsId ?? [])).size,
    batches: new Set(groups.flatMap(({ wireBatch }) => wireBatch ?? [])).size,
  }
}

/** What the flagged welds of a period have in common (spec D13). Read from stored results, never samples. */
export async function patterns(
  client: pg.PoolClient,
  query: SummaryQuery,
  context: ReadContext,
): Promise<PatternReport> {
  const closings = await closingsFor(client, context)
  // For this transaction only: compiling this query takes longer than running it (docs/performance.md).
  await client.query("SELECT set_config('jit', 'off', true)")
  const counted = await client.query<GroupRow>(GROUPS, [
    query.from ?? null,
    query.to ?? null,
    JSON.stringify(closings),
    SEVERITY_STEPS.high,
    SEVERITY_STEPS.medium,
  ])
  const names = await readNames(client)

  const groups = counted.rows.map((row): PatternGroup => ({
    cellId: row.cell_id,
    wpsId: row.wps_id,
    softwareVersion: row.software_version,
    wireBatch: row.wire_batch,
    status: STATUS_OF_URGENCY[row.urgency] ?? null,
    findings: Finding.array().parse(row.findings ?? []),
    closedFor: row.closed_for,
    welds: row.welds,
    severity: { high: row.high, medium: row.medium, low: row.welds - row.high - row.medium },
  }))
  const report = findPatterns(groups)

  const closingOf = (status: FlaggedStatus, factor: PatternFactor) =>
    closings.find((closing) => closing.status === status && isSameFactor(closing.factor, factor))

  const found = report.patterns.map((pattern): Pattern => {
    const before = closingOf(pattern.status, pattern.factor)
    return {
      ...pattern,
      factor: names.factor(pattern.factor),
      cells: pattern.cells.map(({ cellId, ...counts }) => ({ cell: names.cell(cellId), ...counts })),
      returned: before
        ? { note: before.note, closedBy: before.closed_by, closedAt: before.closed_at.toISOString() }
        : null,
      // AC19.4: the same kind of trouble elsewhere. What was done here is in `returned`.
      fixedBefore: toPastFixes(
        closings.filter(
          ({ status, factor }) =>
            status === pattern.status &&
            factor.dimension === pattern.factor.dimension &&
            !isSameFactor(factor, pattern.factor),
        ),
        names,
      ),
    }
  })
  const closed = closings.map((closing) => {
    const { status, factor } = closing
    const since = groups.filter((group) => belongsTo(group, factor) && !group.closedFor?.includes(status))
    return {
      status,
      factor: names.factor(factor),
      note: closing.note,
      closedBy: closing.closed_by,
      closedAt: closing.closed_at.toISOString(),
      weldsSince: weldsIn(since),
      flaggedSince: weldsIn(since.filter((group) => group.status === status)),
      hasReturned: report.patterns.some(
        (pattern) => pattern.status === status && isSameFactor(pattern.factor, factor),
      ),
    }
  })
  const newest = Math.max(...counted.rows.map((row) => row.newest.getTime()))
  return {
    from: query.from ?? null,
    to: query.to ?? null,
    flagged: report.flagged,
    covered: report.covered,
    patterns: found,
    compared: comparedIn(groups),
    closed,
    newest: Number.isFinite(newest) ? new Date(newest).toISOString() : null,
  }
}

/** What makes two requests "the same" under one idempotency key (AC4.3). */
const requestHash = (closedBy: string, { status, factor, seenUntil, note }: ClosePattern): string =>
  createHash('sha256')
    .update(JSON.stringify([closedBy, status, factor.dimension, factor.value, seenUntil, note]))
    .digest('hex')

/** Must run in a `write` transaction. `replayed` is true when the closing was already stored. */
export async function closePattern(
  client: pg.PoolClient,
  { tenantId, principal, body }: { tenantId: number; principal: Principal; body: ClosePattern },
): Promise<{ replayed: boolean }> {
  const { status, factor, note } = body
  // The report gives milliseconds and the database keeps microseconds: up to the end of that millisecond.
  const inserted = await client.query(
    `INSERT INTO pattern_closing (tenant_id, status, dimension, value, seen_until, note, closed_by,
                                  closed_by_id, idempotency_key, body_hash, closed_at)
     SELECT $1, $2, $3, $4, $5::timestamptz + interval '999 microseconds', $6, $7, $8, $9, $10, clock_timestamp()
      WHERE EXISTS (SELECT 1 FROM weld w
                     WHERE w.closed_at IS NOT NULL
                       AND $4 = ${valueIn('$3')})
        AND $5::timestamptz <= (SELECT max(started_at) FROM weld WHERE closed_at IS NOT NULL)
     ON CONFLICT (tenant_id, idempotency_key) DO NOTHING`,
    [
      tenantId,
      status,
      factor.dimension,
      String(factor.value),
      body.seenUntil,
      note,
      principal.name,
      principal.sub,
      body.idempotencyKey,
      requestHash(principal.sub, body),
    ],
  )
  if (inserted.rowCount === 0) {
    const earlier = await client.query<{ body_hash: string }>(
      'SELECT body_hash FROM pattern_closing WHERE idempotency_key = $1',
      [body.idempotencyKey],
    )
    const stored = earlier.rows[0]
    // Another shop's cell is refused in the same words as one that does not exist (AC6.2).
    if (!stored) throw invalidRequest('There are no such welds up to this time.')
    if (stored.body_hash !== requestHash(principal.sub, body)) throw idempotencyConflict()
    return { replayed: true }
  }
  await recordAudit(client, {
    tenantId,
    actor: principal,
    action: 'pattern_closed',
    detail: { status, ...factor, note, seenUntil: body.seenUntil },
  })
  return { replayed: false }
}
