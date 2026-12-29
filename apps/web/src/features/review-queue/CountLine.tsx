import type { Totals } from '@weld/contracts'
import { useId, type ReactNode } from 'react'
import { formatCount } from '../../ui/format.ts'
import { Icon } from '../../ui/Icon.tsx'
import { StatusBadge } from '../../ui/StatusBadge.tsx'
import { StatusSketch } from '../../ui/StatusLegend.tsx'
import { STATUS_LABEL, STATUS_MEANING } from '../../ui/vocabulary.ts'
import styles from './CountLine.module.css'
import type { QueueFilters } from './contract.ts'
import { CHECK_STATUSES, isNeedsWork, isOnlyStatus, NEEDS_WORK, withFilter } from './filters.ts'

/** Filters the counts know nothing of: they are those of the whole shop in the chosen period. */
const LIST_ONLY = ['cellId', 'wpsId', 'procedureLinked', 'scope', 'hasVideo', 'find'] as const

type Props = {
  totals: Totals
  filters: QueueFilters
  onFiltersChange: (next: QueueFilters) => void
}

type CountProps = {
  label: string
  count: number
  meaning: string
  selected: boolean
  onSelect: () => void
  picture: ReactNode
  /** Shown instead of the plain label. */
  badge?: ReactNode
  /** A stop of the tour. */
  mark?: string
}

function Count({ label, count, meaning, selected, onSelect, picture, badge, mark }: CountProps) {
  const meaningId = useId()
  return (
    <button
      type="button"
      className={styles.count}
      aria-label={`${label} ${formatCount(count)}`}
      aria-describedby={meaningId}
      aria-pressed={selected}
      data-tour={mark}
      onClick={onSelect}
    >
      <span className={styles.picture}>{picture}</span>
      <span className={styles.label}>{badge ?? label}</span>
      <strong className="num">{formatCount(count)}</strong>
      <span id={meaningId} className={styles.meaning}>
        {meaning}
      </span>
    </button>
  )
}

/** The counts in one row, each with what it means and a shortcut to the welds it counts. */
export function CountLine({ totals, filters, onFiltersChange }: Props) {
  return (
    <div className={styles.line} role="group" aria-label="Counts">
      <Count
        label="Awaiting review"
        count={totals.awaitingReview}
        meaning="Out of window or not verifiable, and nobody has decided on them yet."
        selected={isNeedsWork(filters)}
        onSelect={() => onFiltersChange(NEEDS_WORK)}
        picture={<Icon name="awaiting_review" size={24} />}
        mark="awaiting-review"
      />
      {CHECK_STATUSES.map((status) => {
        const selected = isOnlyStatus(filters, status)
        return (
          <Count
            key={status}
            label={STATUS_LABEL[status]}
            count={totals.totals[status]}
            meaning={STATUS_MEANING[status]}
            selected={selected}
            onSelect={() => onFiltersChange(withFilter(filters, 'status', selected ? undefined : [status]))}
            picture={<StatusSketch status={status} />}
            badge={<StatusBadge status={status} />}
          />
        )
      })}
      {LIST_ONLY.some((name) => filters[name] !== undefined) && (
        <p className={`muted small ${styles.scope}`}>
          These counts are for the whole shop. The list below is narrowed further.
        </p>
      )}
    </div>
  )
}
