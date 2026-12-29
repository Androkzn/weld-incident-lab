import { formatCount } from '../../ui/format.ts'
import { WINDOW_MEANING } from '../../ui/vocabulary.ts'
import type { ReviewQueueViewProps } from './contract.ts'
import { CountLine } from './CountLine.tsx'
import { FilterBar } from './FilterBar.tsx'
import { isNeedsWork } from './filters.ts'
import { QueueTable } from './QueueTable.tsx'
import styles from './ReviewQueueView.module.css'

export type { QueueFilters, ReviewQueueViewProps } from './contract.ts'

const SKELETON_ROWS = [1, 2, 3, 4, 5]

function Empty({ filters, onFiltersChange }: Pick<ReviewQueueViewProps, 'filters' | 'onFiltersChange'>) {
  const needsWork = isNeedsWork(filters)
  return (
    <div className={`notice ${styles.state}`}>
      <p>{needsWork ? 'No flagged weld is waiting for a decision.' : 'No welds match these filters.'}</p>
      <button type="button" className="button" onClick={() => onFiltersChange({})}>
        {needsWork ? 'Show all welds' : 'Clear filters'}
      </button>
    </div>
  )
}

function Results(props: ReviewQueueViewProps) {
  const { items, phase, hasMore, loadingMore } = props
  if (phase === 'loading') {
    return (
      <div className="card card-body" role="status">
        <span className="visually-hidden">Loading welds</span>
        {SKELETON_ROWS.map((row) => (
          <div key={row} className={styles.skeleton} aria-hidden="true" />
        ))}
      </div>
    )
  }
  if (phase === 'error') {
    return (
      <div className={`notice notice-error ${styles.state}`} role="alert">
        <p>{props.errorMessage ?? 'The review queue could not be loaded.'}</p>
        <button type="button" className="button" onClick={props.onRetry}>
          Retry
        </button>
      </div>
    )
  }
  if (items.length === 0) return <Empty filters={props.filters} onFiltersChange={props.onFiltersChange} />
  return (
    <>
      <QueueTable items={items} weldHref={props.weldHref} />
      <div className={styles.more}>
        <p className="muted small" role="status">
          Showing {formatCount(items.length)} {items.length === 1 ? 'weld' : 'welds'}
          {hasMore ? ', more available' : ''}
        </p>
        {hasMore && (
          <button type="button" className="button" disabled={loadingMore} onClick={props.onLoadMore}>
            {loadingMore ? 'Loading more…' : 'Load more'}
          </button>
        )}
      </div>
    </>
  )
}

/** The review queue: which welds need a person, and why. Its other end: what a person has decided. */
export function ReviewQueueView(props: ReviewQueueViewProps) {
  const { totals, filterOptions, phase, filters, onFiltersChange } = props
  const decided = filters.review === 'reviewed'
  return (
    <div className={styles.view}>
      <header className={styles.header}>
        <h1>{decided ? 'Decided welds' : 'Review queue'}</h1>
        {decided && (
          // AC4.5: a weld evaluated again since its decision is not here, it is back in the queue.
          <p className="muted small">
            Welds with a decision on their current evaluation. Open one to see who decided, when, and on what
            evidence.
          </p>
        )}
        {isNeedsWork(filters) && (
          // AC1.5: the reader must know the list is narrowed before trusting it is complete.
          <p className="muted small">Showing flagged welds without a decision on their current evaluation.</p>
        )}
        <p className="muted small">{WINDOW_MEANING}</p>
      </header>
      {props.insights}
      {totals ? (
        <CountLine totals={totals} filters={filters} onFiltersChange={onFiltersChange} />
      ) : (
        <p className="muted small">
          {totals === null || phase === 'error' ? 'Counts are not available.' : 'Loading counts…'}
        </p>
      )}
      <FilterBar filters={filters} filterOptions={filterOptions} onFiltersChange={onFiltersChange} />
      <Results {...props} />
    </div>
  )
}
