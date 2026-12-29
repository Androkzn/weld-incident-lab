import type { KeyboardEvent } from 'react'
import type { WeldClock } from './useWeldClock.ts'
import { clamp, type Range } from './zoom.ts'

const FINE_STEP_MS = 100
const COARSE_STEP_MS = 1000

/** AC12.1: the keys shared by the charts and the seek bar. `range` is what the control shows. */
export function handleSliderKey(event: KeyboardEvent, clock: WeldClock, range: Range): void {
  const step = event.shiftKey ? COARSE_STEP_MS : FINE_STEP_MS
  const targets: Record<string, number> = {
    ArrowLeft: clock.positionMs - step,
    ArrowDown: clock.positionMs - step,
    ArrowRight: clock.positionMs + step,
    ArrowUp: clock.positionMs + step,
    Home: range.fromMs,
    End: range.toMs,
  }
  const target = targets[event.key]
  if (target === undefined) return
  event.preventDefault()
  clock.seek(clamp(target, range.fromMs, range.toMs))
}
