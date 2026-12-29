import type { DemoDataset, Role } from '@weld/contracts'
import { formatLarge } from '../../ui/format.ts'
import { RoleAvatar } from '../../ui/RoleAvatar.tsx'
import { ROLE_LABEL } from '../../ui/vocabulary.ts'
import styles from './Approach.module.css'
import { SectionHeading } from './SectionHeading.tsx'

const LOADING = '…'

/** Short on purpose: how each step is built is told in "How it works". */
const STAGES = [
  { title: 'Record', text: 'The robot cell sends its readings.' },
  { title: 'Check', text: 'Rules compare them with the limits.' },
  { title: 'Find what is shared', text: 'Flags are compared by cell, procedure, software and wire batch.' },
  {
    title: 'Fix the cause',
    text: 'A person follows the shop’s own playbook. If the fault returns, it shows.',
  },
  { title: 'Keep the proof', text: 'The decision stays with its evidence.' },
]

const GAINS: { role: Role; title: string; text: string }[] = [
  {
    role: 'qa',
    title: 'A few causes first, then single welds',
    text: 'Each cause says where to look and what to do next. The welds behind it are sorted, most severe first.',
  },
  {
    role: 'manager',
    title: 'Sees trouble coming',
    text: 'A warning names a signal that moves towards its limit while its welds are still in window. For flagged welds: what they share, what to ask the team, and how many a week to expect if nothing changes.',
  },
  {
    role: 'auditor',
    title: 'One signed file answers “why?”',
    text: 'Who decided what, when, and on which evidence. A later change would show. Fixed causes stay on record too.',
  },
]

function Funnel({ dataset }: { dataset: DemoDataset | undefined }) {
  const total = (read: 'welds' | 'flagged') =>
    dataset ? formatLarge(dataset.tenants.reduce((sum, tenant) => sum + tenant[read], 0)) : LOADING
  return (
    <dl className={styles.funnel} aria-label="From welds to causes">
      <div>
        <dt>welds checked</dt>
        <dd>{total('welds')}</dd>
      </div>
      <div>
        <dt>flagged. Still too many to open one by one</dt>
        <dd>{total('flagged')}</dd>
      </div>
      <div>
        <dt>that many of them share, each with a next step</dt>
        <dd>A few causes</dd>
      </div>
    </dl>
  )
}

/** The idea behind the product in one screen (AC16.6): the way from single incidents to what causes them. */
export function Approach({ dataset }: { dataset: DemoDataset | undefined }) {
  return (
    <section className={styles.section} aria-labelledby="approach">
      <SectionHeading id="approach" title="From thousands of incidents to a few causes">
        One flagged weld is one problem. What the flagged welds have in common can stop the next ones.
      </SectionHeading>
      <Funnel dataset={dataset} />
      <ol className={styles.stages} aria-label="From an incident to a solution">
        {STAGES.map(({ title, text }) => (
          <li key={title}>
            <h3>{title}</h3>
            <p>{text}</p>
          </li>
        ))}
      </ol>
      <ul className={styles.gains} aria-label="What each role gains">
        {GAINS.map(({ role, title, text }) => (
          <li key={role}>
            <RoleAvatar role={role} size={44} />
            <p className={styles.role}>{ROLE_LABEL[role]}</p>
            <h3>{title}</h3>
            <p>{text}</p>
          </li>
        ))}
      </ul>
      <p className={styles.example}>
        <strong>Three examples you can open.</strong> Robots at two sites flag wire feed speed: they share
        software version 4.3.0. Cells at two sites flag current: they share wire batch WB-7741. In cell C-01
        the current sinks towards its limit, still in window. I planted all three in the generated data on
        purpose, to test the system. A pattern is a lead to check, not a proven cause. A warning is a trend,
        not a promise.
      </p>
    </section>
  )
}
