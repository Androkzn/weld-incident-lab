import type { Role } from '@weld/contracts'
import { useNavigate } from 'react-router-dom'
import { useAppDispatch, useAppSelector } from '../app/hooks.ts'
import { LANDING } from '../session/landing.ts'
import { tourStarted } from '../tour/tourSlice.ts'
import { Icon } from '../ui/Icon.tsx'
import styles from './TourButton.module.css'

/** The tour of the role starts by itself only once. Here a visitor gets it again (AC15.1). */
export function TourButton({ role }: { role: Role }) {
  const running = useAppSelector((state) => state.tour.running !== null)
  const dispatch = useAppDispatch()
  const navigate = useNavigate()

  function start() {
    void navigate(LANDING[role])
    dispatch(tourStarted(role))
  }

  return (
    <button
      type="button"
      className={styles.tour}
      aria-label="Take the tour"
      disabled={running}
      onClick={start}
    >
      <Icon name="play" />
      <span className={styles.words}>Take the tour</span>
    </button>
  )
}
