import type { CheckStatus, WeldListItem, WeldListPage, WeldListQuery } from '@weld/contracts'
import type pg from 'pg'
import { decodeCursor, encodeCursor } from './cursor.ts'
import { groupBy } from './group-by.ts'
import {
  PARAMETER_ORDER,
  WELD_COLUMNS,
  WELD_JOINS,
  toListItem,
  type CheckSummary,
  type LatestReview,
  type WeldRow,
} from './weld-row.ts'

/** What a check `f` found, as the contract names it. */
const FINDING_SQL = "CASE f.status WHEN 'out_of_window' THEN f.parameter ELSE f.reason END"

/** Same mapping as the schema comment on weld.urgency. */
const URGENCY: Record<CheckStatus, number> = { out_of_window: 2, not_verifiable: 1, in_window: 0 }

type QueueRow = WeldRow & { cursor_at: string }

/** Builds the page query. Only fixed text is concatenated; every input value is a bound parameter. */
export function queueStatement(query: WeldListQuery): { text: string; values: unknown[] } {
  const values: unknown[] = []
  const bind = (value: unknown) => `$${values.push(value)}`
  // AC1.5: records still being received are not listed. Written literally, so the partial indexes apply.
  const conditions = ['w.closed_at IS NOT NULL']

  if (query.status) {
    conditions.push(`w.urgency = ANY(${bind(query.status.map((status) => URGENCY[status]))}::smallint[])`)
  }
  if (query.cellId !== undefined) conditions.push(`w.cell_id = ${bind(query.cellId)}::bigint`)
  if (query.wpsId !== undefined) conditions.push(`w.wps_id = ${bind(query.wpsId)}::bigint`)
  if (query.software !== undefined) conditions.push(`w.software_version = ${bind(query.software)}`)
  if (query.wire !== undefined) conditions.push(`w.wire_batch = ${bind(query.wire)}`)
  if (query.finding) {
    // A weld out of window is found by its parameters, one that is not verifiable by its reasons.
    conditions.push(
      `EXISTS (SELECT 1 FROM weld_check f
                WHERE f.weld_id = w.id AND f.evaluation_no = w.evaluation_no AND f.status = w.check_status
                  AND ${FINDING_SQL} = ANY(${bind(query.finding)}::text[]))`,
    )
  }
  if (query.from) conditions.push(`w.started_at >= ${bind(query.from)}::timestamptz`)
  if (query.to) conditions.push(`w.started_at <= ${bind(query.to)}::timestamptz`)
  // "Unreviewed" means no decision on the current evaluation (AC4.5), which is what needs_review holds.
  if (query.review === 'unreviewed') conditions.push('w.needs_review')
  if (query.review === 'reviewed') conditions.push('NOT w.needs_review')
  if (query.find !== undefined) {
    const value = bind(query.find)
    conditions.push(`(w.weld_no = ${value} OR w.job = ${value})`)
  }
  if (query.scope) conditions.push(`w.check_scope = ${bind(query.scope)}`)
  if (query.procedureLinked === true) conditions.push('w.wps_id IS NOT NULL')
  if (query.procedureLinked === false) conditions.push('w.wps_id IS NULL')
  if (query.hasVideo === true) conditions.push('w.video_key IS NOT NULL')
  if (query.hasVideo === false) conditions.push('w.video_key IS NULL')
  if (query.cursor !== undefined) {
    const [urgency, severity, startedAt, id] = decodeCursor(query.cursor)
    // A row-value comparison matches the weld_queue index, so any page costs the same as the first.
    conditions.push(
      `(w.urgency, w.severity, w.started_at, w.id) <
       (${bind(urgency)}::smallint, ${bind(severity)}::int, ${bind(startedAt)}::timestamptz, ${bind(id)}::bigint)`,
    )
  }

  const where = `WHERE ${conditions.join(' AND ')}`
  // One row more than asked tells whether there is a next page.
  const text = `
    SELECT ${WELD_COLUMNS},
           to_char(w.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at
      FROM weld w ${WELD_JOINS}
     ${where}
     ORDER BY w.urgency DESC, w.severity DESC, w.started_at DESC, w.id DESC
     LIMIT ${bind(query.limit + 1)}`
  return { text, values }
}

/** Fills in the reasons and the latest decision with two queries for the whole page. */
export async function completeRows(client: pg.PoolClient, rows: readonly WeldRow[]): Promise<WeldListItem[]> {
  if (rows.length === 0) return []
  const ids = rows.map((row) => row.id)

  const checks = await client.query<CheckSummary & { weld_id: string }>(
    `SELECT weld_id, parameter, status, reason, outside_pct AS "outsidePct",
            worst_deviation_pct AS "worstDeviationPct"
       FROM unnest($1::bigint[], $2::int[]) AS latest(weld_id, evaluation_no)
       JOIN weld_check USING (weld_id, evaluation_no)
      ORDER BY weld_id, ${PARAMETER_ORDER}`,
    [ids, rows.map((row) => row.evaluation_no)],
  )
  const reviews = await client.query<LatestReview & { weld_id: string }>(
    `SELECT DISTINCT ON (weld_id) weld_id, decision, reviewer, created_at, evaluation_no
       FROM review
      WHERE weld_id = ANY($1::bigint[])
      ORDER BY weld_id, revision DESC`,
    [ids],
  )

  const checksByWeld = groupBy(checks.rows, (check) => check.weld_id)
  const reviewByWeld = new Map(reviews.rows.map((review) => [review.weld_id, review]))
  return rows.map((row) => toListItem(row, checksByWeld.get(row.id) ?? [], reviewByWeld.get(row.id)))
}

export async function weldPage(client: pg.PoolClient, query: WeldListQuery): Promise<WeldListPage> {
  const statement = queueStatement(query)
  const result = await client.query<QueueRow>(statement.text, statement.values)
  const rows = result.rows.slice(0, query.limit)
  const last = result.rows.length > query.limit ? rows.at(-1) : undefined
  return {
    items: await completeRows(client, rows),
    nextCursor: last ? encodeCursor([last.urgency, last.severity, last.cursor_at, last.id]) : null,
  }
}
