import type { WeldListItem } from '@weld/contracts'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { formatDateTime, formatDuration } from '../../ui/format.ts'
import { IconLabel } from '../../ui/Icon.tsx'
import { SeverityTag } from '../../ui/SeverityTag.tsx'
import { StatusBadge } from '../../ui/StatusBadge.tsx'
import { useTimeZone } from '../../ui/time-zone.ts'
import { DECISION_LABEL, SOURCE_CLASS_LABEL } from '../../ui/vocabulary.ts'
import styles from './QueueTable.module.css'
import { WhyListed } from './WhyListed.tsx'

const COLUMNS = [
  'Status',
  'Why it is listed',
  'Weld',
  'Cell',
  'Procedure',
  'Started',
  'Duration',
  'Clip',
  'Review',
] as const

/*
 * Table roles are spelled out because the narrow layout restyles the elements as blocks, which
 * makes some browsers drop their implicit table semantics.
 */
type CellProps = {
  label: (typeof COLUMNS)[number]
  children: ReactNode
  /** A stop of the tour. */
  mark?: string
}

function Cell({ label, children, mark }: CellProps) {
  return (
    <td role="cell" className={styles.cell} data-tour={mark}>
      {/* Stands in for the column header when the row is a card. */}
      <span className={`eyebrow ${styles.cellLabel}`} aria-hidden="true">
        {label}
      </span>
      <div className={styles.value}>{children}</div>
    </td>
  )
}

function ReviewState({ weld }: { weld: WeldListItem }) {
  // AC4.5: new data after a decision puts the weld back to work; the old decision is context only.
  if (weld.review?.outdated) {
    return (
      <>
        <strong>Decided before new data: needs a new decision</strong>
        <div className="muted">
          Earlier: {DECISION_LABEL[weld.review.decision]} by {weld.review.reviewer}
        </div>
      </>
    )
  }
  if (weld.review) {
    return (
      <>
        <strong>
          <IconLabel name={weld.review.decision}>{DECISION_LABEL[weld.review.decision]}</IconLabel>
        </strong>
        <div className="muted">by {weld.review.reviewer}</div>
      </>
    )
  }
  if (weld.status === 'in_window') return <span>No decision</span>
  return (
    <strong>
      <IconLabel name="awaiting_review">Awaiting review</IconLabel>
    </strong>
  )
}

function Row({ weld, href }: { weld: WeldListItem; href: string }) {
  const timeZone = useTimeZone()
  return (
    <tr
      role="row"
      className={weld.status === 'in_window' ? `${styles.row} ${styles.calm}` : styles.row}
      data-tour="weld-row"
    >
      <Cell label="Status">
        <div className={styles.status}>
          <StatusBadge status={weld.status} />
          {weld.severity && <SeverityTag level={weld.severity} />}
        </div>
      </Cell>
      <Cell label="Why it is listed">
        <WhyListed weld={weld} />
      </Cell>
      <Cell label="Weld">
        {/* The link is stretched over the row, so there is one tab stop and a large target (AC12.1). */}
        <Link to={href} className={styles.link} data-tour="weld-link">
          {weld.weldNo}
        </Link>
        <div className="muted">
          Job {weld.job} · Part {weld.part} · Joint {weld.joint} · Pass {weld.pass}
        </div>
      </Cell>
      <Cell label="Cell">
        {weld.cell.name}
        <div className="muted">
          <IconLabel name={weld.cell.sourceClass}>{SOURCE_CLASS_LABEL[weld.cell.sourceClass]}</IconLabel>
        </div>
      </Cell>
      <Cell label="Procedure">
        {weld.procedure ? (
          <>
            {weld.procedure.code}
            <div className="muted">Revision {weld.procedure.revision}</div>
          </>
        ) : (
          'No procedure'
        )}
      </Cell>
      <Cell label="Started">
        <time dateTime={weld.startedAt}>{formatDateTime(weld.startedAt, timeZone)}</time>
      </Cell>
      <Cell label="Duration">
        <span className="num">{formatDuration(weld.durationMs)}</span>
      </Cell>
      <Cell label="Clip">{weld.hasVideo ? <IconLabel name="video">Available</IconLabel> : 'No clip'}</Cell>
      <Cell label="Review" mark="review-state">
        <ReviewState weld={weld} />
      </Cell>
    </tr>
  )
}

export function QueueTable(props: { items: readonly WeldListItem[]; weldHref: (uid: string) => string }) {
  return (
    <table
      role="table"
      className={`card ${styles.table}`}
      aria-label="Welds in review order"
      data-tour="weld-list"
    >
      <thead role="rowgroup" className={styles.head}>
        <tr role="row">
          {COLUMNS.map((column) => (
            <th key={column} role="columnheader" scope="col">
              {column}
            </th>
          ))}
        </tr>
      </thead>
      <tbody role="rowgroup">
        {/* Server order is the queue order (AC1.1): never sorted here. */}
        {props.items.map((weld) => (
          <Row key={weld.uid} weld={weld} href={props.weldHref(weld.uid)} />
        ))}
      </tbody>
    </table>
  )
}
