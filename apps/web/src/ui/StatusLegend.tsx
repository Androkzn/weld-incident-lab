import { CheckStatus } from '@weld/contracts'
import styles from './StatusLegend.module.css'
import { STATUS_LABEL, STATUS_MEANING, WINDOW_MEANING } from './vocabulary.ts'

const CALM = 'M2 19 8 15l6 6 6-4 6 3 6-5 6 5 6-4 6 5 6-5 4 2'
const START = 'M2 19 8 15l6 6 6-4'

/**
 * What a status looks like on a chart: the band is the window, the line is the reading. Without a
 * status it shows the window alone.
 */
export function StatusSketch({ status }: { status?: CheckStatus }) {
  return (
    <svg className={styles.sketch} width="64" height="36" viewBox="0 0 64 36" aria-hidden="true">
      <rect className={styles.band} y="10" width="64" height="16" />
      <path className={styles.limit} d="M0 10h64M0 26h64" />
      {status === 'out_of_window' && (
        <>
          <path className={styles.reading} d={`${START} 4-7M40 10l4 9 6-5 6 6 6-4`} />
          <path className={styles.outside} d="M24 10 28.5 3l7 .5L40 10" />
        </>
      )}
      {status === 'not_verifiable' && (
        <>
          <path className={styles.reading} d={`${START} 3 2M43 17l6 4 6-6 7 4`} />
          <rect className={styles.unknown} x="25.5" y="2" width="15" height="32" rx="2" />
          <path className={styles.question} d="M30 15a3 3 0 1 1 4.4 2.7c-1 .5-1.4 1-1.4 2M33 23.5v.01" />
        </>
      )}
      {status === 'in_window' && <path className={styles.calm} d={CALM} />}
    </svg>
  )
}

/** What a window and the three statuses are, for someone who has never read a welding procedure. */
export function StatusLegend() {
  const entries = [
    { status: undefined, label: 'Window', meaning: WINDOW_MEANING },
    ...CheckStatus.options.map((status) => ({
      status,
      label: STATUS_LABEL[status],
      meaning: STATUS_MEANING[status],
    })),
  ]
  return (
    <ul className={styles.legend} aria-label="What the statuses mean">
      {entries.map(({ status, label, meaning }) => (
        <li key={label}>
          <StatusSketch status={status} />
          <div>
            <strong>{label}</strong>
            <p>{meaning}</p>
          </div>
        </li>
      ))}
    </ul>
  )
}
