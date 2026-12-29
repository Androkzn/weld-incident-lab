/** The part of the weld the charts show (AC3.7). Pure, so the rules of zooming sit in one place. */

export type Range = { fromMs: number; toMs: number }

const MIN_SPAN_MS = 1000

export const clamp = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value))

/** A range inside the weld and no shorter than a second; null when it amounts to the whole weld. */
export function fitRange({ fromMs, toMs }: Range, durationMs: number): Range | null {
  const span = Math.max(toMs - fromMs, MIN_SPAN_MS)
  if (span >= durationMs) return null
  const start = clamp((fromMs + toMs - span) / 2, 0, durationMs - span)
  return { fromMs: Math.round(start), toMs: Math.round(start + span) }
}

/** Scales the view, keeping `anchorMs` where it is on screen. An anchor out of view uses the middle. */
export function zoomBy(view: Range, factor: number, anchorMs: number, durationMs: number): Range | null {
  const inView = anchorMs >= view.fromMs && anchorMs <= view.toMs
  const anchor = inView ? anchorMs : (view.fromMs + view.toMs) / 2
  const fromMs = anchor - (anchor - view.fromMs) * factor
  return fitRange({ fromMs, toMs: fromMs + (view.toMs - view.fromMs) * factor }, durationMs)
}

/** An interval with as much again on each side, and at least a second, so it can be seen in context. */
export function around(startMs: number, endMs: number, durationMs: number): Range | null {
  const padding = Math.max(endMs - startMs, MIN_SPAN_MS)
  return fitRange({ fromMs: startMs - padding, toMs: endMs + padding }, durationMs)
}
