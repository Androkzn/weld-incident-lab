import { Role } from '@weld/contracts'
import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useDemoDatasetQuery, useDemoOptionsQuery } from '../api/api.ts'
import { apiBase } from '../api/baseQuery.ts'
import { describeError } from '../api/errors.ts'
import { useAppSelector } from '../app/hooks.ts'
import { WelcomeView } from '../features/welcome/index.tsx'
import { NOT_RUN, type Load } from '../live-test/report.ts'
import { createLiveTest } from '../live-test/run.ts'
import { useEnterAs } from '../session/useEnterAs.ts'

// The shop that holds the showcase records.
const SHOWCASE_SHOP = 'northline'

const isThisComputer = (url: string): boolean => /^https?:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(url)

/** The live test and its state. The test itself knows nothing of React. */
function useLiveTest() {
  const base = apiBase()
  const [report, setReport] = useState(NOT_RUN)
  const [test] = useState(() =>
    createLiveTest({ base, fetch: (url, init) => fetch(url, init), now: () => performance.now() }),
  )
  useEffect(() => () => test.stop(), [test])
  return {
    report,
    system: isThisComputer(base) ? 'the system on this computer' : 'the running system on AWS',
    onRun: (concurrency?: Load) => void test.run(setReport, concurrency),
  }
}

/** The address a visitor was sent here from. Only paths inside this app are followed. */
function requestedPath(state: unknown): string | undefined {
  const from = typeof state === 'object' && state !== null && 'from' in state ? state.from : undefined
  return typeof from === 'string' && /^\/(?!\/)/.test(from) ? from : undefined
}

/** The first page, open to everyone: what the product is, and the demo sign-in. */
export function WelcomePage() {
  const { session, endedBy } = useAppSelector((state) => state.session)
  const requested = requestedPath(useLocation().state)
  const options = useDemoOptionsQuery()
  const dataset = useDemoDatasetQuery()
  const { enterAs, attempt } = useEnterAs()
  const [chosenShop, setShop] = useState(session?.user.tenant.slug ?? '')
  const liveTest = useLiveTest()

  const tenants = options.data?.tenants ?? []
  const preselected = tenants.find((option) => option.slug === SHOWCASE_SHOP) ?? tenants[0]
  const tenant = chosenShop || preselected?.slug || ''

  const failure = options.error ?? attempt.error
  const expired = endedBy === 'expired' || endedBy === 'unauthorized'
  return (
    <>
      {expired && (
        <p className="notice notice-warning" role="status">
          Your session ended. Sign in again to continue.
        </p>
      )}
      {failure && (
        <div className="notice notice-error" role="alert">
          <p>{describeError(failure)}</p>
          {options.error && (
            <button type="button" className="button" onClick={() => void options.refetch()}>
              Try again
            </button>
          )}
        </div>
      )}
      <WelcomeView
        dataset={dataset.data}
        tenants={tenants}
        tenant={tenant}
        onTenantChange={setShop}
        roles={options.data?.roles ?? Role.options}
        busy={!options.data || attempt.isLoading}
        onEnter={(role, { path = requested, shop = tenant } = {}) =>
          void enterAs({ role, shop, path, tour: 'unless-skipped' })
        }
        liveTest={liveTest}
      />
    </>
  )
}
