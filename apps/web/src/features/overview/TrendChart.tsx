import type { Summary } from '@weld/contracts'
import { useState, type KeyboardEvent } from 'react'
import { Link } from 'react-router-dom'
import { formatCount, formatPercent } from '../../ui/format.ts'
import { useTimeZone } from '../../ui/time-zone.ts'
import { STATUS_LABEL } from '../../ui/vocabulary.ts'
import { FLAGGED } from '../review-queue/filters.ts'
import { toBuckets, type Bucket } from './buckets.ts'
import type { OverviewViewProps } from './contract.ts'
import { describeRate, percent, total } from './rates.ts'
import styles from './TrendChart.module.css'
import { useWidth } from './useWidth.ts'

const HEIGHT = 190
const LEFT = 44
const RIGHT = 8
const TOP = 10
const BOTTOM = 24
const PLOT = HEIGHT - TOP - BOTTOM
const SERIES = ['out_of_window', 'not_verifiable'] as const
type Series = (typeof SERIES)[number]

const rateOf = (bucket: Bucket, series: Series) => percent(bucket.counts[series], total(bucket.counts))

/** The smallest round percentage above every point, so the axis reads in whole steps. */
const ceiling = (buckets: Bucket[]): number => {
  const highest = Math.max(0, ...buckets.flatMap((bucket) => SERIES.map((s) => rateOf(bucket, s))))
  return [2, 4, 6, 8, 10, 16, 20, 30, 40, 60, 80, 100].find((step) => step >= highest) ?? 100
}

const titleOf = (bucket: Bucket): string =>
  bucket.first === bucket.last ? bucket.first : `${bucket.first} to ${bucket.last}`

const describeBucket = (bucket: Bucket): string => {
  const welds = total(bucket.counts)
  if (welds === 0) return `${titleOf(bucket)}: no welds`
  const rates = SERIES.map((s) => `${STATUS_LABEL[s]} ${describeRate(bucket.counts[s], welds)}`)
  return `${titleOf(bucket)}: ${rates.join(', ')}`
}

/** Shape and dash tell the two lines apart without colour (AC1.4). */
function Marker({ series, x, y }: { series: Series; x: number; y: number }) {
  if (series === 'out_of_window') {
    return <path className={styles.outMark} d={`M${x} ${y - 4.5}L${x + 4.5} ${y + 3.5}H${x - 4.5}Z`} />
  }
  return <circle className={styles.unverifiedMark} cx={x} cy={y} r="3" />
}

const isAlone = (buckets: Bucket[], index: number): boolean =>
  [buckets[index - 1], buckets[index + 1]].every((near) => near === undefined || total(near.counts) === 0)

/** A line per series, broken where a day has no welds: no welds is not a rate of zero. */
function linePath(buckets: Bucket[], series: Series, x: (i: number) => number, y: (rate: number) => number) {
  let path = ''
  let drawing = false
  buckets.forEach((bucket, index) => {
    if (total(bucket.counts) === 0) {
      drawing = false
      return
    }
    path += `${drawing ? 'L' : 'M'}${x(index)} ${y(rateOf(bucket, series))}`
    drawing = true
  })
  return path
}

function Legend() {
  return (
    <ul className={styles.legend} aria-label="Chart legend">
      {SERIES.map((series) => (
        <li key={series}>
          <svg width="28" height="12" aria-hidden="true" focusable="false">
            <line
              className={series === 'out_of_window' ? styles.outLine : styles.unverifiedLine}
              x1="0"
              x2="28"
              y1="6"
              y2="6"
            />
            <Marker series={series} x={14} y={6} />
          </svg>
          {STATUS_LABEL[series]} rate
        </li>
      ))}
    </ul>
  )
}

type PlotProps = { buckets: Bucket[]; unit: string; queueHref: OverviewViewProps['queueHref'] }

function Plot({ buckets, unit, queueHref }: PlotProps) {
  const [ref, width] = useWidth<HTMLDivElement>(720)
  const [active, setActive] = useState<number | null>(null)
  // One tab stop for the whole chart; the arrow keys move along it.
  const [tabStop, setTabStop] = useState(buckets.length - 1)
  const stop = Math.min(tabStop, buckets.length - 1)
  const slot = (width - LEFT - RIGHT) / buckets.length
  const top = ceiling(buckets)
  const x = (index: number) => LEFT + slot * (index + 0.5)
  const y = (rate: number) => TOP + PLOT - (rate / top) * PLOT
  const shown = active === null ? undefined : buckets[active]
  const labelled = [...new Set([0, Math.floor((buckets.length - 1) / 2), buckets.length - 1])]

  function move(event: KeyboardEvent<SVGSVGElement>) {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    if (step === undefined) return
    event.preventDefault()
    const next = Math.max(0, Math.min(buckets.length - 1, stop + step))
    event.currentTarget.querySelectorAll<SVGAElement>('a')[next]?.focus()
  }

  return (
    <div ref={ref} className={styles.plot}>
      <svg
        width={width}
        height={HEIGHT}
        role="group"
        aria-label={`Rate by ${unit}. Arrow keys move between ${unit}s.`}
        onKeyDown={move}
        onMouseLeave={() => setActive(null)}
      >
        {[0, top / 2, top].map((tick) => (
          <g key={tick}>
            <line className={styles.grid} x1={LEFT} x2={width - RIGHT} y1={y(tick)} y2={y(tick)} />
            <text className={styles.tick} x={LEFT - 6} y={y(tick) + 4} textAnchor="end">
              {formatPercent(tick)}
            </text>
          </g>
        ))}
        {labelled.map((index) => (
          <text
            key={index}
            className={styles.tick}
            x={index === 0 ? LEFT : index === buckets.length - 1 ? width - RIGHT : x(index)}
            y={HEIGHT - 6}
            textAnchor={index === 0 ? 'start' : index === buckets.length - 1 ? 'end' : 'middle'}
          >
            {buckets[index]?.first}
          </text>
        ))}
        {active !== null && (
          <line className={styles.cursor} x1={x(active)} x2={x(active)} y1={TOP} y2={TOP + PLOT} />
        )}
        {SERIES.map((series) => (
          <g key={series} aria-hidden="true">
            <path
              className={series === 'out_of_window' ? styles.outLine : styles.unverifiedLine}
              d={linePath(buckets, series, x, y)}
            />
            {buckets.map((bucket, index) =>
              // Markers on every point only while they do not run into each other. A point between
              // two empty days has no line, so it always needs one.
              total(bucket.counts) > 0 && (slot >= 14 || index === active || isAlone(buckets, index)) ? (
                <Marker key={bucket.first} series={series} x={x(index)} y={y(rateOf(bucket, series))} />
              ) : null,
            )}
          </g>
        ))}
        {buckets.map((bucket, index) => (
          <Link
            key={bucket.first}
            to={queueHref({ ...bucket.range, status: FLAGGED })}
            aria-label={`${describeBucket(bucket)}. Open the flagged welds`}
            className={styles.hit}
            tabIndex={index === stop ? 0 : -1}
            onMouseEnter={() => setActive(index)}
            onFocus={() => {
              setActive(index)
              setTabStop(index)
            }}
            onBlur={() => setActive(null)}
          >
            <rect x={LEFT + slot * index} y={TOP} width={slot} height={PLOT} />
          </Link>
        ))}
      </svg>
      {shown && active !== null && (
        <div
          role="tooltip"
          className={styles.tooltip}
          // Flips to the left of the cursor in the right half so it never leaves the card.
          style={x(active) > width / 2 ? { right: width - x(active) + 10 } : { left: x(active) + 10 }}
        >
          <strong>{titleOf(shown)}</strong>
          <span>{formatCount(total(shown.counts))} welds</span>
          {total(shown.counts) > 0 &&
            SERIES.map((series) => (
              <span key={series}>
                {STATUS_LABEL[series]} {describeRate(shown.counts[series], total(shown.counts))}
              </span>
            ))}
        </div>
      )}
    </div>
  )
}

function DataTable({ buckets, unit, queueHref }: PlotProps) {
  const heading = unit === 'week' ? 'Week' : 'Day'
  return (
    <div className={styles.tableScroll}>
      <table className={styles.table}>
        <caption className="visually-hidden">Rate by {unit}</caption>
        <thead>
          <tr>
            <th scope="col">{heading}</th>
            <th scope="col">Welds</th>
            {SERIES.map((series) => (
              <th key={series} scope="col">
                {STATUS_LABEL[series]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[...buckets].reverse().map((bucket) => {
            const welds = total(bucket.counts)
            return (
              <tr key={bucket.first}>
                <th scope="row">{titleOf(bucket)}</th>
                <td>{welds > 0 ? <Link to={queueHref(bucket.range)}>{formatCount(welds)}</Link> : 0}</td>
                {SERIES.map((series) => (
                  <td key={series}>
                    {welds > 0 ? (
                      <Link to={queueHref({ ...bucket.range, status: [series] })}>
                        {describeRate(bucket.counts[series], welds)}
                      </Link>
                    ) : (
                      'No welds'
                    )}
                  </td>
                ))}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

export function TrendChart(props: { summary: Summary; queueHref: OverviewViewProps['queueHref'] }) {
  const timeZone = useTimeZone()
  const { unit, buckets } = toBuckets(props.summary, timeZone)
  const [tableOpen, setTableOpen] = useState(false)
  if (buckets.length === 0) return null
  return (
    <section className={`card card-body ${styles.trend}`} aria-labelledby="trend-title" data-tour="trend">
      <div className={styles.head}>
        <h2 id="trend-title">Rate by {unit}</h2>
        <Legend />
      </div>
      {unit === 'week' && (
        <p className="muted small">
          The period is too long to show single days, so each point is a week, counted back from the newest
          day.
        </p>
      )}
      <Plot buckets={buckets} unit={unit} queueHref={props.queueHref} />
      {/* Rendered only when open: a year of rows is not worth building for a closed panel. */}
      <details onToggle={(event) => setTableOpen(event.currentTarget.open)}>
        <summary className="small">Show as a table</summary>
        {tableOpen && <DataTable buckets={buckets} unit={unit} queueHref={props.queueHref} />}
      </details>
    </section>
  )
}
