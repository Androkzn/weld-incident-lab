import type { WelcomeViewProps } from './contract.ts'
import { Approach } from './Approach.tsx'
import { Architecture } from './Architecture.tsx'
import { Cases } from './Cases.tsx'
import { Hero } from './Hero.tsx'
import { HowItWorks } from './HowItWorks.tsx'
import { LiveTest } from './LiveTest.tsx'
import { Problems } from './Problems.tsx'
import { Roles } from './Roles.tsx'
import { Shops } from './Shops.tsx'
import { Technology } from './Technology.tsx'
import styles from './WelcomeView.module.css'

export type { WelcomeViewProps } from './contract.ts'

/**
 * The first page (R13). What a visitor can open comes first, then why it exists, then how it is made:
 * whoever leaves after half a minute has seen what matters most.
 */
export function WelcomeView({ dataset, liveTest, ...entry }: WelcomeViewProps) {
  return (
    <div className={styles.welcome}>
      <Hero dataset={dataset} busy={entry.busy} onEnter={entry.onEnter} />
      <Roles {...entry} />
      <div className={`page ${styles.body}`}>
        <Approach dataset={dataset} />
        <Cases dataset={dataset} busy={entry.busy} onEnter={entry.onEnter} />
        <Problems />
        <HowItWorks />
      </div>
      <LiveTest {...liveTest} />
      <div className={`page ${styles.body}`}>
        <Architecture />
      </div>
      <Technology />
      <div className={`page ${styles.body}`}>
        <Shops tenants={entry.tenants} dataset={dataset} busy={entry.busy} onEnter={entry.onEnter} />
      </div>
    </div>
  )
}
