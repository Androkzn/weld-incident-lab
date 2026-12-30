import { createHash } from 'node:crypto'
import {
  Finding,
  type ClosePattern,
  type FlaggedStatus,
  type Pattern,
  type PatternReport,
  type SummaryQuery,
  type WpsRef,
} from '@weld/contracts'
import { belongsTo, findPatterns, type PatternFactor, type PatternGroup } from '@weld/core'
import type pg from 'pg'
import type { Principal } from '../auth/tokens.ts'
import { DEMO_SUBJECT_PREFIX } from '../domain/notes.ts'
import { idempotencyConflict, invalidRequest } from '../errors.ts'
import { recordAudit } from './audit.ts'
import type { ReadContext } from './detail.ts'
import { CELLS, LISTED, PROCEDURES, type CellRow } from './overview.ts'

type GroupRow = {
  cell_id: number
  wps_id: number | null
  software_version: string
  urgency: number
  findings: string[] | null
  closed_for: FlaggedStatus[]
  welds: number
  newest: Date
}

type ClosingRow = {
  status: FlaggedStatus
  dimension: PatternFactor['dimension']
  value: string
  /** As text: a Date would lose the microseconds, and the newest weld would count as new. */
  seen_until: string
  note: string
  closed_by: string
  closed_at: Date
}

const STATUS_OF_URGENCY: Record<number, PatternGroup['status']> = { 2: 'out_of_window', 1: 'not_verifiable' }

/** The results for which a closing in $3 accounts for a weld: it shares the factor and was there already. */
const CLOSED_FOR = `ARRAY(
  SELECT c.status
    FROM jsonb_to_recordset($3::jsonb)
         AS c(status text, dimension text, value text, seen_until timestamptz)
   WHERE w.started_at <= c.seen_until
     AND c.value = CASE c.dimension WHEN 'cell' THEN w.cell_id::text WHEN 'procedure' THEN w.wps_id::text
                                    ELSE w.software_version END
   ORDER BY c.status)`

/** Every weld of the period, counted by what a pattern can be about. The findings of flagged welds only. */
const GROUPS = `
  SELECT cell_id, wps_id, software_version, urgency, findings, closed_for, count(*)::int AS welds,
         max(started_at) AS newest
    FROM (SELECT w.cell_id, w.wps_id, w.software_version, w.urgency, w.started_at, NULL::text[] AS findings,
                 ${CLOSED_FOR} AS closed_for
            FROM weld w WHERE urgency = 0 AND ${LISTED}
          UNION ALL
          SELECT w.cell_id, w.wps_id, w.software_version, w.urgency, w.started_at, f.findings,
                 ${CLOSED_FOR} AS closed_for
            FROM (SELECT * FROM weld WHERE urgency > 0 AND ${LISTED}) w
            CROSS JOIN LATERAL (
              SELECT array_agg(DISTINCT CASE k.status WHEN 'out_of_window' THEN k.parameter ELSE k.reason END) AS findings
                FROM weld_check k
               WHERE k.weld_id = w.id AND k.evaluation_no = w.evaluation_no AND k.status = w.check_status) f
         ) AS listed
   GROUP BY cell_id, wps_id, software_version, urgency, findings, closed_for`

/**
 * The latest closing of each pattern, newest first. The demo is open to anyone, so what one visitor closes
 * stays open for the others (compare visibleNote).
 */
async function closingsFor(client: pg.PoolClient, context: ReadContext): Promise<ClosingRow[]> {
  const result = await client.query<ClosingRow>(
    `SELECT * FROM (
       SELECT DISTINCT ON (status, dimension, value)
              status, dimension, value, seen_until::text AS seen_until, note, closed_by, closed_at
         FROM pattern_closing
        WHERE NOT ($1 AND starts_with(closed_by_id, $2) AND closed_by_id <> $3)
        ORDER BY status, dimension, value, id DESC) AS latest
      ORDER BY closed_at DESC`,
    [context.hideDemoNotes, DEMO_SUBJECT_PREFIX, context.viewer.sub],
  )
  return result.rows
}

const factorOfClosing = ({ dimension, value }: ClosingRow): PatternFactor =>
  dimension === 'software' ? { dimension, value } : { dimension, value: Number(value) }

const isSame = (a: PatternFactor, b: PatternFactor): boolean =>
  a.dimension === b.dimension && a.value === b.value

function named<T extends { id: number }>(rows: readonly T[], id: number): T {
  const row = rows.find((candidate) => candidate.id === id)
  if (!row) throw new Error(`Row ${id} is counted but not listed`)
  return row
}

/** What the flagged welds of a period have in common (spec D13). Read from stored results, never samples. */
export async function patterns(
  client: pg.PoolClient,
  query: SummaryQuery,
  context: ReadContext,
): Promise<PatternReport> {
  const closings = await closingsFor(client, context)
  const counted = await client.query<GroupRow>(GROUPS, [
    query.from ?? null,
    query.to ?? null,
    JSON.stringify(closings),
  ])
  const cells = (await client.query<CellRow>(CELLS)).rows
  const procedures = (await client.query<WpsRef>(PROCEDURES)).rows

  const groups = counted.rows.map((row): PatternGroup => ({
    cellId: row.cell_id,
    wpsId: row.wps_id,
    softwareVersion: row.software_version,
    status: STATUS_OF_URGENCY[row.urgency] ?? null,
    findings: Finding.array().parse(row.findings ?? []),
    closedFor: row.closed_for,
    welds: row.welds,
  }))
  const report = findPatterns(groups)

  const refOf = (factor: PatternFactor): Pattern['factor'] => {
    if (factor.dimension === 'software') return { dimension: 'software', version: factor.value }
    if (factor.dimension === 'cell') return { dimension: 'cell', cell: named(cells, factor.value) }
    return { dimension: 'procedure', procedure: named(procedures, factor.value) }
  }
  const closingOf = (status: FlaggedStatus, factor: PatternFactor) =>
    closings.find((closing) => closing.status === status && isSame(factorOfClosing(closing), factor))

  const found = report.patterns.map((pattern): Pattern => {
    const before = closingOf(pattern.status, pattern.factor)
    return {
      ...pattern,
      factor: refOf(pattern.factor),
      cells: pattern.cells.map(({ cellId, ...counts }) => ({ cell: named(cells, cellId), ...counts })),
      returned: before
        ? { note: before.note, closedBy: before.closed_by, closedAt: before.closed_at.toISOString() }
        : null,
    }
  })
  const closed = closings.map((closing) => {
    const { status } = closing
    const factor = factorOfClosing(closing)
    const since = groups.filter((group) => belongsTo(group, factor) && !group.closedFor?.includes(status))
    const count = (part: PatternGroup[]) => part.reduce((sum, { welds }) => sum + welds, 0)
    return {
      status,
      factor: refOf(factor),
      note: closing.note,
      closedBy: closing.closed_by,
      closedAt: closing.closed_at.toISOString(),
      weldsSince: count(since),
      flaggedSince: count(since.filter((group) => group.status === status)),
      hasReturned: report.patterns.some(
        (pattern) => pattern.status === status && isSame(pattern.factor, factor),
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
                       AND $4 = CASE $3 WHEN 'cell' THEN w.cell_id::text WHEN 'procedure' THEN w.wps_id::text
                                        ELSE w.software_version END)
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
