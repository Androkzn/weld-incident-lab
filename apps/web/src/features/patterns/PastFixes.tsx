import type { PastFix } from '@weld/contracts'
import { formatDateTime } from '../../ui/format.ts'
import { useTimeZone } from '../../ui/time-zone.ts'
import { nameOf } from './advice.ts'
import styles from './PastFixes.module.css'

/** What this shop did before about the same kind of trouble (AC19.4). */
export function PastFixes({ fixes }: { fixes: readonly PastFix[] }) {
  const timeZone = useTimeZone()
  if (fixes.length === 0) return null
  return (
    <section className={styles.past} aria-label="Fixed before">
      <h4>Fixed before</h4>
      <ul>
        {fixes.map((fix) => (
          <li key={`${nameOf(fix)} ${fix.closedAt}`}>
            <p>
              <strong>{nameOf(fix)}:</strong> {fix.note}
            </p>
            <p className="muted small">
              {fix.closedBy} · {formatDateTime(fix.closedAt, timeZone).slice(0, 10)}
            </p>
          </li>
        ))}
      </ul>
    </section>
  )
}
