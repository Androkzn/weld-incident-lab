import { useSearchParams } from 'react-router-dom'
import {
  useEarlyWarningsQuery,
  useFiltersQuery,
  usePatternsQuery,
  usePlaybookQuery,
  useSummaryQuery,
} from '../api/api.ts'
import { describeError } from '../api/errors.ts'
import { EarlyWarnings } from '../features/early-warning/index.tsx'
import { OverviewView, type OverviewPeriod } from '../features/overview/index.tsx'
import { Patterns } from '../features/patterns/index.tsx'
import { queuePath, type UrlFilters } from '../queue/filtersCodec.ts'
import { DEFAULT_PERIOD, PERIOD_IN_WORDS, PERIODS, periodDates, periodFromParam } from '../queue/period.ts'
import { useTimeZone } from '../ui/time-zone.ts'
import { useClosePattern } from './useClosePattern.ts'

type Dates = { from: string | null; to: string | null }

export function OverviewPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const period = periodFromParam(searchParams.get('period'))
  const timeZone = useTimeZone()

  const options = useFiltersQuery(undefined, { refetchOnMountOrArgChange: 30 })
  const dates = periodDates(period, options.data?.range.to, timeZone)
  // The period's dates depend on the newest record, so there is nothing to ask before it is known.
  const summary = useSummaryQuery(dates, { skip: !options.data, refetchOnMountOrArgChange: 30 })

  const patterns = usePatternsQuery(dates, { skip: !options.data, refetchOnMountOrArgChange: 30 })
  // Like the figures, the comparison of the period before stays until the new one is there: a page that
  // folds up and out again takes away what the visitor is looking at.
  const report = patterns.currentData ?? (patterns.isError ? null : patterns.data)
  const compared = [period, ...PERIODS].find(
    (candidate) => (periodDates(candidate, options.data?.range.to, timeZone).from ?? null) === report?.from,
  )
  // Looks back from the newest weld, whatever period is chosen (D14).
  const warnings = useEarlyWarningsQuery(undefined, { refetchOnMountOrArgChange: 30 })
  const playbook = usePlaybookQuery()
  const onClose = useClosePattern(report ?? undefined)

  const failure = options.error ?? summary.error
  const shown = summary.data

  function changePeriod(next: OverviewPeriod) {
    if (next !== period) setSearchParams(next === DEFAULT_PERIOD ? {} : { period: next })
  }

  // Dates of the counts on screen, not of the period being loaded, so a link matches its figure (AC0.3).
  const within = (counts: Dates | null | undefined, filters: UrlFilters) =>
    queuePath({ ...filters, from: counts?.from ?? undefined, to: counts?.to ?? undefined })

  function queueHref(filters: UrlFilters) {
    return filters.from || filters.to ? queuePath(filters) : within(shown, filters)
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
          <>
            <Patterns
              report={report}
              period={PERIOD_IN_WORDS[compared ?? period]}
              isUpdating={compared !== undefined && compared !== period}
              queueHref={(filters) => within(report, filters)}
              onClose={onClose}
              playbook={playbook.data ?? (playbook.isError ? null : undefined)}
            />
            <EarlyWarnings
              report={warnings.data ?? (warnings.isError ? null : undefined)}
              playbook={playbook.data}
              queueHref={queuePath}
            />
          </>
        }
      />
    </div>
  )
}
