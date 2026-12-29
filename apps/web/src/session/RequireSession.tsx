import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAppSelector } from '../app/hooks.ts'

export function RequireSession() {
  const { session, endedBy } = useAppSelector((state) => state.session)
  const location = useLocation()
  // Keyed by the token: after a change of role the page starts afresh and keeps nothing of the last one.
  if (session) return <Outlet key={session.accessToken} />
  // Someone who signed out on purpose starts again; anyone else comes back here.
  const from = endedBy === 'signed_out' ? undefined : `${location.pathname}${location.search}`
  return <Navigate to="/" replace state={{ from }} />
}
