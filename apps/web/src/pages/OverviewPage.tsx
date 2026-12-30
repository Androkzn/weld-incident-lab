import { useSearchParams } from 'react-router-dom'
import { useFiltersQuery, usePatternsQuery, useSummaryQuery } from '../api/api.ts'
import { describeError } from '../api/errors.ts'
import { OverviewView, type OverviewPeriod } from '../features/overview/index.tsx'
import { Patterns } from '../features/patterns/index.tsx'
import { queuePath, type UrlFilters } from '../queue/filtersCodec.ts'
import { DEFAULT_PERIOD, PERIOD_IN_WORDS, periodDates, periodFromParam } from '../queue/period.ts'
import { useTimeZone } from '../ui/time-zone.ts'
import { useClosePattern } from './useClosePattern.ts'

export function OverviewPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const period = periodFromParam(searchParams.get('period'))
  const timeZone = useTimeZone()

  const options = useFiltersQuery(undefined, { refetchOnMountOrArgChange: 30 })
  const dates = periodDates(period, options.data?.range.to, timeZone)
  // The period's dates depend on the newest record, so there is nothing to ask before it is known.
  const summary = useSummaryQuery(dates, { skip: !options.data, refetchOnMountOrArgChange: 30 })

  const patterns = usePatternsQuery(dates, { skip: !options.data, refetchOnMountOrArgChange: 30 })

  const onClose = useClosePattern(patterns.currentData)

  const failure = options.error ?? summary.error
  const shown = summary.data

  function changePeriod(next: OverviewPeriod) {
    if (next !== period) setSearchParams(next === DEFAULT_PERIOD ? {} : { period: next })
  }

  // Dates of the counts on screen, not of the period being loaded, so a link matches its figure (AC0.3).
  function queueHref(filters: UrlFilters) {
    if (filters.from || filters.to) return queuePath(filters)
    return queuePath({ ...filters, from: shown?.from ?? undefined, to: shown?.to ?? undefined })
  }

  return (
    <div className="page">
      <OverviewView
        phase={failure ? 'error' : shown ? 'ready' : 'loading'}
        errorMessage={failure ? describeError(failure) : undefined}
        onRetry={() => {
          void options.refetch()
          if (options.data) void summary.refetch()
        }}
        period={period}
        onPeriodChange={changePeriod}
        summary={shown}
        filterOptions={options.data}
        queueHref={queueHref}
        insights={
          <Patterns
            report={patterns.currentData ?? (patterns.isError ? null : undefined)}
            period={PERIOD_IN_WORDS[period]}
            queueHref={(filters) => queuePath({ ...filters, ...dates })}
            onClose={onClose}
          />
        }
      />
    </div>
  )
}
