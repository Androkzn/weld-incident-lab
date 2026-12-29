import { useRef } from 'react'
import { AWS_LIMITS, CROWD, QUEUE, WELD } from '../../live-test/report.ts'
import { formatDuration } from '../../ui/format.ts'
import styles from './MetricHeading.module.css'

const METRICS = {
  'review-latency': {
    title: 'Review latency',
    question: 'How long does an engineer wait for the evidence?',
    why: 'A flag tells an engineer which weld to open. To understand why it was flagged, they need the evaluation and the sensor traces that go with it. Even a short delay adds up across a shift.',
    measurement: `Your browser opens the same weld ${WELD.runs} times. Each time it requests the record and the signals together. The clock stops after both arrive and the browser verifies that they match the same weld and evaluation. This includes network time and retries, but excludes drawing the chart.`,
    result: `The large number is the median, the middle time when the reads are sorted. Each bar shows one read. Every read must succeed within ${formatDuration(WELD.limitMs)}, so a fast median cannot hide one slow or invalid response.`,
  },
  'parallel-requests': {
    title: 'Parallel requests',
    question: 'What happens when a team opens the queue together?',
    why: 'At a shift change, several engineers may open the list of flagged welds at once. The slowest response shows how long the last engineer waits, even when the others get their lists quickly.',
    measurement: `Choose 1, 5 or 10 users per run. Each user signs in separately. They open the queue at the same time from this browser over the same connection. Run another group to compare results.`,
    result: `Each group shows its slowest valid response. Every request must return the correct queue within ${formatDuration(CROWD.limitMs)}, including time spent retrying. Compare this with ${QUEUE.requests} consecutive reads in Technical checks.`,
  },
  'data-recovery': {
    title: 'Data recovery',
    question: 'Can a lost connection hide a drop in welding current?',
    why: 'A cell can keep welding while its connection drops. The missing readings might contain the exact moment when current fell outside the procedure limits. Until they arrive, the engineer needs to know that the record is incomplete.',
    measurement:
      'The API simulates a two-second gap in a test weld. It closes the record, sends the missing readings late, then sends them again to simulate a retry. It checks the stored values in PostgreSQL and rolls back the test transaction.',
    result:
      'The fraction counts recovered readings against those withheld. A pass requires all readings, zero duplicate readings and a revised evaluation that finds the current drop. The time covers storing the late packet and updating the evaluation. It excludes the outage and the retry.',
  },
}

export function MetricHeading({ id }: { id: keyof typeof METRICS }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const { title, question, why, measurement, result } = METRICS[id]
  return (
    <div className={styles.heading}>
      <h3 id={id}>{title}</h3>
      <button
        type="button"
        className={styles.info}
        aria-label={`About ${title}`}
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="9.25" />
          <path d="M11 11h1v5h1M12 7.7v.1" strokeWidth="2.2" />
        </svg>
      </button>
      <dialog
        ref={dialog}
        aria-label={title}
        className={styles.dialog}
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close()
        }}
      >
        <div className={styles.content}>
          <div className={styles.bar}>
            <strong>{title}</strong>
            <button
              type="button"
              aria-label="Close"
              className={styles.close}
              onClick={() => dialog.current?.close()}
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="m6 6 12 12M18 6 6 18" />
              </svg>
            </button>
          </div>
          <h2>{question}</h2>
          <p>{why}</p>
          <h3>What the test does</h3>
          <p>{measurement}</p>
          {id === 'parallel-requests' && (
            <>
              <h3>Current AWS limits</h3>
              <p>
                The functions in this account share {AWS_LIMITS.concurrency} concurrent Lambda executions in
                this region. If all slots are busy, the browser may have to retry. API Gateway separately
                limits traffic to {AWS_LIMITS.requestsPerSecond} requests per second, with a burst capacity of{' '}
                {AWS_LIMITS.burst} requests.
              </p>
            </>
          )}
          <h3>How to read the result</h3>
          <p>{result}</p>
        </div>
      </dialog>
    </div>
  )
}
