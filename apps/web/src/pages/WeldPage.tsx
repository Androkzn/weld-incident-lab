import type { ReviewDecision, Role, Signals, WeldDetail } from '@weld/contracts'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { z } from 'zod'
import {
  api,
  useCreateReviewMutation,
  useEvidencePackageMutation,
  useSignalsQuery,
  useWeldQuery,
} from '../api/api.ts'
import { describeError, isNotFound, isStaleEvaluation, outcomeUnknown } from '../api/errors.ts'
import { useAppDispatch, useAppSelector } from '../app/hooks.ts'
import { WeldDetailView, type WeldDetailViewProps } from '../features/weld-detail/index.tsx'
import { asksForDecided } from '../queue/filtersCodec.ts'
import { downloadJson } from './downloadJson.ts'
import { NotFoundPage } from './NotFoundPage.tsx'

export function WeldPage() {
  const uid = z.uuid().safeParse(useParams().uid)
  const { search } = useLocation()
  const role = useAppSelector((state) => state.session.session?.user.role)
  if (!role) return null
  if (!uid.success) return <NotFoundPage />
  // Keyed so that nothing from one weld (an idempotency key, a message) carries over to another.
  return <Weld key={uid.data} uid={uid.data} role={role} listSearch={search} />
}

/** `listSearch` holds the filters of the list the weld was opened from. */
function Weld({ uid, role, listSearch }: { uid: string; role: Role; listSearch: string }) {
  const weld = useWeldQuery(uid)
  const { signals, shown, onZoomChange } = useZoomedSignals(uid, weld.currentData?.evaluation.evaluationNo)
  const [createReview, review] = useCreateReviewMutation()
  const [exportPackage, exported] = useEvidencePackageMutation()
  const submit = useIdempotentSubmit(uid, createReview)

  async function submitReview(detail: WeldDetail, input: ReviewInput) {
    try {
      // AC4.5: the decision covers the evaluation that is on screen.
      await submit({ ...input, evaluationNo: detail.evaluation.evaluationNo })
    } catch (error) {
      if (!(error instanceof StaleEvaluation)) throw error
      await weld.refetch()
      // A new finding may lie outside the part that was on screen.
      onZoomChange(null)
      throw new Error(
        'This record was evaluated again while you were looking at it, so nothing was recorded. ' +
          'The new result is on screen: look once more, then decide.',
        { cause: error },
      )
    }
  }

  async function onExport(detail: WeldDetail) {
    const result = await exportPackage(uid)
    if (result.data !== undefined) downloadJson(`weld-${detail.weldNo}-evidence.json`, result.data)
  }

  const detail = weld.currentData
  const back = (
    <Link to={`/queue${listSearch}`} className="back">
      {asksForDecided(listSearch) ? 'Back to the decided welds' : 'Back to the review queue'}
    </Link>
  )

  if (!detail) {
    return (
      <div className="page">
        {back}
        {!weld.isError && <p role="status">Loading weld…</p>}
        {weld.isError && isNotFound(weld.error) && (
          <>
            <h1>Weld not found</h1>
            <p>There is no weld with this id in your tenant.</p>
          </>
        )}
        {weld.isError && !isNotFound(weld.error) && (
          <div className="notice notice-error" role="alert">
            <p>{describeError(weld.error)}</p>
            <button type="button" className="button" onClick={() => void weld.refetch()}>
              Try again
            </button>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="page">
      {back}
      {weld.error && (
        <p className="notice notice-error" role="alert">
          This weld could not be refreshed. {describeError(weld.error)}
        </p>
      )}
      {signals.error && (
        <div className="notice notice-error" role="alert">
          <p>Signals could not be loaded. {describeError(signals.error)}</p>
          <button type="button" className="button" onClick={() => void signals.refetch()}>
            Try again
          </button>
        </div>
      )}
      {exported.error && (
        <p className="notice notice-error" role="alert">
          The export failed. {describeError(exported.error)}
        </p>
      )}
      <WeldDetailView
        detail={detail}
        signals={shown?.signals}
        zoom={shown ? shown.zoom : null}
        onZoomChange={onZoomChange}
        canReview={role === 'qa'}
        canExport={role === 'qa' || role === 'auditor'}
        onSubmitReview={(input) => submitReview(detail, input)}
        reviewPending={review.isLoading}
        onExport={() => void onExport(detail)}
      />
    </div>
  )
}

type Zoom = WeldDetailViewProps['zoom']

/**
 * The signals of the whole weld or of the zoomed part (AC3.7). What is on screen stays there, with
 * the range it covers, until the next part has arrived.
 *
 * The weld and its signals are two requests, and late data can arrive between them. A chart is shown
 * only beside the evaluation it belongs to (AC4.5); otherwise the older of the two is read again.
 */
function useZoomedSignals(uid: string, evaluationNo: number | undefined) {
  const dispatch = useAppDispatch()
  const [zoom, setZoom] = useState<Zoom>(null)
  const signals = useSignalsQuery(zoom ? { uid, ...zoom } : { uid })
  const [shown, setShown] = useState<{ signals: Signals; zoom: Zoom }>()
  if (signals.currentData && signals.currentData !== shown?.signals) {
    setShown({ signals: signals.currentData, zoom })
  }

  const shownNo = shown?.signals.evaluationNo
  useEffect(() => {
    if (shownNo === undefined || evaluationNo === undefined || shownNo === evaluationNo) return
    dispatch(api.util.invalidateTags([{ type: shownNo < evaluationNo ? 'Signals' : 'Weld', id: uid }]))
  }, [dispatch, uid, shownNo, evaluationNo])

  function onZoomChange(next: Zoom) {
    if (!next) return setZoom(null)
    // The server takes whole milliseconds, and a range has to hold at least one.
    const fromMs = Math.max(0, Math.floor(next.fromMs))
    setZoom({ fromMs, toMs: Math.max(fromMs + 1, Math.ceil(next.toMs)) })
  }

  return { signals, shown: shownNo === evaluationNo ? shown : undefined, onZoomChange }
}

type CreateReviewTrigger = ReturnType<typeof useCreateReviewMutation>[0]
type ReviewInput = { decision: ReviewDecision; note: string }

class StaleEvaluation extends Error {}

/**
 * One idempotency key per attempt (AC4.3). The key is kept while the outcome of an attempt is
 * unknown, so sending the same decision again cannot record it twice.
 */
function useIdempotentSubmit(uid: string, createReview: CreateReviewTrigger) {
  const pending = useRef<{ signature: string; key: string } | null>(null)

  return async ({ decision, note, evaluationNo }: ReviewInput & { evaluationNo: number }): Promise<void> => {
    const signature = JSON.stringify([decision, note, evaluationNo])
    if (pending.current?.signature !== signature) {
      pending.current = { signature, key: crypto.randomUUID() }
    }
    const result = await createReview({
      uid,
      decision,
      note,
      evaluationNo,
      idempotencyKey: pending.current.key,
    })
    if (result.error === undefined) {
      pending.current = null
      return
    }
    if (!outcomeUnknown(result.error)) pending.current = null
    if (isStaleEvaluation(result.error)) throw new StaleEvaluation()
    throw new Error(describeError(result.error))
  }
}
