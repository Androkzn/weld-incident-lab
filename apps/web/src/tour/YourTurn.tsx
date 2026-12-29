import { Role } from '@weld/contracts'
import { useEffect, useState, type RefObject } from 'react'
import { describeError } from '../api/errors.ts'
import { useAppDispatch, useAppSelector } from '../app/hooks.ts'
import { useEnterAs } from '../session/useEnterAs.ts'
import { RoleAvatar } from '../ui/RoleAvatar.tsx'
import { ROLE_LABEL } from '../ui/vocabulary.ts'
import { YOUR_TURN } from './scripts.ts'
import { tourEnded } from './tourSlice.ts'
import styles from './YourTurn.module.css'

/**
 * The other people stand where "Next" was. For someone who presses that quickly, one press too many must
 * not sign them in as another person.
 */
const READY_MS = 500

type Props = {
  role: Role
  controls: RefObject<HTMLElement | null>
  /** The control bar, which was here before, had the keyboard focus. */
  takeFocus: boolean
}

/** The end of a tour: the page is the visitor's now, or they follow another person. */
export function YourTurn({ role, controls, takeFocus }: Props) {
  const dispatch = useAppDispatch()
  const shop = useAppSelector((state) => state.session.session?.user.tenant.slug)
  const { enterAs, attempt } = useEnterAs()
  const [isReady, setReady] = useState(false)
  const isBusy = !isReady || attempt.isLoading

  useEffect(() => {
    const timer = window.setTimeout(() => setReady(true), READY_MS)
    return () => window.clearTimeout(timer)
  }, [])

  function follow(other: Role) {
    if (shop && !isBusy) void enterAs({ role: other, shop, tour: 'always' })
  }

  return (
    <section className={styles.card} ref={controls} aria-label={`Tour: ${ROLE_LABEL[role]}`}>
      <RoleAvatar role={role} size={56} />
      <div className={styles.words} role="status">
        <h2>Your turn</h2>
        <p>{YOUR_TURN[role]}</p>
      </div>
      {attempt.error && (
        <p className={`notice notice-error ${styles.failure}`} role="alert">
          {describeError(attempt.error)}
        </p>
      )}
      <button
        type="button"
        className={styles.explore}
        autoFocus={takeFocus}
        onClick={() => dispatch(tourEnded())}
      >
        Explore on my own
      </button>
      <p className={styles.or}>Or watch another person at work</p>
      <div className={styles.others}>
        {Role.options
          .filter((other) => other !== role)
          .map((other) => (
            // Not `disabled` while busy: that would drop the keyboard focus out of the card.
            <button
              key={other}
              type="button"
              className={styles.follow}
              aria-label={`${ROLE_LABEL[other]}'s tour`}
              aria-disabled={isBusy}
              onClick={() => follow(other)}
            >
              <RoleAvatar role={other} size={32} />
              {ROLE_LABEL[other]}
            </button>
          ))}
      </div>
    </section>
  )
}
