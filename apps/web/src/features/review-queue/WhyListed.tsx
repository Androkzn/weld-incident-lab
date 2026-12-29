import type { WeldListItem } from '@weld/contracts'
import { Fragment } from 'react'
import { formatDuration, formatPercent } from '../../ui/format.ts'
import { Icon, IconLabel, type IconName } from '../../ui/Icon.tsx'
import { PARAMETER_LABEL, REASON_LABEL, REASON_MEANING, SCOPE_LABEL } from '../../ui/vocabulary.ts'
import styles from './QueueTable.module.css'

function Unverified({ entries }: { entries: WeldListItem['notVerifiable'] }) {
  return (
    <ul className={styles.reasons}>
      {entries.map(({ parameter, reason }) => (
        <li key={parameter} title={REASON_MEANING[reason]}>
          <IconLabel name={reason}>
            {PARAMETER_LABEL[parameter]}: {REASON_LABEL[reason]}
          </IconLabel>
        </li>
      ))}
    </ul>
  )
}

/** An excursion is named by its length; a weld flagged only by share has none (D8a, AC2.11). */
function Excursions({ weld }: { weld: WeldListItem }) {
  const names = weld.flagged.map((parameter, index) => (
    <Fragment key={parameter}>
      {index > 0 && ', '}
      <Icon name={parameter} size={14} /> {PARAMETER_LABEL[parameter]}
    </Fragment>
  ))
  if (weld.longestExcursionMs === 0) {
    const share = formatPercent(weld.maxOutsidePct)
    const phrase =
      weld.flagged.length > 1
        ? `outside their windows up to ${share} of the time, in short bursts`
        : `outside its window ${share} of the time, in short bursts`
    return (
      <span>
        <strong>{names}</strong> {phrase}
      </span>
    )
  }
  return (
    <>
      <strong>{names}</strong>
      <span>Longest excursion {formatDuration(weld.longestExcursionMs)}</span>
      {weld.worstDeviationPct !== null && (
        <span title="How far the furthest reading was past its limit, compared with the width of the window">
          Furthest reading {formatPercent(weld.worstDeviationPct)} of the window width past the limit
        </span>
      )}
    </>
  )
}

function Finding({ weld }: { weld: WeldListItem }) {
  if (weld.status === 'out_of_window') {
    return (
      <>
        <Excursions weld={weld} />
        {weld.notVerifiable.length > 0 && (
          <>
            <span className="muted">Also not verifiable</span>
            <Unverified entries={weld.notVerifiable} />
          </>
        )}
      </>
    )
  }
  if (weld.status === 'not_verifiable') {
    // D10: a record with no parameter in scope is not verifiable because nothing was checked.
    if (weld.notVerifiable.length === 0) return <span>No parameter was checked</span>
    return <Unverified entries={weld.notVerifiable} />
  }
  return <span>No excursion found</span>
}

/** Why the weld is in the queue, in words (AC1.4), with the facts that qualify the record. */
export function WhyListed({ weld }: { weld: WeldListItem }) {
  const tags: [IconName, string][] = []
  if (weld.scope === 'partial') tags.push(['partial', SCOPE_LABEL.partial])
  if (weld.revisedAfterLateData) tags.push(['revised', 'Revised after late data'])
  if (!weld.rawAvailable) tags.push(['expired', 'Raw telemetry expired'])
  return (
    <div className={styles.why} data-tour="why-listed">
      <Finding weld={weld} />
      {tags.length > 0 && (
        <span className={styles.tags}>
          {tags.map(([icon, tag]) => (
            <span key={tag} className="tag">
              <Icon name={icon} size={12} />
              {tag}
            </span>
          ))}
        </span>
      )}
    </div>
  )
}
