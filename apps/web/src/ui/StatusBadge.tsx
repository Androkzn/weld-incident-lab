import type { ParameterStatus } from '@weld/contracts'
import { Icon } from './Icon.tsx'
import styles from './StatusBadge.module.css'
import { STATUS_LABEL, STATUS_MEANING } from './vocabulary.ts'

const TONE: Record<ParameterStatus, string | undefined> = {
  out_of_window: styles.out,
  not_verifiable: styles.unverified,
  in_window: styles.inWindow,
  not_in_scope: styles.notMeasured,
}

/**
 * The one way a weld or parameter status is shown anywhere in the product. Each status has its own shape
 * as well as its own colour, so it reads without colour (AC1.4).
 */
export function StatusBadge({ status }: { status: ParameterStatus }) {
  return (
    <span className={[styles.badge, TONE[status]].filter(Boolean).join(' ')} title={STATUS_MEANING[status]}>
      <Icon name={status} size={14} />
      {STATUS_LABEL[status]}
    </span>
  )
}
