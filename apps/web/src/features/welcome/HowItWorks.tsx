import type { ReactNode } from 'react'
import { SectionHeading } from './SectionHeading.tsx'
import styles from './HowItWorks.module.css'

type Step = { title: string; text: string; built: string; icon: ReactNode }

const STEPS: Step[] = [
  {
    title: 'A robot cell records',
    text: 'Current, voltage, wire feed, travel speed and, where there is a camera, a clip of the weld pool.',
    built: 'Simulated in TypeScript, network faults included',
    icon: (
      <>
        <path d="M2.5 20.5h8M6.5 20.5v-4M7.7 12.8l3.9-5.6M14.8 5.8l4.7 2.4v4.3" />
        <circle cx="6.5" cy="14.5" r="2" />
        <circle cx="12.9" cy="5.3" r="2" />
        <path d="M19.5 15.5v.01M14.5 20.5h7.5M16.6 17.3l-1-1M22.4 16.3l-1 1" />
      </>
    ),
  },
  {
    title: 'The API takes it in',
    text: 'Parts may come late, twice or out of order. The finished record is the same.',
    built: 'Node.js and Fastify on AWS Lambda, checked by a shared zod contract',
    icon: (
      <>
        <path d="M12 3.5v10.2M7.8 9.7l4.2 4.2 4.2-4.2" />
        <path d="M3.8 14.5v4.2c0 1 .8 1.8 1.8 1.8h12.8c1 0 1.8-.8 1.8-1.8v-4.2" />
      </>
    ),
  },
  {
    title: 'Rules check it',
    text: 'Readings are compared with the limits that apply at that moment of the weld.',
    built: 'Versioned rules in plain TypeScript, tested on their own',
    icon: (
      <>
        <path d="M3.5 17.5a8.5 8.5 0 0 1 17 0M12 17.5l3.7-5.3M12 17.5v.01" />
        <path d="M12 9V6.8M6 11.5 4.4 9.9M18 11.5l1.6-1.6M3.5 20.8h17" />
      </>
    ),
  },
  {
    title: 'The queue sorts it',
    text: 'What flagged welds have in common comes first, then single welds, most severe first.',
    built: 'PostgreSQL 17 with row-level security, React and RTK Query',
    icon: (
      <>
        <circle cx="5" cy="6" r="1.7" />
        <path d="M10 6h11M10 12h8M10 18h5M5 12v.01M5 18v.01" />
      </>
    ),
  },
  {
    title: 'A person decides',
    text: 'Inspect the weld, accept the record or ask for the missing data.',
    built: 'Evidence file signed with ES256',
    icon: (
      <>
        <circle cx="9.5" cy="7.7" r="3.7" />
        <path d="M2.8 20.5c0-3.9 3-6.2 6.7-6.2 1.6 0 3 .4 4.1 1.2M14.8 18.4l2.3 2.3 4.4-4.8" />
      </>
    ),
  },
]

/** The path of one record through the system, with what does the work at each step. */
export function HowItWorks() {
  return (
    <section className={styles.section} aria-labelledby="how-it-works">
      <SectionHeading id="how-it-works" title="From the arc to a decision">
        The path of one weld record, and what does the work at each step.
      </SectionHeading>
      <ol className={styles.steps}>
        {STEPS.map((step) => (
          <li key={step.title}>
            <span className={styles.icon}>
              <svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true">
                {step.icon}
              </svg>
            </span>
            <h3>{step.title}</h3>
            <p>{step.text}</p>
            <p className={styles.built}>{step.built}</p>
          </li>
        ))}
      </ol>
    </section>
  )
}
