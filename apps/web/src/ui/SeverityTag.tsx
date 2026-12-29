import type { SeverityLevel } from '@weld/contracts'
import styles from './SeverityTag.module.css'

const LEVELS: Record<SeverityLevel, { label: string; bars: number }> = {
  high: { label: 'High severity', bars: 3 },
  medium: { label: 'Medium severity', bars: 2 },
  low: { label: 'Low severity', bars: 1 },
}
const MEANING =
  'How far and for how long the readings were past the limit. It does not say how bad the weld is.'

/** How far a weld left its limits (D8b), in words and bars, so it reads without colour (AC1.4). */
export function SeverityTag({ level }: { level: SeverityLevel }) {
  const { label, bars } = LEVELS[level]
  return (
    <span className={styles.tag} title={MEANING}>
      <span className={styles.bars} aria-hidden="true">
        {[1, 2, 3].map((bar) => (
          <span key={bar} className={bar <= bars ? styles.on : undefined} />
        ))}
      </span>
      {label}
    </span>
  )
}
