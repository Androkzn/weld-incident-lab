import { useEffect, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { useAppDispatch } from '../app/hooks.ts'
import { runStop, type StopRun } from './runStop.ts'
import { TOURS, type Stop } from './scripts.ts'
import { createStage, type Stage } from './stage.ts'
import { SETTLE_MS } from './timing.ts'
import { tourEnded, type RunningTour } from './tourSlice.ts'

const prefersStill = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Plays the stops of a tour on the page that is on screen, one after the other. */
export function useGuide(
  running: RunningTour,
  stop: Stop,
  controls: RefObject<HTMLElement | null>,
  onDone: () => void,
) {
  const dispatch = useAppDispatch()
  const light = useRef<HTMLDivElement>(null)
  const person = useRef<HTMLDivElement>(null)
  const tag = useRef<HTMLSpanElement>(null)
  const bubble = useRef<HTMLDivElement>(null)
  const stage = useRef<Stage>(null)
  const run = useRef<StopRun>(null)
  const [still] = useState(prefersStill)
  const [found, setFound] = useState<RunningTour>()

  useEffect(() => {
    if (!light.current || !person.current || !tag.current || !bubble.current || !controls.current) return
    const layers = {
      light: light.current,
      person: person.current,
      tag: tag.current,
      bubble: bubble.current,
      bar: controls.current,
    }
    const opened = createStage(layers, still)
    stage.current = opened
    return () => opened.close()
  }, [controls, still])

  useEffect(() => {
    if (!stage.current) return
    const current = runStop(stop, {
      stage: stage.current,
      still,
      delayMs: running.stop === 0 ? SETTLE_MS : 0,
      isLast: running.stop === TOURS[running.role].length - 1,
      // At once, because the stage measures the words to find a place for them.
      onFound: () => flushSync(() => setFound(running)),
      onDone,
      onMissing: () => dispatch(tourEnded()),
    })
    run.current = current
    return () => current.cancel()
  }, [running, stop, still, onDone, dispatch])

  return { light, person, tag, bubble, still, isFound: found === running, next: () => run.current?.hurry() }
}
