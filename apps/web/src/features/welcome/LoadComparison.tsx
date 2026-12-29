import { CONCURRENCY, CROWD, type Concurrency, type LiveTestReport } from '../../live-test/report.ts'
import { formatDuration } from '../../ui/format.ts'
import styles from './LiveTest.module.css'

type Props = {
  report: LiveTestReport
  selected: Concurrency
  onSelect: (value: Concurrency) => void
}

/** An isolated group and a group sharing the server with two others are different measurements. */
export function LoadComparison({ report, selected, onSelect }: Props) {
  const scale = Math.max(1, ...Object.values(report.comparisonMs))
  const running = report.phase === 'running'
  const state = report.checks.find(({ id }) => id === 'crowd')?.state
  return (
    <div className={styles.loads} role="group" aria-label="Choose parallel queue requests">
      {CONCURRENCY.map((count) => {
        const ms = report.concurrency === 'all' ? undefined : report.comparisonMs[count]
        const inGroup = report.concurrency === count
        const showCount = inGroup && (state === 'running' || state === 'failed')
        const valid = report.groupCounts[count] ?? 0
        const reading = ms !== undefined ? formatDuration(ms) : showCount ? `${valid}/${count}` : null
        return (
          <button
            key={count}
            type="button"
            disabled={running}
            aria-pressed={selected === count}
            aria-label={`${count} ${count === 1 ? 'request' : 'requests'} · ${reading ?? 'no measurement'}`}
            onClick={() => onSelect(count)}
            data-late={ms !== undefined ? ms > CROWD.limitMs : showCount && state === 'failed'}
          >
            <strong>{count}</strong>
            <span className={styles.track} aria-hidden="true">
              {ms !== undefined && <i style={{ width: `${(ms / scale) * 100}%` }} />}
            </span>
            <span>{reading ?? '–'}</span>
          </button>
        )
      })}
    </div>
  )
}
