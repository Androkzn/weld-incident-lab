import type { DemoDataset, DemoOptions, Role } from '@weld/contracts'
import type { LiveTestReport, Load } from '../../live-test/report.ts'

/** What the first page needs. It does not fetch: the page passes the data and the actions in. */
export type WelcomeViewProps = {
  /** Undefined while loading and when it could not be read: the page works without its figures. */
  dataset: DemoDataset | undefined
  tenants: DemoOptions['tenants']
  tenant: string
  onTenantChange: (slug: string) => void
  roles: Role[]
  /** True until a role can be chosen, and while signing in. */
  busy: boolean
  /** Signs in and opens `path`, or the role's own start page. `shop` overrides the chosen tenant. */
  onEnter: (role: Role, target?: { path?: string; shop?: string }) => void
  /** The test that a visitor runs against the system (R14). */
  liveTest: {
    report: LiveTestReport
    /** What answers the requests: the system on AWS, or the one on the computer of a developer. */
    system: string
    /** Starts the test, with so many queue requests at once. Harmless while one is running. */
    onRun: (concurrency?: Load) => void
  }
}
