import { useEffect, useMemo, useRef } from 'react'
import { Navigate, useLocation, useSearchParams } from 'react-router-dom'
import {
  api,
  useFiltersQuery,
  usePatternsQuery,
  usePlaybookQuery,
  useTotalsQuery,
  useWeldsInfiniteQuery,
} from '../api/api.ts'
import { describeError } from '../api/errors.ts'
import { useAppDispatch } from '../app/hooks.ts'
import { ClosedPatterns, Patterns } from '../features/patterns/index.tsx'
import { ReviewQueueView } from '../features/review-queue/index.tsx'
import {
  DEFAULT_QUEUE_FILTERS,
  filtersFromSearchParams,
  filtersToSearchParams,
  queuePath,
  queueSearch,
  type UrlFilters,
} from '../queue/filtersCodec.ts'
import { DEFAULT_PERIOD, PERIOD_IN_WORDS, periodDates } from '../queue/period.ts'
import { formatDateTime } from '../ui/format.ts'
import { useTimeZone } from '../ui/time-zone.ts'
import { useClosePattern } from './useClosePattern.ts'

export function QueuePage() {
  const { search } = useLocation()
  // A replace, so that Back leaves the queue instead of bouncing through the empty address.
  if (search === '') {
    return <Navigate to={{ search: queueSearch(DEFAULT_QUEUE_FILTERS) }} replace />
  }
  return <Queue />
}

function Queue() {
  // The URL is the only place the filters are held (AC1.2).
  const [searchParams, setSearchParams] = useSearchParams()
  const { search } = useLocation()
  const filters = useMemo(() => filtersFromSearchParams(searchParams), [searchParams])

  const timeZone = useTimeZone()

  // Three requests side by side: the list waits for neither the counts nor the filter lists (AC1.6).
  const welds = useWeldsInfiniteQuery(filters, { refetchOnMountOrArgChange: 30 })
  const totals = useTotalsQuery({ from: filters.from, to: filters.to }, { refetchOnMountOrArgChange: 30 })
  const options = useFiltersQuery(undefined, { refetchOnMountOrArgChange: 30 })
  useDropPreviousPages(filters)

  // currentData, never data: rows of the previous filters must not appear under the new ones.
  const pages = welds.currentData?.pages
  const items = useMemo(() => pages?.flatMap((page) => page.items) ?? [], [pages])
  const phase = pages ? 'ready' : welds.isError ? 'error' : 'loading'
  // Failures the view has no place for: a later page, a refresh, the counts or the filter lists.
  const sideError = (pages ? welds.error : undefined) ?? totals.error ?? options.error

  function changeFilters(next: UrlFilters) {
    const nextSearch = queueSearch(next)
    if (nextSearch !== queueSearch(filters)) setSearchParams(nextSearch)
  }

  function retry() {
    void welds.refetch()
    void totals.refetch()
    void options.refetch()
  }

  // Above the default view only: a narrowed list is already an answer to what was asked.
  const isStart = queueSearch(filters) === queueSearch(DEFAULT_QUEUE_FILTERS)
  const newest = options.data?.range.to
  const period = periodDates(DEFAULT_PERIOD, newest, timeZone)
  // The auditor starts on the decided welds: there, what was fixed belongs above them (AC17.3).
  const isDecided = queueSearch(filters) === queueSearch({ review: 'reviewed' })
  const patterns = usePatternsQuery(period, {
    skip: !(isStart || isDecided) || !newest,
    refetchOnMountOrArgChange: 30,
  })
  const playbook = usePlaybookQuery(undefined, { skip: !isStart })
  const onClose = useClosePattern(patterns.currentData)
  const insights = isStart ? (
    (newest || !options.data) && (
      <Patterns
        report={patterns.currentData ?? (patterns.isError || options.isError ? null : undefined)}
        period={PERIOD_IN_WORDS[DEFAULT_PERIOD]}
        queueHref={(chosen) => queuePath({ ...chosen, ...period })}
        playbook={playbook.data ?? (playbook.isError ? null : undefined)}
        onClose={onClose}
      />
    )
  ) : isDecided && patterns.currentData ? (
    <ClosedPatterns closed={patterns.currentData.closed} />
  ) : null

  const received = options.data?.lastIngestedAt
  return (
    <div className="page">
      {options.data && (
        // AC11.2
        <p className="muted small">
          {received ? `Data last received ${formatDateTime(received, timeZone)}` : 'No data received yet'}
        </p>
      )}
      {sideError && (
        <div className="notice notice-error" role="alert">
          <p>{describeError(sideError)}</p>
          <button type="button" className="button" onClick={retry}>
            Try again
          </button>
        </div>
      )}
      <ReviewQueueView
        items={items}
        phase={phase}
        errorMessage={phase === 'error' ? describeError(welds.error) : undefined}
        onRetry={retry}
        hasMore={Boolean(pages) && welds.hasNextPage}
        loadingMore={welds.isFetchingNextPage}
        onLoadMore={() => void welds.fetchNextPage()}
        filters={filters}
        onFiltersChange={changeFilters}
        filterOptions={options.data}
        totals={totals.currentData ?? (totals.isError ? null : undefined)}
        insights={insights}
        // The filters travel with the link, so the way back survives a reload of the weld page.
        weldHref={(uid) => `/welds/${uid}${search}`}
      />
    </div>
  )
}

/** Pages loaded under other filters are forgotten, so returning to them starts at page one again. */
function useDropPreviousPages(filters: UrlFilters): void {
  const dispatch = useAppDispatch()
  const previous = useRef(filters)
  useEffect(() => {
    const old = previous.current
    previous.current = filters
    if (filtersToSearchParams(old).toString() === filtersToSearchParams(filters).toString()) return
    dispatch(api.util.removeQueryData('welds', old, { onlyIfUnused: true }))
  }, [filters, dispatch])
}
