import type { Parameter, SignalSeries, StateSpan, WeldDetail } from '@weld/contracts'
import { useState, type KeyboardEvent, type PointerEvent } from 'react'
import { formatClock, formatDuration } from '../../ui/format.ts'
import { Icon } from '../../ui/Icon.tsx'
import { PARAMETER_LABEL, STATE_LABEL } from '../../ui/vocabulary.ts'
import {
  bucketAt,
  bucketRuns,
  missingIntervals,
  stateAt,
  valueDomain,
  windowBands,
  windowFor,
} from './chart.ts'
import styles from './Signals.module.css'
import { handleSliderKey } from './sliderKeys.ts'
import { REASON_CLAUSE, spanWhen } from './spans.ts'
import type { WeldClock } from './useWeldClock.ts'
import { formatNumber, formatRange } from './values.ts'
import { clamp, fitRange, zoomBy, type Range } from './zoom.ts'

// The SVG is stretched to the card; strokes keep their width through non-scaling-stroke.
const WIDTH = 1000
const HEIGHT = 120
/** A Shift drag shorter than this is taken for a slip, not a selection. */
const MIN_SELECTION_MS = 100
const LISTED_SPANS = 3

/** Keeps a drag going outside the chart. Refused for a pointer that is already gone, which is fine. */
function capturePointer({ currentTarget, pointerId }: PointerEvent<HTMLDivElement>): void {
  try {
    currentTarget.setPointerCapture?.(pointerId)
  } catch {
    // The drag then ends when the pointer leaves the chart.
  }
}

type Props = {
  parameter: Parameter
  series: SignalSeries
  bucketMs: number
  detail: WeldDetail
  spans: StateSpan[]
  clock: WeldClock
  view: Range
  onZoom: (next: Range | null) => void
}

export function SignalChart(props: Props) {
  const { parameter, series, bucketMs, detail, spans, clock, view, onZoom } = props
  const { durationMs, sampleIntervalMs } = detail
  const { arcStartExcludeMs, arcEndExcludeMs } = detail.evaluation.thresholds
  const label = PARAMETER_LABEL[parameter]
  const overlaps = (startMs: number, endMs: number) => endMs >= view.fromMs && startMs <= view.toMs

  const runs = bucketRuns(series, bucketMs)
  const bands = windowBands(spans, detail.windows, parameter)
  const [low, high] = valueDomain(
    [runs.flat().filter((bucket) => overlaps(bucket.startMs, bucket.endMs))],
    bands.filter((band) => overlaps(band.startMs, band.endMs)),
  )
  const excursions = detail.excursions.filter((excursion) => excursion.parameter === parameter)
  const unverified = detail.unverifiedSpans.filter((span) => span.parameter === parameter)

  // Unclamped on purpose: what lies outside the zoomed range is clipped by the SVG.
  const x = (ms: number) => ((ms - view.fromMs) / (view.toMs - view.fromMs)) * WIDTH
  const y = (value: number) => HEIGHT - ((value - low) / (high - low)) * HEIGHT
  const percent = (ms: number) => `${x(ms) / 10}%`

  const bucket = bucketAt(runs, clock.positionMs)
  const state = stateAt(spans, clock.positionMs)
  const window = windowFor(detail.windows, parameter, state)
  const zone =
    clock.positionMs < arcStartExcludeMs
      ? 'start zone'
      : clock.positionMs > durationMs - arcEndExcludeMs
        ? 'end zone'
        : null
  const readout = [
    bucket ? formatRange(bucket.min, bucket.max, parameter) : 'no samples here',
    state === undefined
      ? 'state unknown'
      : window
        ? `window ${formatRange(window.min, window.max, parameter)}`
        : `no window for ${STATE_LABEL[state].toLowerCase()}`,
    ...(zone ? [`${zone}, not evaluated`] : []),
  ].join(' · ')

  const [selection, setSelection] = useState<{ anchorMs: number; headMs: number } | null>(null)
  const [scrubbing, setScrubbing] = useState(false)

  const pointerMs = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    if (box.width <= 0) return null
    const share = clamp((event.clientX - box.left) / box.width, 0, 1)
    return view.fromMs + share * (view.toMs - view.fromMs)
  }
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const ms = pointerMs(event)
    if (ms === null) return
    capturePointer(event)
    if (event.shiftKey) {
      setSelection({ anchorMs: ms, headMs: ms })
    } else {
      setScrubbing(true)
      clock.seek(ms)
    }
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const ms = pointerMs(event)
    if (ms === null) return
    if (selection) setSelection({ ...selection, headMs: ms })
    else if (scrubbing) clock.seek(ms)
  }
  const endDrag = () => {
    setSelection(null)
    setScrubbing(false)
  }
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const ms = pointerMs(event) ?? selection?.headMs
    if (selection && ms !== undefined && Math.abs(ms - selection.anchorMs) >= MIN_SELECTION_MS) {
      const fromMs = Math.min(selection.anchorMs, ms)
      const toMs = Math.max(selection.anchorMs, ms)
      onZoom(fitRange({ fromMs, toMs }, durationMs))
    }
    endDrag()
  }
  const onKeyDown = (event: KeyboardEvent) => {
    // Ctrl and Command with + or - belong to the browser's own zoom.
    if (event.ctrlKey || event.metaKey) return
    const factor = { '+': 0.5, '=': 0.5, '-': 2, _: 2 }[event.key]
    if (factor === undefined) {
      handleSliderKey(event, clock, view)
      return
    }
    event.preventDefault()
    onZoom(zoomBy(view, factor, clock.positionMs, durationMs))
  }

  return (
    <figure className={styles.chart} data-tour={excursions.length === 0 ? 'other-signal' : undefined}>
      <figcaption className={styles.caption}>
        <h3>
          <Icon name={parameter} /> {label} <span className="muted small">{series.unit}</span>
        </h3>
        <span className="num small" data-testid={`readout-${parameter}`}>
          {readout}
        </span>
      </figcaption>
      <div className={styles.grid}>
        <div className={styles.markers}>
          {excursions
            .filter((excursion) => overlaps(excursion.startMs, excursion.startMs))
            .map((excursion) => (
              <Marker
                key={excursion.startMs}
                kind="excursion"
                name={
                  `Go to ${label.toLowerCase()} excursion at ${formatClock(excursion.startMs)}, ` +
                  `${excursion.direction} window for ${formatDuration(excursion.endMs - excursion.startMs)}`
                }
                left={percent(excursion.startMs)}
                onSelect={() => clock.seek(excursion.startMs)}
              />
            ))}
          {unverified
            .filter((span) => overlaps(span.startMs, span.startMs))
            .map((span) => (
              <Marker
                key={`${span.reason}-${span.startMs}`}
                kind="unverified"
                name={`Go to unverified ${label.toLowerCase()} span ${spanWhen(span)}: ${REASON_CLAUSE[span.reason]}`}
                left={percent(span.startMs)}
                onSelect={() => clock.seek(span.startMs)}
              />
            ))}
        </div>
        <div className={`num muted ${styles.values}`} aria-hidden="true">
          <span>{formatNumber(high)}</span>
          <span>{formatNumber(low)}</span>
        </div>
        <div
          className={styles.plot}
          role="slider"
          tabIndex={0}
          aria-label={`${label} over time`}
          aria-valuemin={view.fromMs}
          aria-valuemax={view.toMs}
          aria-valuenow={Math.round(clock.positionMs)}
          aria-valuetext={`${formatClock(clock.positionMs)}: ${readout}`}
          onKeyDown={onKeyDown}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={endDrag}
        >
          <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
            {[
              [0, arcStartExcludeMs],
              [durationMs - arcEndExcludeMs, durationMs],
            ].map(([from = 0, to = 0]) => (
              <rect
                key={from}
                className={styles.excluded}
                data-kind="excluded"
                x={x(from)}
                y={0}
                width={x(to) - x(from)}
                height={HEIGHT}
              />
            ))}
            {bands.map((band) => (
              <g
                key={band.startMs}
                data-kind="window"
                data-state={band.state}
                data-min={band.min}
                data-max={band.max}
              >
                <rect
                  className={styles.window}
                  x={x(band.startMs)}
                  y={y(band.max)}
                  width={x(band.endMs) - x(band.startMs)}
                  height={y(band.min) - y(band.max)}
                />
                {[band.min, band.max].map((limit) => (
                  <line
                    key={limit}
                    className={styles.windowEdge}
                    x1={x(band.startMs)}
                    x2={x(band.endMs)}
                    y1={y(limit)}
                    y2={y(limit)}
                  />
                ))}
              </g>
            ))}
            {excursions.map((excursion) => (
              <rect
                key={excursion.startMs}
                className={styles.excursion}
                data-kind="excursion"
                x={x(excursion.startMs)}
                y={0}
                width={x(excursion.endMs + sampleIntervalMs) - x(excursion.startMs)}
                height={HEIGHT}
              />
            ))}
            {runs.map((run) => {
              const top = run.map((b) => `${x(b.startMs)},${y(b.max)} ${x(b.endMs)},${y(b.max)}`)
              const bottom = run.map((b) => `${x(b.endMs)},${y(b.min)} ${x(b.startMs)},${y(b.min)}`).reverse()
              return (
                <polygon
                  key={run[0]?.startMs}
                  className={styles.envelope}
                  data-kind="envelope"
                  points={[...top, ...bottom].join(' ')}
                />
              )
            })}
            {missingIntervals(series, bucketMs).map((gap) => (
              <line
                key={gap.startMs}
                className={styles.missing}
                data-kind="missing"
                x1={x(gap.startMs)}
                x2={x(gap.endMs)}
                y1={HEIGHT - 2}
                y2={HEIGHT - 2}
              />
            ))}
            {selection && (
              <rect
                className={styles.selection}
                data-kind="selection"
                x={x(Math.min(selection.anchorMs, selection.headMs))}
                y={0}
                width={Math.abs(x(selection.headMs) - x(selection.anchorMs))}
                height={HEIGHT}
              />
            )}
            <line
              className={styles.cursor}
              data-kind="cursor"
              x1={x(clock.positionMs)}
              x2={x(clock.positionMs)}
              y1={0}
              y2={HEIGHT}
            />
          </svg>
          {/* HTML, not SVG: the hatching must not stretch and one tick must keep a visible width. */}
          {unverified.map((span) => (
            <span
              key={`${span.reason}-${span.startMs}`}
              className={styles.unverified}
              data-kind="unverified"
              data-reason={span.reason}
              aria-hidden="true"
              style={{
                left: percent(span.startMs),
                width: `${(x(span.endMs + sampleIntervalMs) - x(span.startMs)) / 10}%`,
              }}
            />
          ))}
        </div>
      </div>
      {unverified.length > 0 && (
        <ul className={`small ${styles.reasons}`} aria-label={`${label}: not verifiable`}>
          {unverified.slice(0, LISTED_SPANS).map((span) => (
            <li key={`${span.reason}-${span.startMs}`}>
              Not verifiable {spanWhen(span)}: {REASON_CLAUSE[span.reason]}.
            </li>
          ))}
          {unverified.length > LISTED_SPANS && (
            <li>And {unverified.length - LISTED_SPANS} more places, each marked above the chart.</li>
          )}
        </ul>
      )}
    </figure>
  )
}

type MarkerProps = {
  kind: 'excursion' | 'unverified'
  name: string
  left: string
  onSelect: () => void
}

/** AC3.3, AC3.8: a triangle for an excursion, a dashed diamond for an unverified span. */
function Marker({ kind, name, left, onSelect }: MarkerProps) {
  return (
    <button
      type="button"
      className={`${styles.marker} ${kind === 'excursion' ? styles.markerOut : styles.markerUnverified}`}
      style={{ left }}
      aria-label={name}
      title={name}
      onClick={onSelect}
    >
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
        {kind === 'excursion' ? (
          <path d="M1 2h10L6 11Z" fill="currentColor" />
        ) : (
          <path
            d="M6 1 11 6 6 11 1 6Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeDasharray="3 1.5"
          />
        )}
      </svg>
    </button>
  )
}
