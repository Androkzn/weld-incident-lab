import type { ParameterCheck, WeldDetail } from '@weld/contracts'
import { useState } from 'react'
import { formatDateTime, formatDuration, formatPercent } from '../../ui/format.ts'
import { IconLabel } from '../../ui/Icon.tsx'
import { StatusBadge } from '../../ui/StatusBadge.tsx'
import { useTimeZone } from '../../ui/time-zone.ts'
import { PARAMETER_LABEL, REASON_LABEL, REASON_MEANING } from '../../ui/vocabulary.ts'
import styles from './CheckResults.module.css'

const COLUMNS = [
  'Status',
  'Reason',
  'Coverage',
  'Share outside',
  'Conflicts',
  'Longest gap',
  'Excursions',
  'Longest excursion',
  'Worst deviation',
] as const

const NONE = '—'

function cells(check: ParameterCheck) {
  const measured = check.status !== 'not_in_scope'
  const number = (value: string) => (measured ? value : NONE)
  return {
    Status: <StatusBadge status={check.status} />,
    Reason: check.reason ? (
      <span title={REASON_MEANING[check.reason]}>
        <IconLabel name={check.reason}>{REASON_LABEL[check.reason]}</IconLabel>
      </span>
    ) : (
      NONE
    ),
    Coverage: check.coveragePct === null ? NONE : formatPercent(check.coveragePct),
    'Share outside': check.outsidePct === null ? NONE : formatPercent(check.outsidePct),
    Conflicts: number(String(check.conflictCount)),
    'Longest gap': number(formatDuration(check.longestGapMs)),
    Excursions: number(String(check.excursionCount)),
    'Longest excursion': check.excursionCount > 0 ? formatDuration(check.longestExcursionMs) : NONE,
    'Worst deviation':
      check.worstDeviationPct === null ? NONE : `${formatPercent(check.worstDeviationPct)} of window width`,
  }
}

export function CheckResults({ detail }: { detail: WeldDetail }) {
  const timeZone = useTimeZone()
  const { ruleVersion, thresholds, evaluationNo, computedAt, samplesSha256 } = detail.evaluation
  return (
    <section
      className={`card card-body ${styles.results}`}
      aria-label="Check results"
      data-tour="check-results"
    >
      <h2>Check results</h2>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">Parameter</th>
            {COLUMNS.map((column) => (
              <th key={column} scope="col">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {detail.checks.map((check) => {
            const values = cells(check)
            return (
              <tr key={check.parameter}>
                <th scope="row">
                  <IconLabel name={check.parameter}>{PARAMETER_LABEL[check.parameter]}</IconLabel>
                </th>
                {COLUMNS.map((column) => (
                  <td key={column} data-label={column}>
                    {values[column]}
                  </td>
                ))}
              </tr>
            )
          })}
        </tbody>
      </table>
      <p className="muted small" data-tour="rule">
        Rule {ruleVersion}: excursions count from {formatDuration(thresholds.minExcursionMs)}; more than{' '}
        {formatPercent(thresholds.maxOutsidePct)} of samples outside also counts; coverage at least{' '}
        {formatPercent(thresholds.minCoveragePct)}; the first {formatDuration(thresholds.arcStartExcludeMs)}{' '}
        and last {formatDuration(thresholds.arcEndExcludeMs)} are not evaluated. Evaluation {evaluationNo},
        computed {formatDateTime(computedAt, timeZone)}.
      </p>
      <Digest key={samplesSha256} value={samplesSha256} />
    </section>
  )
}

/** Identifies the samples that were evaluated: shortened on screen, copied in full. */
function Digest({ value }: { value: string }) {
  const [outcome, setOutcome] = useState<'copied' | 'refused' | null>(null)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setOutcome('copied')
    } catch {
      // Without clipboard access the whole value is shown, to be selected by hand.
      setOutcome('refused')
    }
  }
  return (
    <p className={`small ${styles.digest}`}>
      <span className="muted">Digest of the evaluated samples</span>
      <code title={value}>{outcome === 'refused' ? value : `${value.slice(0, 12)}…`}</code>
      <button type="button" className="button" onClick={() => void copy()}>
        {outcome === 'copied' ? 'Copied' : 'Copy digest'}
      </button>
    </p>
  )
}
