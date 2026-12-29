import { Session } from '@weld/contracts'

export const SESSION_KEY = 'weld-review.session'

export const isExpired = (session: Session): boolean => Date.parse(session.expiresAt) <= Date.now()

/** sessionStorage, not localStorage: the token ends with the tab. */
export function loadSession(): Session | null {
  const stored = sessionStorage.getItem(SESSION_KEY)
  if (stored === null) return null
  try {
    const parsed = Session.safeParse(JSON.parse(stored))
    if (parsed.success && !isExpired(parsed.data)) return parsed.data
  } catch {
    // Unreadable storage is the same as no session.
  }
  sessionStorage.removeItem(SESSION_KEY)
  return null
}

export function saveSession(session: Session | null): void {
  if (session) sessionStorage.setItem(SESSION_KEY, JSON.stringify(session))
  else sessionStorage.removeItem(SESSION_KEY)
}
