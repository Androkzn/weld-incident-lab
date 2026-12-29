import { locate } from './marks.ts'
import type { Stop } from './scripts.ts'
import type { Stage } from './stage.ts'
import { DIP_MS, FADE_MS, GLIDE_MS, planStop, TICK_MS } from './timing.ts'

type Options = {
  stage: Stage
  /** The visitor asked for less motion: nothing happens by itself (AC15.5). */
  still: boolean
  /** Before the element is looked for. */
  delayMs: number
  isLast: boolean
  /** The element is there: its words can be put on the page. */
  onFound: () => void
  /** The stop is over, or passed over. */
  onDone: () => void
  /** The page never got the element. */
  onMissing: () => void
}

export type StopRun = {
  /** Does at once what is left to do here, and goes on. Before the element is there, as soon as it is. */
  hurry: () => void
  cancel: () => void
}

/**
 * Lives through one stop of a tour: waits for the element, goes there, speaks, presses and leaves. There
 * is never more than one timer, so there is never more than one thing to cancel.
 */
export function runStop(stop: Stop, options: Options): StopRun {
  const { stage, still, delayMs, isLast, onFound, onDone, onMissing } = options
  const { waitMs, pressAtMs, leaveAtMs } = planStop(stop)
  let timer = 0
  let isFound = false
  let isPressed = false
  let isHurried = false
  let isOver = false

  function after(ms: number, step: () => void): void {
    // The press itself may have ended the tour.
    if (isOver) return
    // A visitor who looks into another tab misses nothing: the tour waits for them.
    timer = window.setTimeout(() => (document.hidden ? after(TICK_MS, step) : step()), ms)
  }

  function end(report: () => void): void {
    if (isOver) return
    isOver = true
    report()
  }

  function whenThere(then: (element: HTMLElement) => void, leftMs = waitMs): void {
    const target = locate(stop)
    if (target) then(target.element)
    else if (leftMs > 0) after(TICK_MS, () => whenThere(then, leftMs - TICK_MS))
    else end(stop.optional ? onDone : onMissing)
  }

  function press(then: () => void): void {
    whenThere((element) => {
      isPressed = true
      element.click()
      then()
    })
  }

  function arrive(): void {
    isFound = true
    if (isHurried) return finish()
    onFound()
    stage.turnTo(stop)
    if (still) stage.speak()
    else after(GLIDE_MS, speak)
  }

  function speak(): void {
    stage.speak()
    if (pressAtMs === null) after(leaveAtMs - FADE_MS, leave)
    else after(pressAtMs - DIP_MS, () => dip(leaveAtMs - pressAtMs))
  }

  function dip(watchMs: number): void {
    stage.press()
    after(DIP_MS, () => press(() => after(watchMs - FADE_MS, leave)))
  }

  function leave(): void {
    stage.hush(isLast)
    after(FADE_MS, () => end(onDone))
  }

  function finish(): void {
    if (stop.press && !isPressed) press(() => end(onDone))
    else end(onDone)
  }

  after(delayMs, () => whenThere(arrive))

  return {
    hurry() {
      isHurried = true
      if (!isFound || isOver) return
      window.clearTimeout(timer)
      finish()
    },
    cancel() {
      isOver = true
      window.clearTimeout(timer)
    },
  }
}
