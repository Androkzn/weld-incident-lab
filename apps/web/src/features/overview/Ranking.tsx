import { useId } from 'react'
import { Link } from 'react-router-dom'
import { formatCount, formatPercent } from '../../ui/format.ts'
import { Icon } from '../../ui/Icon.tsx'
import { STATUS_LABEL } from '../../ui/vocabulary.ts'
import { hasBar, isSmall, MEASURES, rateOf, type Measure, type RankedGroup } from './groups.ts'
import type { OverviewViewProps } from './contract.ts'
import styles from './Ranking.module.css'
import { describeRate, total, type Counts } from './rates.ts'

/** A rate bar with a mark at the rate of all welds, so "above average" is visible at a glance. */
function Bar(props: { measure: Measure; rate: number; overall: number; scale: number }) {
  const hatch = `hatch-${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  const at = (rate: number) => `${(rate / props.scale) * 100}%`
  return (
    <svg className={styles.bar} width="100%" height="16" aria-hidden="true" focusable="false">
      <defs>
        <pattern id={hatch} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="4" height="4" className={styles.hatchGround} />
          <rect width="2" height="4" className={styles.hatchLine} />
        </pattern>
      </defs>
      <rect className={styles.track} y="3" width="100%" height="10" rx="2" />
      <rect
        y="3"
        height="10"
        rx="2"
        width={at(props.rate)}
        {...(props.measure === 'out_of_window' ? { className: styles.out } : { fill: `url(#${hatch})` })}
      />
      <line className={styles.reference} x1={at(props.overall)} x2={at(props.overall)} y1="0" y2="16" />
    </svg>
  )
}

type Props = {
  title: string
  groups: RankedGroup[]
  totals: Counts
  /** The rate at the end of a bar (see barScale). */
  scale: number
  queueHref: OverviewViewProps['queueHref']
  note?: string
  /** A stop of the tour. */
  mark: string
}

export function Ranking({ title, groups, totals, scale, queueHref, note, mark }: Props) {
  const titleId = useId()
  // Ranked by the rate that asks for action first. Small groups go last: one weld can swing their rate.
  const ranked = [...groups].sort(
    (a, b) =>
      Number(isSmall(a)) - Number(isSmall(b)) ||
      rateOf(b.counts, 'out_of_window') - rateOf(a.counts, 'out_of_window') ||
      rateOf(b.counts, 'not_verifiable') - rateOf(a.counts, 'not_verifiable') ||
      a.name.localeCompare(b.name),
  )
  return (
    <section className={`card card-body ${styles.ranking}`} aria-labelledby={titleId} data-tour={mark}>
      <h2 id={titleId}>{title}</h2>
      <p className="muted small">
        The upright mark is the rate of all welds: {STATUS_LABEL.out_of_window.toLowerCase()}{' '}
        {formatPercent(rateOf(totals, 'out_of_window'))}, {STATUS_LABEL.not_verifiable.toLowerCase()}{' '}
        {formatPercent(rateOf(totals, 'not_verifiable'))}.{note ? ` ${note}` : ''}
      </p>
      <ol className={styles.list}>
        {ranked.map((group) => {
          const welds = total(group.counts)
          return (
            <li key={group.key} className={styles.group}>
              <div className={styles.name}>
                <Icon name={group.icon} />
                <Link to={queueHref(group.filters)} aria-label={`${group.name}: ${formatCount(welds)} welds`}>
                  <strong>{group.name}</strong>
                </Link>
                <span className="muted small">{group.note}</span>
                {isSmall(group) && <span className="tag">Too few welds to compare</span>}
              </div>
              {MEASURES.map((measure) => {
                const text = describeRate(group.counts[measure], welds)
                return (
                  <div key={measure} className={styles.measure}>
                    <span className="small">{STATUS_LABEL[measure]}</span>
                    {hasBar(group) ? (
                      <Bar
                        measure={measure}
                        rate={rateOf(group.counts, measure)}
                        overall={rateOf(totals, measure)}
                        scale={scale}
                      />
                    ) : (
                      <span />
                    )}
                    <span className={`small ${styles.value}`}>
                      <Link
                        to={queueHref({ ...group.filters, status: [measure] })}
                        aria-label={`${group.name}, ${STATUS_LABEL[measure].toLowerCase()}: ${text}`}
                        data-tour={measure === 'out_of_window' ? `${mark}-rate` : undefined}
                      >
                        {text}
                      </Link>
                    </span>
                  </div>
                )
              })}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
