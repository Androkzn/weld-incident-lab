import type { CellRef, FlaggedStatus, PastFix, WpsRef } from '@weld/contracts'
import type { PatternFactor } from '@weld/core'
import type pg from 'pg'
import { DEMO_SUBJECT_PREFIX } from '../domain/notes.ts'
import type { ReadContext } from './detail.ts'
import { CELLS, PROCEDURES, type CellRow } from './overview.ts'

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

/** A cause that was fixed, with what it was about. */
export type Closing = ClosingRow & { factor: PatternFactor }

/** AC19.4: how many earlier closings are shown as experience. */
const MAX_PAST_FIXES = 2

function factorOf({ dimension, value }: ClosingRow): PatternFactor {
  switch (dimension) {
    case 'software':
    case 'wire':
      return { dimension, value }
    case 'cell':
    case 'procedure':
      return { dimension, value: Number(value) }
  }
}

export const isSameFactor = (a: PatternFactor, b: PatternFactor): boolean =>
  a.dimension === b.dimension && a.value === b.value

/**
 * The latest closing of each pattern, newest first. The demo is open to anyone, so what one visitor closes
 * stays open for the others (compare visibleNote).
 */
export async function closingsFor(client: pg.PoolClient, context: ReadContext): Promise<Closing[]> {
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
  return result.rows.map((row) => ({ ...row, factor: factorOf(row) }))
}

/** What a factor is called. */
export type Names = {
  cell(id: number): CellRef
  factor(factor: PatternFactor): PastFix['factor']
}

function named<T extends { id: number }>(rows: readonly T[], id: number): T {
  const row = rows.find((candidate) => candidate.id === id)
  if (!row) throw new Error(`Row ${id} is counted but not listed`)
  return row
}

export async function readNames(client: pg.PoolClient): Promise<Names> {
  const cells = (await client.query<CellRow>(CELLS)).rows
  const procedures = (await client.query<WpsRef>(PROCEDURES)).rows
  return {
    cell: (id) => named(cells, id),
    factor: (factor) => {
      switch (factor.dimension) {
        case 'cell':
          return { dimension: 'cell', cell: named(cells, factor.value) }
        case 'software':
          return { dimension: 'software', version: factor.value }
        case 'procedure':
          return { dimension: 'procedure', procedure: named(procedures, factor.value) }
        case 'wire':
          return { dimension: 'wire', batch: factor.value }
      }
    },
  }
}

/** AC19.4: the first of these closings, in the order given. */
export const toPastFixes = (closings: readonly Closing[], names: Names): PastFix[] =>
  closings.slice(0, MAX_PAST_FIXES).map((closing) => ({
    factor: names.factor(closing.factor),
    note: closing.note,
    closedBy: closing.closed_by,
    closedAt: closing.closed_at.toISOString(),
  }))
