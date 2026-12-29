import type { Summary } from '@weld/contracts'
import { Link } from 'react-router-dom'
import { formatCount, formatDateTime } from '../../ui/format.ts'
import { StatusLegend } from '../../ui/StatusLegend.tsx'
import { useTimeZone } from '../../ui/time-zone.ts'
import type { OverviewPeriod, OverviewViewProps } from './contract.ts'
import { Headline } from './Headline.tsx'
import styles from './Overview.module.css'
import { barScale, cellGroups, procedureGroups } from './groups.ts'
import { Ranking } from './Ranking.tsx'
import { total } from './rates.ts'
import { Tiles } from './Tiles.tsx'
import { TrendChart } from './TrendChart.tsx'

export type { OverviewPeriod, OverviewViewProps } from './contract.ts'

const PERIODS: Record<OverviewPeriod, string> = {
  '7d': '7 days',
  '30d': '30 days',
  '90d': '90 days',
  all: 'All time',
}

function PeriodSwitch({ period, onPeriodChange }: Pick<OverviewViewProps, 'period' | 'onPeriodChange'>) {
  return (
    <fieldset className={styles.periods}>
      <legend className="visually-hidden">Period</legend>
      {Object.entries(PERIODS).map(([value, label]) => (
        <label key={value} className={styles.period} data-tour={`period-${value}`}>
          <input
            type="radio"
            name="period"
            className="visually-hidden"
            checked={period === value}
            onChange={() => onPeriodChange(value as OverviewPeriod)}
          />
          {label}
        </label>
      ))}
    </fieldset>
  )
}

/** AC0.2: the period ends at the newest record, not at the viewer's clock, and the screen says so. */
function UpTo({ summary, filterOptions, queueHref }: OverviewViewProps) {
  const timeZone = useTimeZone()
  const newest = summary?.to ?? filterOptions?.range.to
  if (!summary) return null
  const welds = total(summary.totals)
  return (
    <p className="muted small">
      {newest ? `Up to ${formatDateTime(newest, timeZone)}, the newest record. ` : 'No records yet. '}
      {welds > 0 && <Link to={queueHref({})}>{formatCount(welds)} welds in this period</Link>}
    </p>
  )
}

function Figures({ summary, queueHref }: { summary: Summary; queueHref: OverviewViewProps['queueHref'] }) {
  const cells = cellGroups(summary.byCell)
  const procedures = procedureGroups(summary.byProcedure)
  const lists = { totals: summary.totals, scale: barScale([...cells, ...procedures]), queueHref }
  return (
    <>
      <Headline summary={summary} queueHref={queueHref} />
      <Tiles summary={summary} queueHref={queueHref} />
      <StatusLegend />
      <TrendChart summary={summary} queueHref={queueHref} />
      <div className={styles.rankings} data-tour="rankings">
        <Ranking
          title="By cell"
          groups={cells}
          {...lists}
          note="Not-verifiable rates are not comparable across source classes: each measures different things."
          mark="by-cell"
        />
        <Ranking title="By procedure" groups={procedures} {...lists} mark="by-procedure" />
      </div>
    </>
  )
}

function Body(props: OverviewViewProps) {
  const { phase, summary } = props
  if (phase === 'error') {
    return (
      <div className={`notice notice-error ${styles.state}`} role="alert">
        <p>{props.errorMessage ?? 'The overview could not be loaded.'}</p>
        <button type="button" className="button" onClick={props.onRetry}>
          Retry
        </button>
      </div>
    )
  }
  if (!summary) {
    return (
      <div role="status" className={styles.tiles}>
        <span className="visually-hidden">Loading the overview</span>
        {[1, 2, 3, 4].map((tile) => (
          <div key={tile} className={`card ${styles.skeleton}`} aria-hidden="true" />
        ))}
      </div>
    )
  }
  if (total(summary.totals) === 0) {
    return (
      <div className={`notice ${styles.state}`}>
        <p>No welds in this period.</p>
        {props.period !== 'all' && (
          <button type="button" className="button" onClick={() => props.onPeriodChange('all')}>
            Show all time
          </button>
        )}
      </div>
    )
  }
  return (
    <div className={phase === 'loading' ? `${styles.figures} ${styles.stale}` : styles.figures}>
      {phase === 'loading' && (
        <p role="status" className="muted small">
          Loading the new period…
        </p>
      )}
      <Figures summary={summary} queueHref={props.queueHref} />
    </div>
  )
}

/** Where attention is needed: what stands out, then rates by day, cell and procedure (R0). */
export function OverviewView(props: OverviewViewProps) {
  return (
    <div className={styles.view}>
      <header className={styles.header}>
        <div>
          <h1>Overview</h1>
          <UpTo {...props} />
        </div>
        <PeriodSwitch period={props.period} onPeriodChange={props.onPeriodChange} />
      </header>
      <Body {...props} />
    </div>
  )
}
