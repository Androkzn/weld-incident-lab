import {
  CheckStatus,
  PatternReport,
  type CellRef,
  type ClosePattern,
  type Pattern,
  type SeverityCounts,
  type SummaryQuery,
  type WeldDetail,
} from '@weld/contracts'
import { PLANTED_BATCH, type MockTenant } from './dataset.ts'

/** A pattern of the mock data whose cause was fixed (R17). */
export type MockClosing = { seenUntil: string; note: string; closedBy: string; closedAt: string }

/** D13: both sides need this many welds to be compared, and the factor this many with the finding. */
const MIN_WELDS = 50
const MIN_FLAGGED = 10

const FACTOR = { dimension: 'wire', batch: PLANTED_BATCH } as const
const STATUS = 'out_of_window'

/** The only pattern planted in the mock data, and so the only one that can be closed. */
export const isPlantedPattern = ({ status, factor }: ClosePattern): boolean =>
  status === STATUS && factor.dimension === FACTOR.dimension && factor.value === FACTOR.batch

const isInBatch = (weld: WeldDetail): boolean => weld.wireBatch === FACTOR.batch
const isFlagged = (weld: WeldDetail): boolean => weld.status !== CheckStatus.enum.in_window
const hasFinding = (weld: WeldDetail): boolean => weld.status === STATUS && weld.flagged.includes('current')

const countsOf = (welds: readonly WeldDetail[]) => ({
  flagged: welds.filter(hasFinding).length,
  welds: welds.length,
})

const severityCounts = (welds: readonly WeldDetail[]): SeverityCounts => ({
  high: welds.filter(({ severity }) => severity === 'high').length,
  medium: welds.filter(({ severity }) => severity === 'medium').length,
  low: welds.filter(({ severity }) => severity === 'low').length,
})

const cellCounts = (cells: readonly CellRef[], welds: readonly WeldDetail[]): Pattern['cells'] =>
  cells
    .map((cell) => ({ cell, ...countsOf(welds.filter((weld) => weld.cell.id === cell.id)) }))
    .filter((entry) => entry.welds > 0)
    .sort((a, b) => b.flagged - a.flagged)

/**
 * The planted batch with its real counts. The mock does not run the rule: it only leaves the batch out where
 * there are too few welds to compare, as in a short period.
 */
function plantedPattern(tenant: MockTenant, welds: readonly WeldDetail[]): Pattern | null {
  const own = welds.filter(isInBatch)
  const here = countsOf(own)
  const others = countsOf(welds.filter((weld) => !isInBatch(weld)))
  if (here.welds < MIN_WELDS || others.welds < MIN_WELDS || here.flagged < MIN_FLAGGED) return null
  return {
    status: STATUS,
    factor: FACTOR,
    findings: ['current'],
    ...here,
    otherFlagged: others.flagged,
    otherWelds: others.welds,
    severity: severityCounts(own.filter(hasFinding)),
    cells: cellCounts(tenant.cells, own),
    returned: null,
    fixedBefore: [],
  }
}

const different = (values: readonly unknown[]): number =>
  new Set(values.filter((value) => value !== undefined && value !== null)).size

/** The comparison of a period (R16), with the closing of the planted pattern taken into account. */
export function patternReport(
  tenant: MockTenant,
  { from, to }: SummaryQuery,
  closing: MockClosing | undefined,
): PatternReport {
  const welds = [...tenant.welds.values()]
    .map(({ detail }) => detail)
    .filter(({ startedAt }) => !from || Date.parse(startedAt) >= Date.parse(from))
    .filter(({ startedAt }) => !to || Date.parse(startedAt) <= Date.parse(to))
  const isClosed = (weld: WeldDetail): boolean =>
    closing !== undefined && isInBatch(weld) && Date.parse(weld.startedAt) <= Date.parse(closing.seenUntil)
  // AC17.1: the welds seen before the closing no longer count for the pattern.
  const open = welds.filter((weld) => !(isClosed(weld) && weld.status === STATUS))
  const pattern = closing ? null : plantedPattern(tenant, welds)
  const since = welds.filter((weld) => isInBatch(weld) && !isClosed(weld))
  return PatternReport.parse({
    from: from ?? null,
    to: to ?? null,
    flagged: open.filter(isFlagged).length,
    covered: pattern?.flagged ?? 0,
    patterns: pattern ? [pattern] : [],
    compared: {
      welds: welds.length,
      cells: different(welds.map(({ cell }) => cell.id)),
      versions: different(welds.map(({ softwareVersion }) => softwareVersion)),
      procedures: different(welds.map(({ procedure }) => procedure?.id)),
      batches: different(welds.map(({ wireBatch }) => wireBatch)),
    },
    closed: closing
      ? [
          {
            status: STATUS,
            factor: FACTOR,
            note: closing.note,
            closedBy: closing.closedBy,
            closedAt: closing.closedAt,
            weldsSince: since.length,
            flaggedSince: since.filter(({ status }) => status === STATUS).length,
            hasReturned: false,
          },
        ]
      : [],
    newest:
      welds
        .map(({ startedAt }) => startedAt)
        .sort()
        .at(-1) ?? null,
  })
}
