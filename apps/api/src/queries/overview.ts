import type { FilterOptions, SourceClass, Summary, SummaryQuery, Totals, WpsRef } from '@weld/contracts'
import type pg from 'pg'

export type CellRow = { id: number; name: string; site: string; sourceClass: SourceClass }

export const CELLS = 'SELECT id, name, site, source_class AS "sourceClass" FROM cell ORDER BY site, name'
export const PROCEDURES = 'SELECT id, code, revision, process FROM wps ORDER BY code, revision'

/** Only fixed text is put in. */
const newestUse = (condition: string): string => `(SELECT max(started_at) FROM weld
                            WHERE closed_at IS NOT NULL AND wire_batch = step.batch AND ${condition})`

/**
 * The batches of wire, the most recently used first. One step through weld_queue_by_wire per batch, as for the
 * versions. Its order inside a batch is urgency, severity, start: only a weld out of window has a severity
 * (D8b), so the newest of the others is one index entry each, and only those out of window are read through.
 */
const WIRE_BATCHES = `
  WITH RECURSIVE step AS (
    SELECT min(wire_batch) AS batch FROM weld WHERE closed_at IS NOT NULL
    UNION ALL
    SELECT (SELECT min(wire_batch) FROM weld WHERE closed_at IS NOT NULL AND wire_batch > step.batch)
      FROM step WHERE step.batch IS NOT NULL)
  SELECT batch
    FROM (SELECT batch,
                 greatest(${newestUse('urgency = 0 AND severity = 0')},
                          ${newestUse('urgency = 1 AND severity = 0')},
                          ${newestUse('urgency = 2')}) AS used
            FROM step WHERE batch IS NOT NULL) AS batches
   ORDER BY used DESC, batch`

export async function filterOptions(client: pg.PoolClient): Promise<FilterOptions> {
  const cells = await client.query<CellRow>(CELLS)
  const procedures = await client.query<WpsRef>(PROCEDURES)
  // One step through the index per version: DISTINCT would read every weld of the tenant.
  const versions = await client.query<{ version: string }>(
    `WITH RECURSIVE step AS (
       SELECT min(software_version) AS version FROM weld WHERE closed_at IS NOT NULL
       UNION ALL
       SELECT (SELECT min(software_version) FROM weld WHERE closed_at IS NOT NULL AND software_version > step.version)
         FROM step WHERE step.version IS NOT NULL)
     SELECT version FROM step WHERE version IS NOT NULL`,
  )
  const batches = await client.query<{ batch: string }>(WIRE_BATCHES)
  // Separate subqueries, so that each extreme can be read from the end of an index.
  const times = await client.query<{ from: Date | null; to: Date | null; ingested: Date | null }>(
    `SELECT (SELECT min(started_at) FROM weld WHERE closed_at IS NOT NULL) AS "from",
            (SELECT max(started_at) FROM weld WHERE closed_at IS NOT NULL) AS "to",
            (SELECT max(last_ingested_at) FROM weld) AS ingested`,
  )
  const range = times.rows[0]
  return {
    cells: cells.rows,
    procedures: procedures.rows,
    softwareVersions: versions.rows.map((row) => row.version),
    wireBatches: batches.rows.map((row) => row.batch),
    range: { from: range?.from?.toISOString() ?? null, to: range?.to?.toISOString() ?? null },
    lastIngestedAt: range?.ingested?.toISOString() ?? null,
  }
}

/** Which grouping set a row belongs to: GROUPING(cell_id, wps_id, day) sets a bit per column left out. */
const GROUP = { total: 0b111, cell: 0b011, procedure: 0b101, day: 0b110 } as const

type CountRow = {
  out_of_window: number
  not_verifiable: number
  in_window: number
  awaiting_review: number
}

type SummaryRow = CountRow & {
  grouping: number
  cell_id: number | null
  wps_id: number | null
  day: string | null
  partial_scope: number
}

/** Shared by the queue and the overview, so the two cannot count differently. */
const COUNTS = `count(*) FILTER (WHERE urgency = 2)::int AS out_of_window,
            count(*) FILTER (WHERE urgency = 1)::int AS not_verifiable,
            count(*) FILTER (WHERE urgency = 0)::int AS in_window,
            count(*) FILTER (WHERE urgency > 0 AND needs_review)::int AS awaiting_review`

/** Welds of a period. $1 and $2 are its bounds, both inclusive and both optional. */
export const LISTED = `closed_at IS NOT NULL
                AND ($1::timestamptz IS NULL OR started_at >= $1)
                AND ($2::timestamptz IS NULL OR started_at <= $2)`

const counts = (row: CountRow) => ({
  out_of_window: row.out_of_window,
  not_verifiable: row.not_verifiable,
  in_window: row.in_window,
})

const NO_WELDS = { out_of_window: 0, not_verifiable: 0, in_window: 0 }

/** What the queue shows above its list (AC1.6). The index of the overview answers it without the table. */
export async function totals(client: pg.PoolClient, query: SummaryQuery): Promise<Totals> {
  const result = await client.query<CountRow>(`SELECT ${COUNTS} FROM weld WHERE ${LISTED}`, [
    query.from ?? null,
    query.to ?? null,
  ])
  const row = result.rows[0]
  return { totals: row ? counts(row) : NO_WELDS, awaitingReview: row?.awaiting_review ?? 0 }
}

/** Totals, per cell, per procedure and per day come from one pass over the welds through grouping sets. */
export async function summary(
  client: pg.PoolClient,
  query: SummaryQuery,
  timeZone: string,
): Promise<Summary> {
  const result = await client.query<SummaryRow>(
    `SELECT GROUPING(cell_id, wps_id, day) AS grouping, cell_id, wps_id, day::text,
            ${COUNTS},
            count(*) FILTER (WHERE check_scope = 'partial')::int AS partial_scope
       FROM (SELECT cell_id, wps_id, urgency, needs_review, check_scope,
                    (started_at AT TIME ZONE $3)::date AS day
               FROM weld
              WHERE ${LISTED}) AS listed
      GROUP BY GROUPING SETS ((), (cell_id), (wps_id), (day))
      ORDER BY day`,
    [query.from ?? null, query.to ?? null, timeZone],
  )
  const cells = await client.query<CellRow>(CELLS)
  const procedures = await client.query<WpsRef>(PROCEDURES)

  const rowsOf = (grouping: number) => result.rows.filter((row) => row.grouping === grouping)
  const total = rowsOf(GROUP.total)[0]
  const byCellId = new Map(rowsOf(GROUP.cell).map((row) => [row.cell_id, row]))
  const byWpsId = new Map(rowsOf(GROUP.procedure).map((row) => [row.wps_id, row]))
  return {
    from: query.from ?? null,
    to: query.to ?? null,
    totals: total ? counts(total) : NO_WELDS,
    awaitingReview: total?.awaiting_review ?? 0,
    partialScope: total?.partial_scope ?? 0,
    byCell: cells.rows.flatMap((cell) => {
      const row = byCellId.get(cell.id)
      return row ? [{ cell, counts: counts(row) }] : []
    }),
    // Welds without a linked procedure form their own group, listed last.
    byProcedure: [...procedures.rows, null].flatMap((procedure) => {
      const row = byWpsId.get(procedure?.id ?? null)
      return row ? [{ procedure, counts: counts(row) }] : []
    }),
    byDay: rowsOf(GROUP.day).flatMap((row) =>
      row.day === null ? [] : [{ date: row.day, counts: counts(row) }],
    ),
  }
}
