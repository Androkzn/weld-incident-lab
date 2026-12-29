import type { Stop } from './scripts.ts'

const find = (mark: string) => document.querySelector<HTMLElement>(`[data-tour="${mark}"]`)

/** The area around the element itself. Another card with the same mark may stand before it on the page. */
const areaOf = (element: HTMLElement, show: string) =>
  element.closest<HTMLElement>(`[data-tour="${show}"]`) ?? find(show)

/** The mark in the same area as another one, whatever the order of the areas on the page. */
const findBeside = (mark: string, near: string, show: string) =>
  find(near)?.closest(`[data-tour="${show}"]`)?.querySelector<HTMLElement>(`[data-tour="${mark}"]`)

/**
 * The element a stop points at and the area it keeps in the light, or null while the page does not have
 * them. Looked up again each time: a list that reloads replaces its rows.
 */
export function locate({ mark, show, near }: Stop): { element: HTMLElement; area: HTMLElement } | null {
  const element = (near && show ? findBeside(mark, near, show) : null) ?? find(mark)
  // Without boxes it is in the document, but not on the screen.
  if (!element || element.getClientRects().length === 0) return null
  return { element, area: (show ? areaOf(element, show) : null) ?? element }
}
