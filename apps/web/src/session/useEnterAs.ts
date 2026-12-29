import type { Role } from '@weld/contracts'
import { useNavigate } from 'react-router-dom'
import { useDemoSessionMutation } from '../api/api.ts'
import { useAppDispatch } from '../app/hooks.ts'
import { hasSkippedTour } from '../tour/skipped.ts'
import { tourStarted } from '../tour/tourSlice.ts'
import { LANDING } from './landing.ts'
import { signedIn } from './sessionSlice.ts'
import { visitorId } from './visitor.ts'

export type Entry = {
  role: Role
  shop: string
  /** Where to go instead of the page the role starts on. */
  path?: string
  /**
   * `unless-skipped`: the tour starts unless this visitor skipped it for this role. `always`: they asked for it.
   * There is no tour on the way to a page the visitor chose.
   */
  tour?: 'unless-skipped' | 'always'
}

/** Signs in as a role of a shop, opens its page and, if wanted, starts its tour. */
export function useEnterAs() {
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  const [createSession, attempt] = useDemoSessionMutation()

  /** False when the sign-in failed: `attempt.error` says why. */
  async function enterAs({ role, shop, path, tour }: Entry): Promise<boolean> {
    const result = await createSession({ tenant: shop, role, visitor: visitorId() })
    if (!result.data) return false
    dispatch(signedIn(result.data))
    void navigate(path ?? LANDING[role])
    const wanted = tour === 'always' || (tour === 'unless-skipped' && !hasSkippedTour(role))
    if (wanted && !path) dispatch(tourStarted(role))
    return true
  }

  return { enterAs, attempt }
}
