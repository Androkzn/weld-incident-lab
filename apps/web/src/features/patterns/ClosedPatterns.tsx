import type { ClosedPattern } from '@weld/contracts'
import { formatCount, formatDateTime } from '../../ui/format.ts'
import { Icon } from '../../ui/Icon.tsx'
import { useTimeZone } from '../../ui/time-zone.ts'
import { STATUS_LABEL } from '../../ui/vocabulary.ts'
import { nameOf } from './advice.ts'
import styles from './Patterns.module.css'

function since({ hasReturned, weldsSince, flaggedSince, status }: ClosedPattern): string {
  if (hasReturned) return 'It came back: see above.'
  if (weldsSince === 0) return 'Watching. No weld has come in since.'
  return `Watching. ${formatCount(flaggedSince)} of ${formatCount(weldsSince)} welds since ${STATUS_LABEL[status].toLowerCase()}.`
}

/** What was fixed, by whom, and whether it held (AC17.3). Nothing here can be changed or removed. */
export function ClosedPatterns({ closed }: { closed: readonly ClosedPattern[] }) {
  const timeZone = useTimeZone()
  if (closed.length === 0) return null
  return (
    <section className={styles.closed} aria-label="Fixed causes">
      <h3>Fixed causes</h3>
      <ul>
        {closed.map((entry) => (
          <li key={`${entry.status} ${nameOf(entry)}`}>
            <Icon name={entry.hasReturned ? entry.status : 'accept'} />
            <div>
              <p>
                <strong>{nameOf(entry)}</strong> ({STATUS_LABEL[entry.status].toLowerCase()}): {entry.note}
              </p>
              <p className="muted small">
                {entry.closedBy} · {formatDateTime(entry.closedAt, timeZone)} · {since(entry)}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
