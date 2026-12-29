import { CheckStatus } from '@weld/contracts'
import type { QueueFilters } from './contract.ts'

/** Worst first, the same order as the queue (AC1.1). */
export const CHECK_STATUSES = CheckStatus.options

export const FLAGGED: CheckStatus[] = ['out_of_window', 'not_verifiable']

/** What the queue opens on: flagged welds without a decision on their current evaluation (AC1.5). */
export const NEEDS_WORK: QueueFilters = { status: FLAGGED, review: 'unreviewed' }

export function isNeedsWork(filters: QueueFilters): boolean {
  return (
    Object.keys(filters).length === 2 &&
    filters.review === 'unreviewed' &&
    filters.status?.length === FLAGGED.length &&
    FLAGGED.every((status) => filters.status?.includes(status))
  )
}

/** The next filter set with one filter changed. An unset filter has no key, so "no filters" is `{}`. */
export function withFilter<Key extends keyof QueueFilters>(
  filters: QueueFilters,
  key: Key,
  value: QueueFilters[Key] | undefined,
): QueueFilters {
  const next: QueueFilters = { ...filters }
  if (value === undefined) delete next[key]
  else next[key] = value
  return next
}

export function withStatusToggled(filters: QueueFilters, status: CheckStatus, on: boolean): QueueFilters {
  const selected = CHECK_STATUSES.filter((candidate) =>
    candidate === status ? on : (filters.status?.includes(candidate) ?? false),
  )
  return withFilter(filters, 'status', selected.length > 0 ? selected : undefined)
}

export function isOnlyStatus(filters: QueueFilters, status: CheckStatus): boolean {
  return filters.status?.length === 1 && filters.status[0] === status
}
