import type { EarlyWarning, EarlyWarnings as Report, Playbook } from '@weld/contracts'
import { useId } from 'react'
import { Link } from 'react-router-dom'
import { Icon } from '../../ui/Icon.tsx'
import { useTimeZone } from '../../ui/time-zone.ts'
import { adviceFor } from '../patterns/advice.ts'
import { PastFixes } from '../patterns/PastFixes.tsx'
import type { QueueFilters } from '../review-queue/contract.ts'
import { dayOf, startOfDay } from '../review-queue/dates.ts'
import styles from './EarlyWarnings.module.css'
import { MarginChart } from './MarginChart.tsx'
import { countOf, firstRuleDay, formatMargin, signalOf, whenUsedUp } from './trend.ts'

export type EarlyWarningsProps = {
  /** Undefined while loading, null when it could not be loaded. */
  report: Report | null | undefined
  /** What this shop does about a cell outside its limits. Undefined while it is not known. */
  playbook: Playbook | undefined
  /** Path of the queue with these filters, dates included. */
  queueHref: (filters: QueueFilters) => string
}

type CardProps = Pick<EarlyWarningsProps, 'playbook' | 'queueHref'> & {
  warning: EarlyWarning
  newest: string
}

function Card({ warning, newest, playbook, queueHref }: CardProps) {
  const titleId = useId()
  const timeZone = useTimeZone()
  const { cell, parameter, limit, marginBeforePct, marginPct, daysLeft, fixedBefore } = warning
  const newestDay = dayOf(newest, timeZone)
  const advice = adviceFor(
    { dimension: 'cell', status: 'out_of_window', findings: [parameter], name: cell.name },
    playbook,
  )
  // Whole calendar days of the shop, the same ones the rule reads (AC18.3).
  const lastDays = { from: startOfDay(firstRuleDay(newestDay), timeZone), to: newest }
  return (
    <article className={styles.card} aria-labelledby={titleId}>
      <div className={styles.words}>
        <header>
          <p className={styles.kicker}>
            <Icon name="in_window" size={14} /> Seen in welds that are still in window
          </p>
          <h3 id={titleId}>
            Cell {cell.name}: {signalOf(warning)} moves towards its {limit} limit
          </h3>
          <p>
            Nine in ten welds kept {formatMargin(marginBeforePct)} of the window as margin two weeks ago, now{' '}
            {formatMargin(marginPct)}.
          </p>
        </header>
        <p className={styles.pace}>
          At this pace it is used up <span className={styles.when}>{whenUsedUp(daysLeft)}.</span>
        </p>
        {advice && (
          <div>
            <h4>What to check</h4>
            <ol>
              {advice.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </div>
        )}
        <PastFixes fixes={fixedBefore} />
        <Link className="button" to={queueHref({ cellId: cell.id, ...lastDays })}>
          Open the welds of {cell.name}
        </Link>
      </div>
      <MarginChart warning={warning} newestDay={newestDay} />
    </article>
  )
}

function statusLine(report: Report | null | undefined): string {
  if (report === undefined) return 'Looking for signals that move towards a limit…'
  if (report === null) return 'The early warning is not available right now.'
  if (report.signals === 0) return 'Not enough welds in the last 14 days to tell.'
  if (report.warnings.length === 0) {
    return `No signal is moving towards a limit. ${countOf(report.signals, 'signal')} looked at, last 14 days.`
  }
  return 'Always the last 14 days.'
}

/** Signals that move towards a limit while their welds are still in window (R18). Flags no weld. */
export function EarlyWarnings({ report, playbook, queueHref }: EarlyWarningsProps) {
  const titleId = useId()
  const newest = report?.newest
  const warnings = newest ? report.warnings : []
  const hasWarnings = warnings.length > 0
  return (
    <section
      className={styles.section}
      aria-labelledby={titleId}
      data-tour={hasWarnings ? 'early-warning' : undefined}
    >
      {/* One line in every state but a warning, so that an answer without one moves nothing below it. */}
      <header className={styles.header}>
        <h2 id={titleId}>Early warning</h2>
        <p
          role={report === undefined ? 'status' : undefined}
          className={hasWarnings ? 'muted small' : undefined}
        >
          {statusLine(report)}
        </p>
      </header>
      {newest &&
        warnings.map((warning) => (
          <Card
            key={`${warning.cell.id} ${warning.parameter} ${warning.limit}`}
            warning={warning}
            newest={newest}
            playbook={playbook}
            queueHref={queueHref}
          />
        ))}
    </section>
  )
}
