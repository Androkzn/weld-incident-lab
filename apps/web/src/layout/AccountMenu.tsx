import type { User } from '@weld/contracts'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useDemoOptionsQuery } from '../api/api.ts'
import { describeError } from '../api/errors.ts'
import { useAppDispatch } from '../app/hooks.ts'
import { sessionEnded } from '../session/sessionSlice.ts'
import { useEnterAs, type Entry } from '../session/useEnterAs.ts'
import { RoleAvatar } from '../ui/RoleAvatar.tsx'
import { ShopLogo } from '../ui/ShopLogo.tsx'
import { shopProfile } from '../ui/shops.ts'
import { ROLE_LABEL, ROLE_QUESTION } from '../ui/vocabulary.ts'
import styles from './AccountMenu.module.css'

/** Who is looking and at which shop. In the demo either can be changed here without signing out. */
export function AccountMenu({ user }: { user: User }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panelId = useId()
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  const options = useDemoOptionsQuery().data
  const { enterAs, attempt } = useEnterAs()
  const { role, tenant } = user

  function close() {
    setOpen(false)
    trigger.current?.focus()
  }

  useEffect(() => {
    if (!open) return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    // A click elsewhere, or the focus moving on, leaves the menu without pulling the focus back.
    const onLeave = (event: Event) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onLeave)
    document.addEventListener('focusin', onLeave)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onLeave)
      document.removeEventListener('focusin', onLeave)
    }
  }, [open])

  /**
   * Always to the page the role starts on: another role has other work to do, and the address on
   * screen may name a weld or a cell of the last shop.
   */
  async function change(next: Entry) {
    if (attempt.isLoading) return
    const isCurrent = next.role === role && next.shop === tenant.slug
    if (isCurrent || (await enterAs(next))) close()
  }

  function signOut() {
    dispatch(sessionEnded('signed_out'))
    void navigate('/')
  }

  return (
    <div className={styles.account} ref={root}>
      <button
        type="button"
        className={styles.trigger}
        ref={trigger}
        aria-label={`Viewing as ${ROLE_LABEL[role]}, ${tenant.name}`}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(!open)}
      >
        <RoleAvatar role={role} size={36} />
        <span className={styles.who}>
          <span className={styles.name}>{ROLE_LABEL[role]}</span>
          <span className={styles.shop}>{tenant.name}</span>
        </span>
        <svg className={styles.chevron} width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d="m2 4.5 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="2" />
        </svg>
      </button>
      {open && (
        <div className={styles.panel} id={panelId} aria-busy={attempt.isLoading}>
          {attempt.error && (
            <p className="notice notice-error" role="alert">
              {describeError(attempt.error)}
            </p>
          )}
          {options && (
            <>
              <Group title="View as">
                {options.roles.map((option) => (
                  <Choice
                    key={option}
                    picture={<RoleAvatar role={option} size={40} />}
                    label={ROLE_LABEL[option]}
                    detail={ROLE_QUESTION[option]}
                    current={option === role}
                    busy={attempt.isLoading}
                    onChoose={() => void change({ role: option, shop: tenant.slug, tour: 'unless-skipped' })}
                  />
                ))}
              </Group>
              <Group title="Shop">
                {options.tenants.map(({ slug, name }) => (
                  <Choice
                    key={slug}
                    picture={<ShopLogo shop={slug} size={40} />}
                    label={name}
                    detail={shopProfile(slug)?.industry}
                    current={slug === tenant.slug}
                    busy={attempt.isLoading}
                    onChoose={() => void change({ role, shop: slug })}
                  />
                ))}
              </Group>
            </>
          )}
          <button type="button" className={styles.signOut} onClick={signOut}>
            Sign out
          </button>
        </div>
      )}
    </div>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <div className={styles.group} role="group" aria-labelledby={id}>
      <p className={styles.heading} id={id}>
        {title}
      </p>
      {children}
    </div>
  )
}

type ChoiceProps = {
  picture: ReactNode
  label: string
  detail?: string
  current: boolean
  busy: boolean
  onChoose: () => void
}

function Choice({ picture, label, detail, current, busy, onChoose }: ChoiceProps) {
  return (
    // Not `disabled` while busy: that would drop the keyboard focus out of the menu.
    <button
      type="button"
      className={styles.choice}
      aria-current={current}
      aria-disabled={busy}
      onClick={onChoose}
    >
      {picture}
      <span className={styles.words}>
        <span className={styles.label}>{label}</span>
        {detail && <span className={styles.detail}>{detail}</span>}
      </span>
      {current && (
        <svg className={styles.check} width="18" height="18" viewBox="0 0 16 16" aria-hidden="true">
          <path d="m3 8.5 3.2 3.2L13 5" fill="none" stroke="currentColor" strokeWidth="2" />
        </svg>
      )}
    </button>
  )
}
