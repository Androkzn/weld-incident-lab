import type { EvidenceEntry } from '@weld/contracts'
import { Icon } from '../../ui/Icon.tsx'
import { EVIDENCE_LABEL, EVIDENCE_STATE_LABEL } from '../../ui/vocabulary.ts'
import styles from './Evidence.module.css'

/** AC3.4: what the record holds and what it does not, each with its reason. */
export function Evidence({ entries }: { entries: EvidenceEntry[] }) {
  // What the record cannot show comes first: it is what bears on the decision.
  const missingFirst = [...entries].sort(
    (a, b) => Number(a.state === 'present') - Number(b.state === 'present'),
  )
  return (
    <section
      className={`card card-body ${styles.evidence}`}
      aria-label="Evidence checklist"
      data-tour="evidence"
    >
      <h2>What the record can prove</h2>
      <ul className={styles.list}>
        {missingFirst.map((entry) => (
          <li key={entry.item}>
            <Icon name={entry.item} size={18} />
            <div>
              <div className={styles.row}>
                <strong>{EVIDENCE_LABEL[entry.item]}</strong>
                <span className={styles.state}>
                  <Icon name={entry.state} size={14} />
                  {EVIDENCE_STATE_LABEL[entry.state]}
                </span>
              </div>
              <p className={`muted ${styles.detail}`}>{entry.detail}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
