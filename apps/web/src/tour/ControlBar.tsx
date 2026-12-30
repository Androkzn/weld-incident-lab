import type { ReactNode, RefObject } from 'react'
import { useAppDispatch } from '../app/hooks.ts'
import { RoleAvatar } from '../ui/RoleAvatar.tsx'
import { ROLE_LABEL } from '../ui/vocabulary.ts'
import { TOURS } from './scripts.ts'
import styles from './ControlBar.module.css'
import { GLIDE_MS, planStop } from './timing.ts'
import { tourSkipped, type RunningTour } from './tourSlice.ts'

type Props = {
  running: RunningTour
  controls: RefObject<HTMLElement | null>
  /** The current stop is on the page. Before that its time does not run. */
  isUnderWay: boolean
  still: boolean
  onNext: () => void
  children: ReactNode
}

/** Whose tour it is, how far it is, and the way on and out. It keeps its place during the whole tour. */
export function ControlBar({ running, controls, isUnderWay, still, onNext, children }: Props) {
  const dispatch = useAppDispatch()
  const { role, stop: current } = running
  const stops = TOURS[role]
  return (
    <section className={styles.bar} ref={controls} aria-label={`Tour: ${ROLE_LABEL[role]}`}>
      <div className={styles.progress} aria-hidden="true">
        {stops.map((stop, index) => (
          <span
            key={index}
            className={styles.step}
            data-state={index < current || (index === current && still) ? 'done' : undefined}
          >
            {index === current && isUnderWay && !still && (
              <span style={{ animationDuration: `${GLIDE_MS + planStop(stop).leaveAtMs}ms` }} />
            )}
          </span>
        ))}
      </div>
      <RoleAvatar role={role} size={40} />
      <p className={styles.words}>
        <strong>{ROLE_LABEL[role]}</strong>
        <span>
          {current + 1} of {stops.length}
        </span>
      </p>
      {children}
      <button type="button" className={styles.next} onClick={onNext}>
        Next
      </button>
      <button type="button" className={styles.skip} onClick={() => dispatch(tourSkipped(running.role))}>
        Skip tour
      </button>
    </section>
  )
}
