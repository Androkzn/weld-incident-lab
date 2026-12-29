import type { Stop } from './scripts.ts'

const find = (mark: string) => document.querySelector<HTMLElement>(`[data-tour="${mark}"]`)

/**
 * The element a stop points at and the area it keeps in the light, or null while the page does not have
 * them. Looked up again each time: a list that reloads replaces its rows.
 */
export function locate({ mark, show }: Stop): { element: HTMLElement; area: HTMLElement } | null {
  const element = find(mark)
  // Without boxes it is in the document, but not on the screen.
  if (!element || element.getClientRects().length === 0) return null
  return { element, area: (show ? find(show) : null) ?? element }
}
