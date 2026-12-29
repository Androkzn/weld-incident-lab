import type { ReactNode } from 'react'
import type { FilterOptions, Totals, WeldListItem, WeldListQuery } from '@weld/contracts'

/** What the reviewer can filter by. Paging is not a filter. */
export type QueueFilters = Pick<
  WeldListQuery,
  | 'status'
  | 'cellId'
  | 'wpsId'
  | 'software'
  | 'wire'
  | 'finding'
  | 'procedureLinked'
  | 'scope'
  | 'from'
  | 'to'
  | 'review'
  | 'hasVideo'
  | 'find'
>

/**
 * Boundary between the page that loads data and the review queue view that presents it.
 * The page owns fetching, the URL and paging state; the view owns everything on screen.
 * Frozen: both sides are built against this type.
 */
export type ReviewQueueViewProps = {
  /** Rows loaded so far, in server order. */
  items: readonly WeldListItem[]
  /** State of the first page for the current filters. */
  phase: 'loading' | 'ready' | 'error'
  /** Shown when phase is 'error'. */
  errorMessage?: string
  onRetry: () => void
  hasMore: boolean
  loadingMore: boolean
  onLoadMore: () => void
  filters: QueueFilters
  /** Called with the complete next filter set. An empty object clears every filter. */
  onFiltersChange: (next: QueueFilters) => void
  /** Undefined while loading. */
  filterOptions: FilterOptions | undefined
  /** Counts above the list. Undefined while loading, null when they could not be loaded. */
  totals: Totals | null | undefined
  /** What the flagged welds have in common, above the list. Left out where the list is narrowed already. */
  insights?: ReactNode
  /** Path of a weld's detail page; rows link to it with a router Link. */
  weldHref: (uid: string) => string
}
