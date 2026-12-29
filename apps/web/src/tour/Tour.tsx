import { useCallback, useRef, useState, type RefObject } from 'react'
import { useAppDispatch, useAppSelector } from '../app/hooks.ts'
import { ControlBar } from './ControlBar.tsx'
import { TOURS, type Stop } from './scripts.ts'
import styles from './Tour.module.css'
import { tourAdvanced, type RunningTour } from './tourSlice.ts'
import { useGuide } from './useGuide.ts'
import { useWayOut } from './useWayOut.ts'
import { ROLE_LABEL } from '../ui/vocabulary.ts'
import { RoleAvatar } from '../ui/RoleAvatar.tsx'
import { YourTurn } from './YourTurn.tsx'

/** The guided tour of a role: a pointer that works through the person's day (R15). */
export function Tour() {
  const running = useAppSelector((state) => state.tour.running)
  // Keyed by role: the next person comes with a pointer of their own.
  return running && <TourOfRole key={running.role} running={running} />
}

function TourOfRole({ running }: { running: RunningTour }) {
  const dispatch = useAppDispatch()
  const controls = useRef<HTMLElement>(null)
  const [hadFocus, setHadFocus] = useState(false)
  useWayOut(controls)

  const advance = useCallback(() => {
    // The last card takes the place of the bar. A focus that was in the bar has to go on there.
    setHadFocus(controls.current?.contains(document.activeElement) ?? false)
    dispatch(tourAdvanced())
  }, [dispatch])

  const stop = TOURS[running.role][running.stop]
  if (!stop) return <YourTurn role={running.role} controls={controls} takeFocus={hadFocus} />
  return <Guide running={running} stop={stop} controls={controls} onDone={advance} />
}

type GuideProps = {
  running: RunningTour
  stop: Stop
  controls: RefObject<HTMLElement | null>
  onDone: () => void
}

/** The page with one area in the light, the person who points into it, and what they say. */
function Guide({ running, stop, controls, onDone }: GuideProps) {
  const { role } = running
  const { light, person, tag, bubble, isFound, still, next } = useGuide(running, stop, controls, onDone)
  return (
    <>
      <div className={styles.light} ref={light} aria-hidden="true" />
      <div className={styles.person} ref={person} data-role={role} aria-hidden="true">
        <span className={styles.ring} />
        <svg className={styles.arrow} width="24" height="24" viewBox="0 0 24 24">
          <path d="M3 3 9.6 20.6 12.4 12.9 20 10Z" />
        </svg>
        <span className={styles.tag} ref={tag}>
          <RoleAvatar role={role} size={40} />
          <span className={styles.name}>{ROLE_LABEL[role]}</span>
        </span>
      </div>
      <ControlBar running={running} controls={controls} isUnderWay={isFound} still={still} onNext={next}>
        <div className={styles.bubble} ref={bubble} aria-live="polite">
          {isFound && <p>{stop.text}</p>}
        </div>
      </ControlBar>
    </>
  )
}
