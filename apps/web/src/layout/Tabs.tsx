import type { Role } from '@weld/contracts'
import { Link, useLocation } from 'react-router-dom'
import { LANDING } from '../session/landing.ts'
import { currentTab } from './currentTab.ts'
import styles from './Tabs.module.css'

/** Each role has a page of its own and starts there (AC13.6). All of them are open to everyone. */
const TABS: readonly { role: Role; label: string }[] = [
  { role: 'manager', label: 'Overview' },
  { role: 'qa', label: 'Review queue' },
  { role: 'auditor', label: 'Decided welds' },
]

export function Tabs() {
  const { pathname, search } = useLocation()
  const current = currentTab(pathname, search)
  return (
    <nav className={styles.tabs} aria-label="Main">
      {TABS.map(({ role, label }) => (
        <Link key={role} to={LANDING[role]} aria-current={role === current?.role ? current.mark : undefined}>
          {label}
        </Link>
      ))}
    </nav>
  )
}
