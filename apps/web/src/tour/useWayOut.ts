import { useEffect, useRef, type RefObject } from 'react'
import { NavigationType, useLocation, useNavigationType } from 'react-router-dom'
import { useAppDispatch } from '../app/hooks.ts'
import { tourEnded } from './tourSlice.ts'

/** A focused control is pressed with these. */
const PRESS_KEYS = ['Enter', ' ']

/**
 * The visitor takes over (AC15.3): a press on the page, Escape, or Back and Forward of the browser end
 * the tour. Each of them does what it always does.
 */
export function useWayOut(controls: RefObject<HTMLElement | null>): void {
  const dispatch = useAppDispatch()
  const location = useLocation()
  const navigation = useNavigationType()
  const shown = useRef(location)

  useEffect(() => {
    const isOnPage = ({ target }: Event) => target instanceof Node && !controls.current?.contains(target)

    function onPointerDown(event: PointerEvent) {
      if (isOnPage(event)) dispatch(tourEnded())
    }
    function onKeyDown(event: KeyboardEvent) {
      const isPress = PRESS_KEYS.includes(event.key) && event.target !== document.body && isOnPage(event)
      if (event.key === 'Escape' || isPress) dispatch(tourEnded())
    }

    // Before the page, which may keep the event to itself. The presses of the tour are clicks alone.
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [controls, dispatch])

  useEffect(() => {
    if (shown.current === location) return
    shown.current = location
    if (navigation === NavigationType.Pop) dispatch(tourEnded())
  }, [location, navigation, dispatch])
}
