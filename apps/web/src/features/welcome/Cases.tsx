import type { DemoDataset } from '@weld/contracts'
import { Fragment } from 'react'
import { formatLarge } from '../../ui/format.ts'
import { StatusBadge } from '../../ui/StatusBadge.tsx'
import { CasePicture } from './CasePicture.tsx'
import { CASES, CASES_SHOP } from './cases.ts'
import type { WelcomeViewProps } from './contract.ts'
import { SectionHeading } from './SectionHeading.tsx'
import styles from './Cases.module.css'

type Props = Pick<WelcomeViewProps, 'dataset' | 'busy' | 'onEnter'>

const everything = (dataset: DemoDataset): number =>
  dataset.tenants.reduce((sum, tenant) => sum + tenant.welds, 0)

/** The prepared welds, each a situation the product must answer differently. */
export function Cases({ dataset, busy, onEnter }: Props) {
  return (
    <section className={styles.section} aria-labelledby="cases">
      <SectionHeading id="cases" title="One weld, seven situations">
        The same weld, recorded seven times with something different going on each time. A useful check has to
        tell these situations apart. Open any of them.
      </SectionHeading>
      <ul className={styles.cases}>
        {CASES.map(({ weldNo, picture, title, answer, statuses }) => (
          <li key={weldNo}>
            <CasePicture picture={picture} />
            <p className={styles.statuses}>
              {statuses.map((status, index) => (
                <Fragment key={status}>
                  {index > 0 && <span>then</span>}
                  <StatusBadge status={status} />
                </Fragment>
              ))}
            </p>
            <h3>{title}</h3>
            <p>{answer}</p>
            <button
              type="button"
              className={styles.open}
              disabled={busy}
              onClick={() => onEnter('qa', { path: `/find/${weldNo}`, shop: CASES_SHOP })}
            >
              Open {weldNo}
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M3 8h9M8.5 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="2" />
              </svg>
            </button>
          </li>
        ))}
        <li className={styles.rest}>
          <h3>{dataset ? `And ${formatLarge(everything(dataset))} more` : 'And all the others'}</h3>
          <p>
            Beside these seven, two shops have records of their own: many cells, many procedures, and faults
            nobody arranged one by one.
          </p>
          <button type="button" className="button" disabled={busy} onClick={() => onEnter('qa')}>
            Open the queue
          </button>
        </li>
      </ul>
    </section>
  )
}
