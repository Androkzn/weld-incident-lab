import type { Stop } from './scripts.ts'

/** The page before may have the same marks, and is still on screen while the router moves on. */
export const SETTLE_MS = 600
export const GLIDE_MS = 700
/** The arrow dips, then the element reacts: the eye sees the cause first. */
export const DIP_MS = 160
/** The words fade before the next stop begins. */
export const FADE_MS = 180
/** How often a page that is still loading is looked at. */
export const TICK_MS = 50

/** Long enough for an API that has to start first. */
const WAIT_MS = 10_000
/** The page of an optional stop is on screen already. What it does not have by now will not come. */
const OPTIONAL_WAIT_MS = 400

const LOOK_MS = 1200
const PER_CHARACTER_MS = 35
/** The least time to see what a press did. */
const WATCH_MS = 1200

export type Plan = {
  /** How long to wait for the element. */
  waitMs: number
  /** When it is pressed, counted from the moment its words appear. Null when it is only pointed at. */
  pressAtMs: number | null
  /** When the next stop begins, counted from the same moment. */
  leaveAtMs: number
}

/** Time to read the words. The press comes half-way, so that its effect is seen while they still stand. */
export function planStop({ text, press, holdMs = WATCH_MS, optional }: Stop): Plan {
  const waitMs = optional ? OPTIONAL_WAIT_MS : WAIT_MS
  const readMs = LOOK_MS + PER_CHARACTER_MS * text.length
  if (!press) return { waitMs, pressAtMs: null, leaveAtMs: readMs }
  const pressAtMs = Math.round(readMs / 2)
  return { waitMs, pressAtMs, leaveAtMs: Math.max(readMs, pressAtMs + holdMs) }
}
