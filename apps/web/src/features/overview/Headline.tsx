import type { Summary } from '@weld/contracts'
import { Link } from 'react-router-dom'
import { formatPercent } from '../../ui/format.ts'
import { Icon } from '../../ui/Icon.tsx'
import type { OverviewViewProps } from './contract.ts'
import styles from './Overview.module.css'
import { describeRatio, findStandout, MIN_WELDS, RULE_TEXT, type Standout } from './standout.ts'

function Sentence({ finding, queueHref }: { finding: Standout; queueHref: OverviewViewProps['queueHref'] }) {
  if (finding.kind === 'too_few') {
    return <>Too few welds to compare cells or procedures: each side needs at least {MIN_WELDS}.</>
  }
  if (finding.kind === 'none') {
    return <>No cell or procedure stands out on its out-of-window rate.</>
  }
  const { group, rate, otherRate, dimension } = finding
  const text = `${formatPercent(rate)} of its welds out of window`
  return (
    <>
      {group.name} had{' '}
      {group.filters ? (
        <Link to={queueHref({ ...group.filters, status: ['out_of_window'] })}>{text}</Link>
      ) : (
        text
      )}
      , {describeRatio(rate, otherRate, dimension)}.
    </>
  )
}

/** The one thing to read first, and the rule that produced it. */
export function Headline(props: { summary: Summary; queueHref: OverviewViewProps['queueHref'] }) {
  const finding = findStandout(props.summary)
  return (
    <div
      className={finding.kind === 'found' ? `${styles.headline} ${styles.found}` : styles.headline}
      data-tour="headline"
    >
      {finding.kind === 'found' && <Icon name="out_of_window" size={24} />}
      <div className={styles.words}>
        <p className={styles.sentence}>
          <Sentence finding={finding} queueHref={props.queueHref} />
        </p>
        <p className="muted small">
          {RULE_TEXT} Groups with fewer than {MIN_WELDS} welds are not compared.
        </p>
      </div>
    </div>
  )
}
