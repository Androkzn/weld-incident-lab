import type { EarlyWarning } from '@weld/contracts'
import { useState } from 'react'
import { formatCount, formatPercent } from '../../ui/format.ts'
import { useWidth } from '../overview/useWidth.ts'
import { addDays } from '../review-queue/dates.ts'
import styles from './MarginChart.module.css'
import {
  LINE_DAYS,
  daysBetween,
  describeChart,
  firstRuleDay,
  formatMargin,
  reachedOn,
  shortDate,
} from './trend.ts'

const HEIGHT = 250
const LEFT = 44
const RIGHT = 12
const TOP = 26
const BOTTOM = 24
const PLOT = HEIGHT - TOP - BOTTOM
/** Room for a date along the axis, and half the width of the two bold labels. */
const DATE_WIDTH = 56
const HALF_NEWEST = 62
const HALF_REACHED = 50
/** Leaves room for the figure beside the newest weld when the margin is all but used up. */
const MIN_DAYS_AHEAD = 6

type ChartProps = {
  warning: EarlyWarning
  /** Calendar day of the newest weld, in the time zone of the shop. */
  newestDay: string
}

const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value))

/** The smallest round percentage above every point, so the axis reads in whole steps. */
const ceiling = (highest: number): number =>
  [10, 20, 30, 40, 50, 60, 80, 100].find((step) => step >= highest) ?? 100

function Plot({ warning, newestDay }: ChartProps) {
  const [ref, width] = useWidth<HTMLDivElement>(620)
  const { marginBeforePct, marginPct, daysLeft, limit, days } = warning
  const points = days.map((day) => ({ ...day, offset: daysBetween(newestDay, day.date) }))
  const firstDay = Math.min(-LINE_DAYS, ...points.map(({ offset }) => offset))
  const lastDay = Math.max(MIN_DAYS_AHEAD, daysLeft.to)
  const right = width - RIGHT
  const x = (day: number) => LEFT + 6 + ((day - firstDay) / (lastDay - firstDay)) * (right - LEFT - 12)
  const top = ceiling(Math.max(marginBeforePct, ...days.map((day) => day.marginPct)))
  const y = (pct: number) => TOP + PLOT - (clamp(pct, 0, top) / top) * PLOT
  const now = { x: x(0), y: y(marginPct) }
  const zero = y(0)
  const middleOfRange = x((daysLeft.from + daysLeft.to) / 2)
  const hasRoomForStart = x(-LINE_DAYS) - LEFT > 1.5 * DATE_WIDTH
  return (
    <div ref={ref} className={styles.plot}>
      <svg width={width} height={HEIGHT} role="img" aria-label={describeChart(warning, newestDay)}>
        {[top / 2, top].map((tick) => (
          <g key={tick}>
            <line className={styles.grid} x1={LEFT} x2={right} y1={y(tick)} y2={y(tick)} />
            <text className={styles.tick} x={LEFT - 6} y={y(tick) + 4} textAnchor="end">
              {formatPercent(tick)}
            </text>
          </g>
        ))}
        <text className={styles.tick} x={LEFT - 6} y={zero + 4} textAnchor="end">
          0 %
        </text>

        <path
          className={styles.range}
          d={`M${now.x} ${now.y}L${x(daysLeft.from)} ${zero}H${x(daysLeft.to)}Z`}
        />
        <line className={styles.limit} x1={LEFT} x2={right} y1={zero} y2={zero} />
        <text className={styles.limitName} x={LEFT + 6} y={zero - 7}>
          {limit === 'lower' ? 'Lower limit' : 'Upper limit'}
        </text>

        <line className={styles.newest} x1={now.x} x2={now.x} y1={TOP - 6} y2={zero} />
        <text
          className={styles.label}
          x={clamp(now.x, LEFT + HALF_NEWEST, right - HALF_NEWEST)}
          y={TOP - 12}
          textAnchor="middle"
        >
          Newest weld, {shortDate(newestDay)}
        </text>

        {points.map((point) => (
          <circle
            key={point.date}
            className={styles.day}
            cx={x(point.offset)}
            cy={y(point.marginPct)}
            r="3"
          />
        ))}
        {[...new Set([daysLeft.from, daysLeft.to])].map((day) => (
          <line key={day} className={styles.carriedOn} x1={now.x} y1={now.y} x2={x(day)} y2={zero} />
        ))}
        <line className={styles.trend} x1={x(-LINE_DAYS)} y1={y(marginBeforePct)} x2={now.x} y2={now.y} />
        <text className={styles.value} x={x(-LINE_DAYS) + 7} y={y(marginBeforePct) - 6}>
          {formatMargin(marginBeforePct)}
        </text>
        <text className={styles.value} x={now.x + 7} y={Math.min(now.y - 5, zero - 7)}>
          {formatMargin(marginPct)}
        </text>

        <text className={styles.tick} x={LEFT} y={HEIGHT - 6}>
          {shortDate(addDays(newestDay, firstDay))}
        </text>
        {hasRoomForStart && (
          <text className={styles.tick} x={x(-LINE_DAYS)} y={HEIGHT - 6} textAnchor="middle">
            {shortDate(firstRuleDay(newestDay))}
          </text>
        )}
        <text
          className={styles.label}
          x={clamp(middleOfRange, LEFT + HALF_REACHED, right - HALF_REACHED)}
          y={HEIGHT - 6}
          textAnchor="middle"
        >
          {reachedOn(daysLeft, newestDay)}
        </text>
      </svg>
    </div>
  )
}

function Legend() {
  return (
    <ul className={styles.legend} aria-label="Chart legend">
      <li>
        <svg width="10" height="12" aria-hidden="true" focusable="false">
          <circle className={styles.day} cx="5" cy="6" r="3" />
        </svg>
        One day
      </li>
      <li>
        <svg width="24" height="12" aria-hidden="true" focusable="false">
          <line className={styles.trend} x1="0" x2="24" y1="6" y2="6" />
        </svg>
        Trend, last 14 days
      </li>
      <li>
        <svg width="24" height="12" aria-hidden="true" focusable="false">
          <rect className={styles.range} width="24" height="12" />
          <line className={styles.carriedOn} x1="0" x2="24" y1="6" y2="6" />
        </svg>
        Carried on
      </li>
    </ul>
  )
}

function DataTable({ warning }: { warning: EarlyWarning }) {
  return (
    <div className={styles.tableScroll} tabIndex={0} role="region" aria-label="Margin by day">
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col">Margin</th>
            <th scope="col">Welds</th>
          </tr>
        </thead>
        <tbody>
          {[...warning.days].reverse().map((day) => (
            <tr key={day.date}>
              <th scope="row">{day.date}</th>
              <td>{formatPercent(Math.max(0, day.marginPct))}</td>
              <td>{formatCount(day.welds)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Daily margins, the line through them, and that line carried on to the limit (AC18.2). */
export function MarginChart({ warning, newestDay }: ChartProps) {
  const [isTableOpen, setTableOpen] = useState(false)
  return (
    <div className={styles.chart} data-tour="early-warning-chart">
      <div>
        <h4>Margin to the {warning.limit} limit, in % of the window</h4>
        <p className="muted small">Nine in ten welds of a day had at least this much.</p>
      </div>
      <Plot warning={warning} newestDay={newestDay} />
      <Legend />
      <p className="muted small">A trend carried on, not a promise.</p>
      <details onToggle={(event) => setTableOpen(event.currentTarget.open)}>
        <summary className="small">Show as a table</summary>
        {isTableOpen && <DataTable warning={warning} />}
      </details>
    </div>
  )
}
