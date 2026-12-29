import type { ReactNode } from 'react'
import { SectionHeading } from './SectionHeading.tsx'
import styles from './Problems.module.css'

type Source = { name: string; href: string }

type Problem = {
  title: string
  /** What makes it a real problem: a figure to stop at, what it means, and where it is from. */
  fact: { figure: string; text: string; source?: Source }
  answer: string
  icon: ReactNode
}

/** 47 failures; the shares are on page 6 of the report. One failure can have several causes. */
const HSE: Source = { name: 'HSE, 2024', href: 'https://www.hse.gov.uk/Research/assets/docs/rr1215.pdf' }

/** The heaviest first: what makes welds break, what a certificate requires, what software gets wrong. */
const PROBLEMS: Problem[] = [
  {
    title: 'More welds than anyone can inspect',
    fact: {
      figure: '26 %',
      text: 'of 47 weld failures studied in Britain had too little inspection among their causes.',
      source: HSE,
    },
    answer: 'The most serious records come first, and each says why it is on the list.',
    icon: (
      <>
        <path d="M3.5 5.5h17M3.5 11h6M3.5 16.5h5" />
        <circle cx="15" cy="14.5" r="4.2" />
        <path d="m18.1 17.6 3 3" />
      </>
    ),
  },
  {
    title: 'A two-second fault is easy to miss',
    fact: {
      figure: '21 %',
      text: 'of the same failures had welding parameters that were applied wrongly or not known.',
      source: HSE,
    },
    answer:
      'Readings are compared with the limits of the welding procedure. One click jumps to the moment a value left them.',
    icon: (
      <>
        <path d="M2.5 5h19M2.5 14h19" strokeDasharray="1 3" />
        <path d="M2.5 9.5h4.8l2 10h5.4l2-10h4.8" />
      </>
    ),
  },
  {
    title: 'Months later, someone asks why',
    fact: {
      figure: '5 years',
      text: 'is the shortest time a shop certified by the Canadian Welding Bureau may keep its quality records.',
      source: { name: 'CWB', href: 'https://www.cwbgroup.org/document/1380' },
    },
    answer:
      'Every decision keeps the check results, limits and rule version it was made on. The whole record exports as one signed file.',
    icon: (
      <>
        <path d="M4.2 13.2a8 8 0 1 0 1.9-6.5L3.8 9" />
        <path d="M3.8 4.6V9h4.4M12 8.2V13l3.2 1.9" />
      </>
    ),
  },
  {
    title: 'Missing data looks like no problem',
    fact: {
      figure: '0 or more',
      text: 'times is how often a message arrives in the simplest mode of MQTT, a protocol many devices use.',
      source: { name: 'AWS IoT', href: 'https://docs.aws.amazon.com/iot/latest/developerguide/mqtt.html' },
    },
    answer:
      'If readings were lost or contradict each other, the weld is listed as “Not verifiable”, and the gap is drawn on the signal.',
    icon: (
      <>
        <path d="M2 12.5h4.3M17.7 12.5H22" />
        <path d="M9.2 9.3a2.9 2.9 0 1 1 4.3 2.5c-1 .6-1.5 1.3-1.5 2.4M12 17.6v.01" />
      </>
    ),
  },
  {
    title: 'One system, many customers',
    fact: {
      figure: 'No. 1',
      text: 'on the list of security risks for APIs: opening the record of someone else by its ID.',
      source: {
        name: 'OWASP',
        href: 'https://api-security.owasp.org/editions/2023/en/0xa1-broken-object-level-authorization',
      },
    },
    answer:
      'The database itself keeps their records apart. The weld of another customer is “not found”, even by its exact ID.',
    icon: (
      <>
        <ellipse cx="12" cy="5.8" rx="7.5" ry="2.8" />
        <path d="M4.5 5.8v12.4c0 1.6 3.4 2.8 7.5 2.8s7.5-1.2 7.5-2.8V5.8M12 8.6V21" />
      </>
    ),
  },
  {
    title: 'Faults are hard to reproduce',
    fact: {
      figure: 'Once',
      text: 'is how often each weld is made. The second in which the network dropped does not come back.',
    },
    answer:
      'A simulator replays shop-floor faults on demand, from a dropped network to a drifting clock, and checks each outcome.',
    icon: (
      <>
        <path d="M4.5 10A7.8 7.8 0 0 1 18.8 8M19.5 14A7.8 7.8 0 0 1 5.2 16" />
        <path d="M19.2 3.8V8H15M4.8 20.2V16H9M12.8 8.4l-2.3 3.8h3l-2.3 3.8" />
      </>
    ),
  },
]

/** Why the product exists: each problem, why it is real, and what is done about it. */
export function Problems() {
  return (
    <section className={styles.section} aria-labelledby="problems">
      <SectionHeading id="problems" title="Six real problems it solves">
        Four come from the shop floor, two from building software for it. Each figure links to its source.
      </SectionHeading>
      <ul className={styles.problems}>
        {PROBLEMS.map((problem) => (
          <li key={problem.title}>
            <span className={styles.icon}>
              <svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true">
                {problem.icon}
              </svg>
            </span>
            <h3>{problem.title}</h3>
            <p className={styles.fact}>
              <strong>{problem.fact.figure}</strong> {problem.fact.text}{' '}
              {problem.fact.source && (
                <a href={problem.fact.source.href} target="_blank" rel="noreferrer">
                  {problem.fact.source.name}
                </a>
              )}
            </p>
            <p className={styles.answer}>{problem.answer}</p>
          </li>
        ))}
      </ul>
    </section>
  )
}
