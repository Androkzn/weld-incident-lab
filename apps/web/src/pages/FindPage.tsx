import { Navigate, useParams } from 'react-router-dom'
import { useWeldsInfiniteQuery } from '../api/api.ts'
import { describeError } from '../api/errors.ts'
import { filtersFromSearchParams, queuePath } from '../queue/filtersCodec.ts'
import { NotFoundPage } from './NotFoundPage.tsx'

/** The address to share for a weld: it holds the number people know, not the internal id. */
export function FindPage() {
  // Through the codec, so that the queue accepts whatever is accepted here.
  const { find } = filtersFromSearchParams(new URLSearchParams({ find: useParams().weldNo ?? '' }))
  return find ? <Find weldNo={find} /> : <NotFoundPage />
}

function Find({ weldNo }: { weldNo: string }) {
  const welds = useWeldsInfiniteQuery({ find: weldNo })
  const items = welds.currentData?.pages[0]?.items

  if (items) {
    // The search also matches job numbers, so the weld number is compared again.
    const weld = items.find((item) => item.weldNo === weldNo)
    return <Navigate to={weld ? `/welds/${weld.uid}` : queuePath({ find: weldNo })} replace />
  }
  return (
    <div className="page">
      {!welds.isError && <p role="status">Looking for weld {weldNo}…</p>}
      {welds.isError && (
        <div className="notice notice-error" role="alert">
          <p>{describeError(welds.error)}</p>
          <button type="button" className="button" onClick={() => void welds.refetch()}>
            Try again
          </button>
        </div>
      )}
    </div>
  )
}
