import { useEffect } from 'react'
import { useAppDispatch, useAppSelector } from '../app/hooks.ts'
import { sessionEnded } from './sessionSlice.ts'

// setTimeout overflows above this and would fire at once.
const MAX_DELAY_MS = 2_147_483_647

/** Ends the session when its token expires, even if no request is made. */
export function useSessionExpiry(): void {
  const expiresAt = useAppSelector((state) => state.session.session?.expiresAt)
  const dispatch = useAppDispatch()

  useEffect(() => {
    if (!expiresAt) return undefined
    const delay = Math.min(Math.max(Date.parse(expiresAt) - Date.now(), 0), MAX_DELAY_MS)
    const timer = setTimeout(() => dispatch(sessionEnded('expired')), delay)
    return () => clearTimeout(timer)
  }, [expiresAt, dispatch])
}
