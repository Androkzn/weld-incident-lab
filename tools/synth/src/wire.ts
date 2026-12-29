import type { Parameter } from '@weld/contracts'
import type { ReferenceData } from './index.ts'
import { createRandom } from './random.ts'

type Cell = ReferenceData['cells'][number]

/**
 * A second cause hidden on purpose (AC16.8): over the last weeks four robots of the first shop, at two sites,
 * also take wire from this batch, a larger delivery, and most of their current deviations happen on it. No
 * robot stands out by itself. Only the batch is chosen by the finding; the signals and results are those of
 * any other weld. Where the wire feed deviates too, the planted version is the cause, so that the two stay apart.
 */
export const PLANTED_BATCH = 'WB-7741'
const PLANTED = { tenant: 'northline', cells: ['R-01', 'R-02', 'R-03', 'S-01'], days: 35 }
const PLANTED_SHARE = { onlyCurrentDeviates: 0.85, other: 0.08 }

/** This cell sends no batch number, as a source that does not know it. */
const NOT_RECORDED = { tenant: 'northline', cell: 'S-02' }

/** Number of the batch each shop uses last. Earlier ones have lower numbers, and the two never meet. */
const LAST_NUMBER: Record<string, number> = { northline: 7768, harbour: 3194 }
const DAYS_IN_USE = { min: 7, max: 14 }
/** Numbers between two deliveries to one shop: the supplier has other customers. */
const NUMBERS_APART = { min: 5, max: 18 }
/** A cell uses up its wire before it takes the new batch, so the cells of a shop change on different days. */
const CHANGE_DELAY_DAYS = 0.4

/** Keeps these draws apart from those of the records, the planted version and the wear. */
const WIRE_STREAM = 3_100_000_000
const DELIVERY_STREAM = 4_000_000_000

/** `sinceDays` counts back from the end of the period. */
type Delivery = { batch: string; sinceDays: number }

/** The batches of a shop, newest first, far enough back to cover the whole period. */
function deliveriesTo(tenant: string, position: number, seed: number, days: number): Delivery[] {
  const random = createRandom(seed, DELIVERY_STREAM + position)
  const deliveries: Delivery[] = []
  let number = LAST_NUMBER[tenant] ?? 1000
  let sinceDays = 0
  // One delivery more than the days need, for the cells that change late.
  while (sinceDays < days + DAYS_IN_USE.min) {
    sinceDays += random.int(DAYS_IN_USE.min, DAYS_IN_USE.max)
    deliveries.push({ batch: `WB-${number}`, sinceDays })
    number -= random.int(NUMBERS_APART.min, NUMBERS_APART.max)
    if (`WB-${number}` === PLANTED_BATCH) number -= 1
  }
  return deliveries
}

export type WireBatchOf = (weld: {
  index: number
  cell: Cell
  /** Parameters out of window in the final result. */
  deviating: readonly Parameter[]
}) => string | null

/**
 * The wire each record was welded with. The index decides and not `now`, for the same reason as with the
 * version: a database that is already loaded can be brought to the same data at any later time.
 */
export function wireBatches(
  { seed, welds, days }: { seed: number; welds: number; days: number },
  reference: ReferenceData,
): WireBatchOf {
  const deliveries = new Map(
    reference.tenants.map(({ slug }, position) => [slug, deliveriesTo(slug, position, seed, days)]),
  )
  const delays = new Map(
    reference.cells.map((cell) => {
      const cellsOfShop = reference.cells.filter(({ tenant }) => tenant === cell.tenant)
      const position = cellsOfShop.findIndex(({ name }) => name === cell.name)
      return [`${cell.tenant} ${cell.name}`, position * CHANGE_DELAY_DAYS]
    }),
  )

  return ({ index, cell, deviating }) => {
    if (cell.tenant === NOT_RECORDED.tenant && cell.name === NOT_RECORDED.cell) return null
    const daysBeforeEnd = ((welds - index) * days) / welds
    const canBePlanted =
      cell.tenant === PLANTED.tenant && PLANTED.cells.includes(cell.name) && daysBeforeEnd <= PLANTED.days
    if (canBePlanted) {
      const onlyCurrent = deviating.includes('current') && !deviating.includes('wire_feed_speed')
      const share = onlyCurrent ? PLANTED_SHARE.onlyCurrentDeviates : PLANTED_SHARE.other
      if (createRandom(seed, WIRE_STREAM + index).chance(share)) return PLANTED_BATCH
    }
    const changedDaysBeforeEnd = daysBeforeEnd + (delays.get(`${cell.tenant} ${cell.name}`) ?? 0)
    const inUse = deliveries.get(cell.tenant)?.find(({ sinceDays }) => changedDaysBeforeEnd <= sinceDays)
    return inUse?.batch ?? null
  }
}
