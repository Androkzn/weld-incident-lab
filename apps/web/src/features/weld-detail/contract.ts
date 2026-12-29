import type { ReviewDecision, Signals, WeldDetail } from '@weld/contracts'

/**
 * Boundary between the page that loads data and the weld detail view that presents it.
 * The page owns fetching, permissions and mutations; the view owns everything on screen.
 * Frozen: both sides are built against this type.
 */
export type WeldDetailViewProps = {
  detail: WeldDetail
  /** Of the evaluation in `detail`. Undefined while loading. An empty series list means raw telemetry has expired. */
  signals: Signals | undefined
  /** The part of the weld the signals cover; null for all of it. */
  zoom: { fromMs: number; toMs: number } | null
  /** Asks the page to load that part at full detail (AC3.7); null goes back to the whole weld. */
  onZoomChange: (next: { fromMs: number; toMs: number } | null) => void
  /** True for the qa role. */
  canReview: boolean
  /** True for the qa and auditor roles. */
  canExport: boolean
  /** Resolves when the decision is stored; rejects with an Error whose message can be shown. */
  onSubmitReview: (input: { decision: ReviewDecision; note: string }) => Promise<void>
  reviewPending: boolean
  onExport: () => void
}
