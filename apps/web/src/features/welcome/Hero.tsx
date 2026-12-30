import type { DemoDataset } from '@weld/contracts'
import { EXAMPLE } from './example.ts'
import { ExampleWeld } from './ExampleWeld.tsx'
import { Figures } from './Figures.tsx'
import type { WelcomeViewProps } from './contract.ts'
import styles from './Hero.module.css'

type Props = Pick<WelcomeViewProps, 'busy' | 'onEnter'> & { dataset: DemoDataset | undefined }

export function Hero({ dataset, busy, onEnter }: Props) {
  return (
    <section className={styles.hero}>
      <div className={styles.inner}>
        <div className={styles.pitch}>
          <p className={styles.eyebrow}>Quality review for robotic welding</p>
          <h1>Which robot welds need a person?</h1>
          <p className={styles.lead}>
            Robot cells record thousands of welds a week, and nobody can inspect them all. Weld Review checks
            every record against its welding procedure, says which ones a person should look at and why, and
            finds what they have in common.
          </p>
          <button type="button" className={styles.primary} disabled={busy} onClick={() => onEnter('qa')}>
            Review the flagged welds
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M3 8h9M8.5 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="2" />
            </svg>
          </button>
        </div>
        <ExampleWeld disabled={busy} onOpen={() => onEnter('qa', { path: `/find/${EXAMPLE.weldNo}` })} />
      </div>
      <Figures dataset={dataset} />
    </section>
  )
}
