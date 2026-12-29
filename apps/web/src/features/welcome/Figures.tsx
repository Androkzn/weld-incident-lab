import type { DemoDataset } from '@weld/contracts'
import type { ReactNode } from 'react'
import { formatLarge, formatPercent } from '../../ui/format.ts'
import styles from './Figures.module.css'

const LOADING = '…'

const ICON: Record<'samples' | 'welds' | 'flagged', ReactNode> = {
  samples: <path d="M2 12h3l2.5-7 4 14 3-10 2 3H22" />,
  welds: <path d="M5 3h14v18H5zM9 8h6M9 12h6M9 16h3" />,
  flagged: <path d="M5 21V4M5 4c5-3 8 3 14 0v9c-6 3-9-3-14 0" />,
}

type Figure = { icon: keyof typeof ICON; value: string; label: string }

function figuresOf(dataset: DemoDataset | undefined): Figure[] {
  const total = (read: 'welds' | 'flagged') =>
    dataset?.tenants.reduce((sum, tenant) => sum + tenant[read], 0) ?? 0
  const share = (100 * total('flagged')) / total('welds')
  // The no-break space keeps the sign with its number.
  const ofAll = Number.isFinite(share) ? `, ${formatPercent(share).replace(' ', '\u00a0')} of all` : ''
  const shown = (value: number) => (dataset ? formatLarge(value) : LOADING)
  return [
    { icon: 'samples', value: shown(dataset?.samples ?? 0), label: 'sensor samples read' },
    { icon: 'welds', value: shown(total('welds')), label: 'weld records checked' },
    { icon: 'flagged', value: shown(total('flagged')), label: `need a person${ofAll}` },
  ]
}

/** The scale of the data, narrowing down to what a person has to see. */
export function Figures({ dataset }: { dataset: DemoDataset | undefined }) {
  return (
    <div className={styles.figures}>
      <dl aria-label="The data in figures">
        {figuresOf(dataset).map(({ icon, value, label }) => (
          <div key={icon} data-figure={icon}>
            <dt>{label}</dt>
            <dd>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                {ICON[icon]}
              </svg>
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
