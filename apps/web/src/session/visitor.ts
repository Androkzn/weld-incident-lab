const VISITOR_KEY = 'weld-review.visitor'

let inMemory: string | undefined

/**
 * One id per browser tab, so that a visitor of the demo stays the same person when they change the role: what
 * they close as the engineer is closed for the manager too. Without storage it lasts until a reload.
 */
export function visitorId(): string {
  try {
    const stored = sessionStorage.getItem(VISITOR_KEY)
    if (stored) return stored
    const created = (inMemory ??= crypto.randomUUID())
    sessionStorage.setItem(VISITOR_KEY, created)
    return created
  } catch {
    return (inMemory ??= crypto.randomUUID())
  }
}
