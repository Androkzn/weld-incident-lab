import type { ReactNode } from 'react'
import type { FilterOptions, Summary } from '@weld/contracts'
import type { QueueFilters } from '../review-queue/contract.ts'

export type OverviewPeriod = '7d' | '30d' | '90d' | 'all'

/**
 * Boundary between the page that loads data and the overview that presents it.
 * The page owns fetching, the URL and the period's dates; the view owns everything on screen.
 * Frozen: both sides are built against this type.
 */
export type OverviewViewProps = {
  phase: 'loading' | 'ready' | 'error'
  /** Shown when phase is 'error'. */
  errorMessage?: string
  onRetry: () => void
  period: OverviewPeriod
  onPeriodChange: (next: OverviewPeriod) => void
  /** Counts for the period. Undefined until the first load; keeps the old value while a new period loads. */
  summary: Summary | undefined
  filterOptions: FilterOptions | undefined
  /**
   * Path of the review queue with these filters. The page adds the period's dates unless the
   * filters bring their own, so a figure always links to exactly the welds it counts (AC0.3).
   */
  queueHref: (filters: QueueFilters) => string
  /** What the flagged welds of the period have in common. The first thing to read. */
  insights?: ReactNode
}
