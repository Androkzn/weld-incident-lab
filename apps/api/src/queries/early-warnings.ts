import type { EarlyWarning, EarlyWarnings, Parameter } from '@weld/contracts'
import { DRIFT_RULE, daysToJudge, findDrift, type MarginDay } from '@weld/core'
import type pg from 'pg'
import { closingsFor, readNames, toPastFixes, type Closing, type Names } from './closings.ts'
import type { ReadContext } from './detail.ts'
import { groupBy } from './group-by.ts'

/** What the chart shows: the 14 days the rule judges and the 14 before them. */
const SHOWN_DAYS = 28

type DayRow = {
  cell_id: number
  parameter: Parameter
  date: string
  /** Calendar days from the newest weld: 0 is its day, the days before are negative. */
  day: number
  welds: number
  /** Welds of the cell that day with a margin for any signal. The same on each of its rows. */
  cell_welds: number
  above: number
  below: number
}

/**
 * The last $3 calendar days of the shop ($2), up to the newest weld ($1). Kept up to date when a record closes
 * or late data arrives (refresh_margin_days), so that a request does not count the welds again.
 */
const DAYS = `
  SELECT cell_id, parameter, weld_margin_day.day::text AS date,
         weld_margin_day.day - newest.day AS day, welds, cell_welds,
         above_pct AS above, below_pct AS below
    FROM weld_margin_day, (SELECT ($1::timestamptz AT TIME ZONE $2)::date) AS newest(day)
   WHERE weld_margin_day.day > newest.day - $3::int AND weld_margin_day.day <= newest.day
   ORDER BY cell_id, parameter, weld_margin_day.day`

/** Welds of the days the rule judges. A weld with two signals counts once; one without a margin was not looked at. */
function weldsJudged(rows: readonly DayRow[]): number {
  const recent = rows.filter(({ day }) => day > -DRIFT_RULE.days)
  const ofCellDay = new Map(recent.map((row) => [`${row.cell_id} ${row.date}`, row.cell_welds]))
  return [...ofCellDay.values()].reduce((sum, welds) => sum + welds, 0)
}

/** AC19.4: what was done when a cell left its limits. This cell comes first, then the others. */
function fixesFor(cellId: number, closings: readonly Closing[], names: Names) {
  const ofCells = closings.filter(
    ({ status, dimension }) => status === 'out_of_window' && dimension === 'cell',
  )
  const isThisCell = ({ factor }: Closing) => factor.value === cellId
  const ordered = [...ofCells.filter(isThisCell), ...ofCells.filter((closing) => !isThisCell(closing))]
  return toPastFixes(ordered, names)
}

/** The warnings for one signal of one cell, given its days in order: none, one or, in theory, both limits. */
function warningsOf(rows: readonly DayRow[], closings: readonly Closing[], names: Names): EarlyWarning[] {
  const [first] = rows
  if (!first) return []
  return (['upper', 'lower'] as const).flatMap((limit): EarlyWarning[] => {
    const days = rows.map((row): MarginDay & { date: string } => ({
      date: row.date,
      day: row.day,
      welds: row.welds,
      marginPct: limit === 'upper' ? row.above : row.below,
    }))
    const drift = findDrift(days)
    if (!drift) return []
    return [
      {
        cell: names.cell(first.cell_id),
        parameter: first.parameter,
        limit,
        ...drift,
        welds: (daysToJudge(days) ?? []).reduce((sum, { welds }) => sum + welds, 0),
        days: days
          .filter(({ welds }) => welds >= DRIFT_RULE.minWeldsPerDay)
          .map(({ date, marginPct, welds }) => ({ date, marginPct, welds })),
        fixedBefore: fixesFor(first.cell_id, closings, names),
      },
    ]
  })
}

/** Signals whose margin shrinks steadily (spec D14). Must run in a `read` transaction: one snapshot. */
export async function earlyWarnings(
  client: pg.PoolClient,
  timeZone: string,
  context: ReadContext,
): Promise<EarlyWarnings> {
  // As text for the queries below: a Date would lose the microseconds, and the newest weld with them.
  const found = await client.query<{ newest: Date | null; exact: string | null }>(
    `SELECT max(started_at) AS newest, max(started_at)::text AS exact FROM weld WHERE closed_at IS NOT NULL`,
  )
  const { newest, exact } = found.rows[0] ?? { newest: null, exact: null }
  if (!newest) return { newest: null, signals: 0, welds: 0, warnings: [] }

  const counted = await client.query<DayRow>(DAYS, [exact, timeZone, SHOWN_DAYS])
  const closings = await closingsFor(client, context)
  const names = await readNames(client)

  const signals = [...groupBy(counted.rows, (row) => `${row.cell_id} ${row.parameter}`).values()]
  const judged = signals.filter(
    (rows) => daysToJudge(rows.map(({ day, welds, above }) => ({ day, welds, marginPct: above }))) !== null,
  )
  return {
    newest: newest.toISOString(),
    signals: judged.length,
    welds: weldsJudged(counted.rows),
    warnings: judged
      .flatMap((rows) => warningsOf(rows, closings, names))
      .sort((a, b) => a.daysLeft.from - b.daysLeft.from || a.daysLeft.to - b.daysLeft.to),
  }
}
