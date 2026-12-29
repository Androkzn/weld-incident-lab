import type { Role } from '@weld/contracts'

/** The roles whose tour was skipped in this tab, separated by commas. */
export const SKIPPED_KEY = 'weld-review.tours-skipped'

const skippedRoles = (): string[] => (sessionStorage.getItem(SKIPPED_KEY) ?? '').split(',').filter(Boolean)

/** A tour starts by itself until the visitor skips it, each role on its own. After that they ask for it. */
export const hasSkippedTour = (role: Role): boolean => skippedRoles().includes(role)

export function rememberSkip(role: Role): void {
  sessionStorage.setItem(SKIPPED_KEY, [...new Set([...skippedRoles(), role])].join(','))
}
