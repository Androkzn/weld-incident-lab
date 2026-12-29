/** A stretch of scrolling that is gone through step by step, from 0 to 1. */
export type Walk = { to: (progress: number) => void }

type Leg = { scroller: Element; by: number; done: number }

/** The page and the scrolling columns around an element, from the outside in. */
function scrollersAround(element: Element): Element[] {
  const columns: Element[] = []
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const scrolls = /auto|scroll/.test(getComputedStyle(parent).overflowY)
    if (scrolls && parent.scrollHeight > parent.clientHeight) columns.unshift(parent)
  }
  return [document.documentElement, ...columns]
}

/**
 * The way that moves an element up by `distance`. The page is left at its end, to be looked at before
 * anything is painted.
 *
 * A column that is stuck to the window does not move with the page. So every scroller is tried, and keeps
 * only the part that has moved the element.
 */
export function walk(element: Element, distance: number): Walk {
  const legs: Leg[] = []
  const scrollers = scrollersAround(element)
  // Down the page first, which brings a column up whole. Back up, the column first.
  if (distance < 0) scrollers.reverse()
  let rest = distance
  for (const scroller of scrollers) {
    const start = scroller.scrollTop
    const before = element.getBoundingClientRect().top
    scroller.scrollTop = start + rest
    const moved = before - element.getBoundingClientRect().top
    scroller.scrollTop = start + moved
    rest -= moved
    legs.push({ scroller, by: moved, done: moved })
  }

  return {
    to(progress) {
      for (const leg of legs) {
        const target = Math.round(leg.by * progress)
        // In steps, not to a position: a visitor who turns the wheel meanwhile is not pulled back.
        leg.scroller.scrollTop += target - leg.done
        leg.done = target
      }
    },
  }
}
