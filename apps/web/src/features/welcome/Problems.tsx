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

/** From too many welds, over what a single record hides, to keeping a fault fixed. */
const PROBLEMS: Problem[] = [
  {
    title: 'More welds than anyone can inspect',
    fact: {
      figure: '26 %',
      text: 'of 47 weld failures studied in Britain had too little inspection among their causes.',
      source: HSE,
    },
    answer:
      'What the flagged welds share comes first: one cause can explain many of them. Then single welds, most severe first.',
    icon: (
      <>
        <path d="M3.5 5.5h17M3.5 11h6M3.5 16.5h5" />
        <circle cx="15" cy="14.5" r="4.2" />
        <path d="m18.1 17.6 3 3" />
      </>
    ),
  },
  {
    title: 'Many flags, one cause',
    fact: {
      figure: 'None',
      text: 'of the robots stands out by itself, and still they share a cause. The generated data holds two such cases on purpose.',
    },
    answer:
      'Flags are compared by cell, procedure, software version and wire batch. What stands out is named, with where to look and what to do.',
    icon: (
      <>
        <circle cx="5" cy="5.5" r="2" />
        <circle cx="5" cy="12" r="2" />
        <circle cx="5" cy="18.5" r="2" />
        <circle cx="18" cy="12" r="3.2" />
        <path d="M7 6.3 15.2 10.6M7 12h7.8M7 17.7l8.2-4.3" />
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
      'Readings are compared with their limits, and one click jumps to the moment. A slow move towards a limit gives a warning before it is crossed.',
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
    title: 'A fixed fault comes back',
    fact: {
      figure: '10.2',
      text: 'is the clause of ISO 9001 about corrective action: remove the cause of a fault, then check that it worked.',
      source: {
        name: 'Advisera',
        href: 'https://advisera.com/articles/iso-9001-2015-vs-9001-2026-main-differences/',
      },
    },
    answer:
      'A person closes the whole group with a note. Its next welds are watched, and if the fault returns, the group is back.',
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
        All six come from the shop floor. Each public figure links to its source.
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
