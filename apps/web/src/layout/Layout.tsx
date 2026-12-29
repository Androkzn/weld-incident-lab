import { Link, Outlet, useLocation } from 'react-router-dom'
import { useAppSelector } from '../app/hooks.ts'
import { BrandMark } from '../ui/BrandMark.tsx'
import { TimeZoneContext } from '../ui/time-zone.ts'
import { SYNTHETIC_NOTICE } from '../ui/vocabulary.ts'
import { Tour } from '../tour/Tour.tsx'
import { AccountMenu } from './AccountMenu.tsx'
import { Author } from './Author.tsx'
import { ErrorBoundary } from './ErrorBoundary.tsx'
import styles from './Layout.module.css'
import { SectionLinks } from './SectionLinks.tsx'
import { Tabs } from './Tabs.tsx'
import { TourButton } from './TourButton.tsx'
import { useScrollReset } from './useScrollReset.ts'

export function Layout() {
  const user = useAppSelector((state) => state.session.session?.user)
  const { pathname } = useLocation()
  useScrollReset()

  return (
    <TimeZoneContext value={user?.tenant.timeZone ?? 'UTC'}>
      <div className={styles.app}>
        <a className={styles.skip} href="#main">
          Skip to content
        </a>
        <header className={styles.header}>
          <Link className={styles.product} to="/">
            <BrandMark />
            Weld Review
          </Link>
          {user && (
            <>
              <AccountMenu user={user} />
              <Tabs />
              <TourButton role={user.role} />
            </>
          )}
          {!user && pathname === '/' && <SectionLinks />}
          {/* Apart from the rest: the author is not one of the people in the demo. */}
          <div className={styles.author}>
            <Author compact={user !== undefined} />
          </div>
        </header>
        <Tour />
        <main id="main" className={styles.main} tabIndex={-1}>
          {/* Keyed by path so that leaving a broken screen clears the error. */}
          <ErrorBoundary key={pathname}>
            <Outlet />
          </ErrorBoundary>
        </main>
        <footer className={styles.footer}>
          <p>{SYNTHETIC_NOTICE}</p>
        </footer>
      </div>
    </TimeZoneContext>
  )
}
