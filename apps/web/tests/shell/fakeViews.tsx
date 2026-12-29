/*
 * Stand-ins for the two views. The shell is tested against the frozen props contracts, not against
 * whatever the views draw.
 */
import { useState } from 'react'
import { Link } from 'react-router-dom'
import type { OverviewViewProps } from '../../src/features/overview/contract.ts'
import type { ReviewQueueViewProps } from '../../src/features/review-queue/contract.ts'
import type { WeldDetailViewProps } from '../../src/features/weld-detail/contract.ts'

export function ReviewQueueView(props: ReviewQueueViewProps) {
  const first = props.items[0]
  return (
    <div>
      <p data-testid="phase">{props.phase}</p>
      {props.errorMessage && <p role="alert">{props.errorMessage}</p>}
      <p data-testid="filters">{JSON.stringify(props.filters)}</p>
      <p data-testid="count">{props.items.length}</p>
      <p data-testid="uids">{props.items.map((item) => item.uid).join(' ')}</p>
      <p data-testid="hasMore">{String(props.hasMore)}</p>
      <p data-testid="awaiting">
        {props.totals === null ? 'not available' : (props.totals?.awaitingReview ?? 'loading')}
      </p>
      <button onClick={props.onLoadMore}>load more</button>
      <button onClick={() => props.onFiltersChange({ status: ['out_of_window'], hasVideo: false })}>
        filter
      </button>
      <button onClick={() => props.onFiltersChange({})}>clear</button>
      {first && <Link to={props.weldHref(first.uid)}>open first</Link>}
    </div>
  )
}

export function WeldDetailView(props: WeldDetailViewProps) {
  const [message, setMessage] = useState('')
  const submit = (note: string) => {
    setMessage('')
    props.onSubmitReview({ decision: 'inspect', note }).then(
      () => setMessage('stored'),
      (error: Error) => setMessage(error.message),
    )
  }
  return (
    <div>
      <p data-testid="weld">{props.detail.weldNo}</p>
      <p data-testid="canReview">{String(props.canReview)}</p>
      <p data-testid="canExport">{String(props.canExport)}</p>
      <p data-testid="evaluation">{props.detail.evaluation.evaluationNo}</p>
      <p data-testid="revisions">{props.detail.reviews.length}</p>
      <p data-testid="series">{props.signals?.series.length ?? 'loading'}</p>
      <p data-testid="message">{message}</p>
      <p data-testid="zoom">{JSON.stringify(props.zoom)}</p>
      <p data-testid="samples">{props.signals?.series[0]?.t.length ?? 'loading'}</p>
      <button onClick={() => props.onZoomChange({ fromMs: 1000.4, toMs: 1999.6 })}>zoom in</button>
      <button onClick={() => props.onZoomChange(null)}>zoom out</button>
      <button onClick={() => submit('first note')}>submit</button>
      <button onClick={() => submit('another note')}>submit another</button>
      <button onClick={props.onExport}>export</button>
    </div>
  )
}

export function OverviewView(props: OverviewViewProps) {
  const counted = props.summary
    ? Object.values(props.summary.totals).reduce((sum, count) => sum + count, 0)
    : 'loading'
  return (
    <div>
      <p data-testid="overview-phase">{props.phase}</p>
      <p data-testid="period">{props.period}</p>
      <p data-testid="counted">{counted}</p>
      <p data-testid="days">{props.summary?.byDay.map((day) => day.date).join(' ')}</p>
      <button onClick={() => props.onPeriodChange('7d')}>7 days</button>
      <button onClick={() => props.onPeriodChange('all')}>all time</button>
      <Link to={props.queueHref({ status: ['out_of_window'] })}>out of window</Link>
      <Link to={props.queueHref({})}>every weld</Link>
      <Link to={props.queueHref({ from: '2026-01-01T00:00:00Z' })}>own dates</Link>
    </div>
  )
}
