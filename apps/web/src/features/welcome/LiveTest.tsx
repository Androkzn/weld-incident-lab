import { useState, type ReactNode } from 'react'
import {
  AWS_LIMITS,
  CROWD,
  median,
  QUEUE,
  WELD,
  type Concurrency,
  type CheckId,
  type CheckReport,
  type LiveTestReport,
} from '../../live-test/report.ts'
import { formatCount, formatDuration } from '../../ui/format.ts'
import type { WelcomeViewProps } from './contract.ts'
import { LoadComparison } from './LoadComparison.tsx'
import { MetricHeading } from './MetricHeading.tsx'
import { SectionHeading } from './SectionHeading.tsx'
import styles from './LiveTest.module.css'

type Requirement = {
  text: string
  /** What is tried. It stands where the result will be, until there is one. */
  attempt: string
}

const REQUIREMENTS: Record<CheckId, Requirement> = {
  queue: {
    text: `The review queue answers every time within ${formatDuration(QUEUE.limitMs)}.`,
    attempt: `${QUEUE.requests} requests, one after another.`,
  },
  crowd: {
    text: `Each selected queue request returns within ${formatDuration(CROWD.limitMs)}.`,
    attempt: 'One session per user, from this browser.',
  },
  weld: {
    text: `The weld record and matching signals arrive within ${formatDuration(WELD.limitMs)} each time.`,
    attempt: `${WELD.runs} reads, with both requests sent together.`,
  },
  excursion: {
    text: 'A drop of the current is found, exactly where it happened.',
    attempt: 'A small weld whose current drops for two seconds.',
  },
  repeated_data: {
    text: 'Data sent twice is stored once.',
    attempt: 'The same weld, sent a second time.',
  },
  lost_data: {
    text: 'Where data is lost, the system says so and does not guess.',
    attempt: 'A weld with two seconds of readings missing.',
  },
  late_data: {
    text: 'Data that arrives late corrects the result.',
    attempt: 'The missing readings, sent after the weld was closed.',
  },
  contradictory_data: {
    text: 'If two readings contradict each other, neither is believed.',
    attempt: 'Two different readings for the same moment.',
  },
  repeated_decision: {
    text: 'A decision sent twice is recorded once.',
    attempt: 'The same decision, sent a second time.',
  },
  outdated_decision: {
    text: 'A decision based on an outdated result is refused.',
    attempt: 'A decision on a result that has been replaced by a newer one.',
  },
  evidence: {
    text: 'A signed record cannot be changed unnoticed.',
    attempt: 'Your browser checks the signature, changes one character and checks again.',
  },
  other_shop: {
    text: 'One shop cannot open a weld of another.',
    attempt: 'The other shop asks for this weld by its exact ID.',
  },
  other_role: {
    text: 'Only a quality engineer can record a decision.',
    attempt: 'A production manager sends a complete, valid decision.',
  },
  changed_token: {
    text: 'A forged sign-in is refused.',
    attempt: 'A real sign-in, with one character changed.',
  },
}

type Group = {
  title: string
  note: string
  ids: CheckId[]
  /** The server's sentences are the longest. */
  long?: boolean
}

const SPEED: Group = {
  title: 'Speed',
  note: 'round trips from your browser',
  ids: ['queue', 'crowd', 'weld'],
}
const FAULTS: Group = {
  title: 'Shop-floor faults',
  note: 'sent into the real database, then taken back',
  ids: ['excursion', 'repeated_data', 'lost_data', 'late_data', 'contradictory_data'],
  long: true,
}
const DECISIONS: Group = {
  title: 'Decisions and evidence',
  note: 'what an auditor relies on',
  ids: ['repeated_decision', 'outdated_decision', 'evidence'],
}
const ACCESS: Group = {
  title: 'Access',
  note: 'three attempts that have to be refused',
  ids: ['other_shop', 'other_role', 'changed_token'],
}

/** The words judge the system, never a weld (D11). */
const STATE_WORD: Record<CheckReport['state'], string> = {
  waiting: 'Waiting',
  running: 'Running',
  passed: 'Passed',
  failed: 'Failed',
}

const NOTHING_YET = '–'

/** A line does not break between a number and its unit. */
const withUnits = (text: string): string => text.replace(/(\d) (ms|s|A)\b/g, '$1\u00a0$2')

type State = CheckReport['state']

function checkState(report: LiveTestReport, id: CheckId): State {
  return report.checks.find((check) => check.id === id)?.state ?? 'waiting'
}

function ReviewLatency({ report }: { report: LiveTestReport }) {
  const { reviewMs } = report
  const state = checkState(report, 'weld')
  const scale = Math.max(1, ...reviewMs)
  return (
    <article className={styles.metric} aria-labelledby="review-latency">
      <MetricHeading id="review-latency" />
      <div className={styles.body}>
        <div>
          <p className={styles.value}>
            <strong>{reviewMs.length ? formatDuration(median(reviewMs)) : NOTHING_YET}</strong>
            median
          </p>
          <p>
            Weld record and signals · {reviewMs.length} of {WELD.runs} reads
          </p>
        </div>
        <ol className={styles.times} aria-label="Time for each read">
          {Array.from({ length: WELD.runs }, (_, index) => {
            const ms = reviewMs[index]
            return (
              <li key={index} data-late={ms !== undefined && ms > WELD.limitMs}>
                <div aria-hidden="true">
                  {ms !== undefined && <i style={{ height: `${(ms / scale) * 100}%` }} />}
                </div>
                <span>{ms === undefined ? NOTHING_YET : formatDuration(ms)}</span>
              </li>
            )
          })}
        </ol>
        <p className={styles.foot} data-state={state}>
          <StateIcon state={state} />
          <strong>{STATE_WORD[state]}</strong>
          <span>Target ≤ {formatDuration(WELD.limitMs)} per read</span>
        </p>
      </div>
    </article>
  )
}

function DataRecovery({ report }: { report: LiveTestReport }) {
  const { recovery } = report
  const outage = checkState(report, 'lost_data')
  const late = checkState(report, 'late_data')
  // Only the second trial holds back a packet and sends it after close (AC7.2).
  const sync: State = late === 'passed' && !recovery?.passed ? 'failed' : late
  const state = outage === 'passed' ? sync : outage
  const steps: { label: string; state: State }[] = [
    { label: 'Outage', state: outage },
    { label: 'Buffered', state: recovery ? 'passed' : sync },
    { label: 'Synced', state: sync === 'running' ? 'waiting' : sync },
  ]
  return (
    <article className={styles.metric} aria-labelledby="data-recovery">
      <MetricHeading id="data-recovery" />
      <div className={styles.body}>
        <div>
          <p className={styles.value}>
            <strong>
              {recovery
                ? `${formatCount(recovery.recovered)} / ${formatCount(recovery.expected)}`
                : NOTHING_YET}
            </strong>
            readings recovered
          </p>
          <p>Simulated outage during welding</p>
        </div>
        <ol className={styles.steps} aria-label="Simulated recovery stages">
          {steps.map((step) => (
            <li key={step.label} data-state={step.state}>
              <StateIcon state={step.state} />
              {step.label}
              <span className="visually-hidden"> {STATE_WORD[step.state]}</span>
            </li>
          ))}
        </ol>
        <p className={styles.foot} data-state={state}>
          <StateIcon state={state} />
          <strong>{STATE_WORD[state]}</strong>
          {recovery && (
            <span>
              {formatCount(recovery.duplicates)} {recovery.duplicates === 1 ? 'duplicate' : 'duplicates'} ·{' '}
              {formatDuration(recovery.durationMs)} to apply
            </span>
          )}
        </p>
      </div>
    </article>
  )
}

function Outcome({ report }: { report: LiveTestReport }) {
  const { phase, checks, totalMs } = report
  const failed = checks.filter((check) => check.state === 'failed').length
  const passed = checks.filter((check) => check.state === 'passed').length
  return (
    <p className={styles.outcome} role="status" data-failed={failed > 0}>
      {phase === 'not_run' && `${checks.length} checks from your browser`}
      {phase === 'running' && `Running ${checks.length} checks…`}
      {phase === 'finished' && (
        <>
          <strong>
            {passed} of {checks.length} checks passed
          </strong>
          {failed > 0
            ? `${failed} failed. See technical checks.`
            : totalMs !== null && `Completed in ${formatDuration(totalMs)}`}
        </>
      )}
    </p>
  )
}

const BUTTON: Record<LiveTestReport['phase'], { label: string; icon: ReactNode }> = {
  not_run: { label: 'Run the live test', icon: <path d="M7 4.5v15l12-7.5z" fill="currentColor" /> },
  running: { label: 'Running…', icon: <path d="M12 3.5a8.5 8.5 0 1 1-8.5 8.5" /> },
  finished: { label: 'Run again', icon: <path d="M19.5 12a7.5 7.5 0 1 1-2.4-5.5M19.8 3.6v4.2h-4.2" /> },
}

function StateIcon({ state }: { state: CheckReport['state'] }) {
  return (
    <svg className={styles.icon} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      {state === 'running' && <path d="M12 2a10 10 0 0 1 10 10" />}
      {state === 'passed' && <path d="m7.5 12.4 3.1 3.1 6-6.6" />}
      {state === 'failed' && <path d="m8.5 8.5 7 7M15.5 8.5l-7 7" />}
    </svg>
  )
}

function Check({ check }: { check: CheckReport }) {
  const { state, figure, observed } = check
  const { text, attempt } = REQUIREMENTS[check.id]
  return (
    <li className={styles.check} data-state={state}>
      <StateIcon state={state} />
      <p className={styles.requirement}>{withUnits(text)}</p>
      <p className={styles.result}>
        <strong>{STATE_WORD[state]}</strong> <span>{withUnits(observed || attempt)}</span>
      </p>
      <p className={styles.figure}>
        {figure ? (
          <>
            <strong>{figure.value}</strong> <span>{figure.label}</span>
          </>
        ) : (
          <strong aria-hidden="true">{NOTHING_YET}</strong>
        )}
      </p>
    </li>
  )
}

function Checks({ group, checks }: { group: Group; checks: CheckReport[] }) {
  return (
    <div className={styles.group} data-long={group.long}>
      <div>
        <h3>{group.title}</h3>
        <p>{group.note}</p>
      </div>
      <ul>
        {checks
          .filter((check) => group.ids.includes(check.id))
          .map((check) => (
            <Check key={check.id} check={check} />
          ))}
      </ul>
    </div>
  )
}

export function LiveTest({ report, system, onRun }: WelcomeViewProps['liveTest']) {
  const [selected, setSelected] = useState<Concurrency>(
    report.concurrency === 'all' ? CROWD.requests : report.concurrency,
  )
  // A mock build intercepts fetch, so it cannot report live measurements.
  if (import.meta.env.VITE_MOCK) {
    return (
      <section className={styles.band} aria-labelledby="live-test">
        <div className={styles.inner}>
          <SectionHeading id="live-test" title="Live test">
            Live measurements are unavailable in mock mode. Connect to the API to run these checks.
          </SectionHeading>
        </div>
      </section>
    )
  }
  const current = selected === report.concurrency
  const state = current ? checkState(report, 'crowd') : 'waiting'
  const slowest = report.concurrency === 'all' ? undefined : report.comparisonMs[selected]
  const { checks, phase, wakeUpMs } = report
  const { label, icon } = BUTTON[phase]
  return (
    <section className={styles.band} aria-labelledby="live-test">
      <div className={styles.inner}>
        <div className={styles.head}>
          <SectionHeading id="live-test" title="Live test">
            Choose a load and run 14 checks against {system}. Your browser measures each response. Test welds
            are rolled back.
          </SectionHeading>
          <div className={styles.start}>
            <Outcome report={report} />
            <button
              type="button"
              aria-disabled={phase === 'running'}
              data-phase={phase}
              onClick={phase === 'running' ? undefined : () => onRun(selected)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                {icon}
              </svg>
              {label}
            </button>
          </div>
        </div>
        <div className={styles.metrics}>
          <ReviewLatency report={report} />
          <article className={styles.metric} aria-labelledby="parallel-requests">
            <MetricHeading id="parallel-requests" />
            <div className={styles.body}>
              <div>
                <p className={styles.value}>
                  <strong>{slowest === undefined ? NOTHING_YET : formatDuration(slowest)}</strong>
                  slowest queue response
                </p>
                <p>
                  {selected} {selected === 1 ? 'user' : 'users'} · AWS account limit of{' '}
                  {AWS_LIMITS.concurrency} concurrent Lambda calls
                </p>
              </div>
              <LoadComparison report={report} selected={selected} onSelect={setSelected} />
              <p className={styles.foot} data-state={state}>
                <StateIcon state={state} />
                <strong>{STATE_WORD[state]}</strong>
                <span>
                  {state === 'waiting'
                    ? 'Target ≤ ' + formatDuration(CROWD.limitMs)
                    : `${report.crowdMs.length} of ${selected} valid`}
                </span>
              </p>
            </div>
          </article>
          <DataRecovery report={report} />
        </div>
        <details className={styles.technical}>
          <summary>Technical checks</summary>
          {wakeUpMs !== null && (
            <p>Warm-up took {formatDuration(wakeUpMs)} and is excluded from the latency results.</p>
          )}
          <div className={styles.columns}>
            <div>
              <Checks group={SPEED} checks={checks} />
              <Checks group={FAULTS} checks={checks} />
            </div>
            <div>
              <Checks group={DECISIONS} checks={checks} />
              <Checks group={ACCESS} checks={checks} />
            </div>
          </div>
        </details>
      </div>
    </section>
  )
}
