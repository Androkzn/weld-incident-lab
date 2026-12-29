import { Parameter, type Signals as SignalData, type StateSpan, type WeldDetail } from '@weld/contracts'
import { formatClock } from '../../ui/format.ts'
import { Icon } from '../../ui/Icon.tsx'
import { PARAMETER_LABEL, STATE_LABEL } from '../../ui/vocabulary.ts'
import { timeline } from './chart.ts'
import { SignalChart } from './SignalChart.tsx'
import styles from './Signals.module.css'
import type { WeldClock } from './useWeldClock.ts'
import { around, type Range } from './zoom.ts'

type Props = {
  detail: WeldDetail
  signals: SignalData | undefined
  clock: WeldClock
  zoom: Range | null
  onZoomChange: (next: Range | null) => void
}

export function Signals({ detail, signals, clock, zoom, onZoomChange }: Props) {
  const view = zoom ?? { fromMs: 0, toMs: detail.durationMs }
  const spans = timeline(detail.stateSpans, detail.durationMs, detail.sampleIntervalMs)
  const changeZoom = (next: Range | null) => {
    // The cursor follows into the new range, so it stays visible and the keys start from it.
    if (next && (clock.positionMs < next.fromMs || clock.positionMs > next.toMs)) clock.seek(next.fromMs)
    onZoomChange(next)
  }
  return (
    <section className={`card card-body ${styles.signals}`} aria-label="Signals" data-tour="signals">
      <div className={styles.heading}>
        <h2>Process signals</h2>
        <ZoomControls
          detail={detail}
          clock={clock}
          zoom={zoom}
          onZoom={changeZoom}
          expired={signals?.series.length === 0}
        />
      </div>
      <Charts detail={detail} signals={signals} spans={spans} clock={clock} view={view} onZoom={changeZoom} />
      <StateStrip spans={detail.stateSpans === null ? null : spans} clock={clock} view={view} />
    </section>
  )
}

type ZoomProps = {
  detail: WeldDetail
  clock: WeldClock
  zoom: Range | null
  onZoom: (next: Range | null) => void
  /** The raw telemetry is gone, so there is no chart to zoom. */
  expired: boolean
}

function ZoomControls({ detail, clock, zoom, onZoom, expired }: ZoomProps) {
  // The excursion nearest the cursor, so that choosing a marker first chooses what to zoom to.
  const distance = ({ startMs, endMs }: { startMs: number; endMs: number }) =>
    Math.max(startMs - clock.positionMs, clock.positionMs - endMs, 0)
  const nearest = expired ? undefined : [...detail.excursions].sort((a, b) => distance(a) - distance(b))[0]
  return (
    <div className={styles.zoom}>
      {zoom && (
        <span className={`num small ${styles.range}`}>
          {formatClock(zoom.fromMs)}–{formatClock(zoom.toMs)}
        </span>
      )}
      <button
        type="button"
        className="button"
        disabled={!nearest}
        // With nothing to zoom to, the tour passes over this stop.
        data-tour={nearest ? 'zoom' : undefined}
        onClick={() => nearest && onZoom(around(nearest.startMs, nearest.endMs, detail.durationMs))}
      >
        <Icon name="zoom_to_excursion" />
        Zoom to excursion
      </button>
      <button type="button" className="button" disabled={!zoom} onClick={() => onZoom(null)}>
        <Icon name="whole_weld" />
        Whole weld
      </button>
    </div>
  )
}

type ChartsProps = {
  detail: WeldDetail
  signals: SignalData | undefined
  spans: StateSpan[]
  clock: WeldClock
  view: Range
  onZoom: (next: Range | null) => void
}

function Charts({ detail, signals, ...chart }: ChartsProps) {
  if (signals === undefined) {
    return (
      <p className="muted" role="status">
        Loading signals…
      </p>
    )
  }
  if (signals.series.length === 0) {
    return (
      <p className="notice notice-warning">
        Raw telemetry has expired. The results below were computed while it was available.
      </p>
    )
  }
  const { fromMs, toMs } = chart.view
  return (
    <>
      {Parameter.options.map((parameter) => {
        const check = detail.checks.find((candidate) => candidate.parameter === parameter)
        const series = signals.series.find((candidate) => candidate.parameter === parameter)
        if (!check || check.status === 'not_in_scope' || !series) {
          const why =
            check && check.status !== 'not_in_scope' ? 'no signal received' : 'not measured by this source'
          return (
            <p key={parameter} className="muted small">
              {PARAMETER_LABEL[parameter]}: {why}.
            </p>
          )
        }
        return (
          <SignalChart
            key={parameter}
            parameter={parameter}
            series={series}
            bucketMs={signals.bucketMs ?? signals.sampleIntervalMs}
            detail={detail}
            {...chart}
          />
        )
      })}
      <div className={`num muted small ${styles.timeAxis}`} aria-hidden="true">
        <span>{formatClock(fromMs)}</span>
        <span>{formatClock((fromMs + toMs) / 2)}</span>
        <span>{formatClock(toMs)}</span>
      </div>
      <p className="muted small">
        Line and fill: lowest to highest reading. Grey band: approved window of the state. Red area:
        excursion. Hatched area: not verifiable. Shaded ends: not evaluated. A break with a mark underneath:
        no samples. Drag to move the position. Shift and drag, or + and - on a focused chart, to zoom.
      </p>
    </>
  )
}

const STATE_CLASS = { steady: styles.steady, tack: styles.tack, gap: styles.gap }

type StripProps = { spans: StateSpan[] | null; clock: WeldClock; view: Range }

function StateStrip({ spans, clock, view }: StripProps) {
  if (spans === null) return <p className="muted small">This source reports no state timeline.</p>
  const share = (ms: number) => `${(ms / (view.toMs - view.fromMs)) * 100}%`
  return (
    <div className={styles.states}>
      <h3>Controller state</h3>
      <div className={styles.strip} aria-hidden="true">
        {spans.map((span) => (
          <span
            key={span.startMs}
            className={STATE_CLASS[span.state]}
            data-state={span.state}
            style={{ left: share(span.startMs - view.fromMs), width: share(span.endMs - span.startMs) }}
          />
        ))}
        <span className={styles.stripCursor} style={{ left: share(clock.positionMs - view.fromMs) }} />
      </div>
      <ul className={styles.spanList}>
        {spans.map((span) => (
          <li key={span.startMs}>
            <span className={`${styles.swatch} ${STATE_CLASS[span.state]}`} aria-hidden="true" />
            {STATE_LABEL[span.state]}{' '}
            <span className="num muted">
              {formatClock(span.startMs)}–{formatClock(span.endMs)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
