import type { Finding, Pattern, PatternReport } from '@weld/contracts'
import { useId } from 'react'
import { Link } from 'react-router-dom'
import { formatCount, formatPercent } from '../../ui/format.ts'
import { Icon } from '../../ui/Icon.tsx'
import { PARAMETER_LABEL, REASON_LABEL } from '../../ui/vocabulary.ts'
import type { QueueFilters } from '../review-queue/contract.ts'
import { ClosedPatterns } from './ClosedPatterns.tsx'
import { CloseForm } from './CloseForm.tsx'
import { adviceFor, filtersOf, nameOf, perWeek, sharedBy } from './advice.ts'
import styles from './Patterns.module.css'

export type PatternsProps = {
  /** Undefined while loading, null when it could not be loaded. */
  report: PatternReport | null | undefined
  /** The period in words, such as "the last 30 days". */
  period: string
  /** Path of the queue with these filters, for the period of the report. */
  queueHref: (filters: QueueFilters) => string
  /** Closes a pattern because its cause is fixed. Left out for a role that may not. Rejects with the reason. */
  onClose?: (pattern: Pattern, note: string) => Promise<void>
}

const FINDING_LABEL: Record<Finding, string> = { ...PARAMETER_LABEL, ...REASON_LABEL }

const percent = (part: number, whole: number): number => (whole === 0 ? 0 : (part / whole) * 100)

function listed(findings: readonly Finding[]): string {
  const [first = '', ...rest] = findings.map((finding) => FINDING_LABEL[finding])
  const words = [first, ...rest.map((label) => label.toLowerCase())]
  return words.length < 2 ? first : `${words.slice(0, -1).join(', ')} or ${words.at(-1)}`
}

function timesAsOften(rate: number, otherRate: number): string {
  if (otherRate === 0) return 'All other welds had none'
  const times = rate / otherRate
  return `${times < 10 ? times.toFixed(1).replace(/\.0$/, '') : Math.round(times)} times the rate of all other welds`
}

function Bars({ rate, otherRate }: { rate: number; otherRate: number }) {
  const rows = [
    { label: 'Here', value: rate, className: styles.here },
    { label: 'All others', value: otherRate, className: styles.others },
  ]
  return (
    <dl className={styles.bars}>
      {rows.map(({ label, value, className }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>
            <span className={`${styles.bar} ${className}`} style={{ width: `${(value / rate) * 70}%` }} />
            {formatPercent(value)}
          </dd>
        </div>
      ))}
    </dl>
  )
}

function Card({
  pattern,
  report,
  queueHref,
  onClose,
}: { pattern: Pattern } & PatternsProps & { report: PatternReport }) {
  const titleId = useId()
  const { status, findings, flagged, welds, otherFlagged, otherWelds, cells, factor, returned } = pattern
  const rate = percent(flagged, welds)
  const otherRate = percent(otherFlagged, otherWelds)
  const { look, steps, example } = adviceFor(pattern)
  const week = perWeek(pattern, report)
  const isOut = status === 'out_of_window'
  return (
    <article
      className={`${styles.card} ${isOut ? styles.out : styles.unverified}`}
      aria-labelledby={titleId}
      data-tour="pattern"
    >
      <header>
        <p className={styles.shared}>
          <Icon name={status} size={14} /> {sharedBy(pattern)}
        </p>
        <h3 id={titleId}>{nameOf(pattern)}</h3>
        {returned && (
          <p className={styles.returned}>
            <strong>It came back.</strong> Fixed before by {returned.closedBy}: {returned.note}
          </p>
        )}
        <p>
          {listed(findings)} {isOut ? 'outside the limits' : 'in the record'} in {formatCount(flagged)} of{' '}
          {formatCount(welds)} welds. <strong>{timesAsOften(rate, otherRate)}.</strong>
        </p>
      </header>
      <Bars rate={rate} otherRate={otherRate} />
      {factor.dimension !== 'cell' && (
        <ul className={styles.cells} aria-label="Flagged welds by cell">
          {cells
            .filter((entry) => entry.flagged > 0)
            .map((entry) => (
              <li key={entry.cell.id} className="tag">
                {entry.cell.name}: {formatCount(entry.flagged)}
              </li>
            ))}
        </ul>
      )}
      <div className={styles.advice} data-tour="pattern-steps">
        <h4>Where to look first</h4>
        <p>{look}</p>
        <h4>What to do next</h4>
        <ol>
          {steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </div>
      <footer>
        {week && (
          <p className={styles.week}>
            <strong>If nothing changes:</strong> about {formatCount(week.expected)} such welds a week. At the
            rate of the others it would be {formatCount(week.ordinary)}.
          </p>
        )}
        <Link className="button" to={queueHref(filtersOf(pattern))} data-tour="pattern-welds">
          Open these {formatCount(flagged)} welds
        </Link>
        {onClose && (
          <CloseForm name={nameOf(pattern)} example={example} onClose={(note) => onClose(pattern, note)} />
        )}
      </footer>
    </article>
  )
}

function Summary({ report, period }: { report: PatternReport; period: string }) {
  const { patterns, covered, flagged, closed } = report
  if (patterns.length === 0 && closed.length > 0) {
    return <p className={styles.lead}>Nothing else stands out: every cause found in {period} is fixed.</p>
  }
  if (patterns.length === 0) {
    return (
      <p>
        Nothing stands out among the {formatCount(flagged)} flagged welds of {period}: no cell, procedure or
        software version is behind an unusual share of them.
      </p>
    )
  }
  return (
    <p className={styles.lead}>
      <strong>
        {formatCount(covered)} of the {formatCount(flagged)} flagged welds
      </strong>{' '}
      of {period} share{' '}
      {patterns.length === 1 ? 'one thing' : `one of ${formatCount(patterns.length)} things`}. Check{' '}
      {patterns.length === 1 ? 'it' : 'these'} before opening welds one by one.
    </p>
  )
}

/** What flagged welds have in common, and what to do about it (R16). */
export function Patterns(props: PatternsProps) {
  const { report } = props
  const titleId = useId()
  return (
    <section
      className={styles.patterns}
      aria-labelledby={titleId}
      data-tour={report !== undefined ? 'patterns' : undefined}
    >
      <header className={styles.header}>
        <h2 id={titleId}>What the flagged welds have in common</h2>
        {report === undefined && <p role="status">Comparing cells, procedures and software versions…</p>}
        {report === null && <p>The comparison is not available right now. Everything below is complete.</p>}
        {report && <Summary report={report} period={props.period} />}
      </header>
      {report && report.patterns.length > 0 && (
        <>
          <div className={styles.cards}>
            {report.patterns.map((pattern) => (
              <Card
                key={`${pattern.status} ${nameOf(pattern)}`}
                {...props}
                report={report}
                pattern={pattern}
              />
            ))}
          </div>
          <p className={styles.rule}>
            A lead, not a proven cause. Named when a rate is at least twice that of all other welds, with 10
            flagged welds or more, and too far above it to be chance.
          </p>
        </>
      )}
      {report && <ClosedPatterns closed={report.closed} />}
    </section>
  )
}
