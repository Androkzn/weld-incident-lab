import type { Role } from '@weld/contracts'

/** The roles whose tour has started by itself in this tab, separated by commas. */
export const SEEN_KEY = 'weld-review.tours-seen'

const seenRoles = (): string[] => (sessionStorage.getItem(SEEN_KEY) ?? '').split(',').filter(Boolean)

/** A tour starts by itself once per role. After that the visitor asks for it. */
export const hasSeenTour = (role: Role): boolean => seenRoles().includes(role)

export function rememberTour(role: Role): void {
  sessionStorage.setItem(SEEN_KEY, [...new Set([...seenRoles(), role])].join(','))
}
