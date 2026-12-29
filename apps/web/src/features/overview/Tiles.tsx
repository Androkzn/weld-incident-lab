import type { Summary } from '@weld/contracts'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { formatCount, formatPercent } from '../../ui/format.ts'
import { IconLabel } from '../../ui/Icon.tsx'
import { StatusBadge } from '../../ui/StatusBadge.tsx'
import { SCOPE_LABEL } from '../../ui/vocabulary.ts'
import { FLAGGED, NEEDS_WORK } from '../review-queue/filters.ts'
import type { OverviewViewProps } from './contract.ts'
import styles from './Overview.module.css'
import { describeRate, percent, total } from './rates.ts'

function Tile(props: { label: ReactNode; figure: string; detail: string; to: string; name: string }) {
  const content = (
    <>
      <span className={styles.tileLabel}>{props.label}</span>
      <span className={styles.figure}>{props.figure}</span>
      <span className="muted small">{props.detail}</span>
    </>
  )
  return (
    <Link className={`card ${styles.tile} ${styles.tileLink}`} to={props.to} aria-label={props.name}>
      {content}
    </Link>
  )
}

export function Tiles(props: { summary: Summary; queueHref: OverviewViewProps['queueHref'] }) {
  const { summary, queueHref } = props
  const welds = total(summary.totals)
  const flagged = FLAGGED.reduce((sum, status) => sum + summary.totals[status], 0)
  const rateTile = (status: 'out_of_window' | 'not_verifiable', words: string) => (
    <Tile
      label={<StatusBadge status={status} />}
      figure={formatPercent(percent(summary.totals[status], welds))}
      detail={`${formatCount(summary.totals[status])} of ${formatCount(welds)} welds`}
      to={queueHref({ status: [status] })}
      name={`${words}: ${describeRate(summary.totals[status], welds)}`}
    />
  )
  return (
    <div className={styles.tiles}>
      <Tile
        label={<IconLabel name="awaiting_review">Awaiting review</IconLabel>}
        figure={formatCount(summary.awaitingReview)}
        detail={`of ${formatCount(flagged)} flagged welds`}
        to={queueHref(NEEDS_WORK)}
        name={`Awaiting review: ${formatCount(summary.awaitingReview)} welds`}
      />
      {rateTile('out_of_window', 'Out-of-window rate')}
      {rateTile('not_verifiable', 'Not-verifiable rate')}
      <Tile
        label={<IconLabel name="partial">{SCOPE_LABEL.partial}</IconLabel>}
        figure={formatPercent(percent(summary.partialScope, welds))}
        detail={`${formatCount(summary.partialScope)} of ${formatCount(welds)}: not every parameter measured`}
        to={queueHref({ scope: 'partial' })}
        name={`Partial checks: ${describeRate(summary.partialScope, welds)}`}
      />
    </div>
  )
}
