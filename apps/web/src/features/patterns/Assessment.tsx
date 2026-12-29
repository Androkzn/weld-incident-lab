import { SEVERITY_STEPS, typicalSeverity, type Pattern, type SeverityLevel } from '@weld/contracts'
import { Explain } from '../../ui/Explain.tsx'
import { formatCount } from '../../ui/format.ts'
import styles from './Patterns.module.css'

const LEVEL: Record<SeverityLevel, string> = { high: 'High', medium: 'Medium', low: 'Low' }
const seconds = (milliseconds: number): string => `${milliseconds / 1000} s`

/** The flagged welds there would be at the rate of all others. */
const ordinaryOf = ({ welds, otherFlagged, otherWelds }: Pattern): number =>
  otherWelds === 0 ? 0 : Math.round((welds * otherFlagged) / otherWelds)
const extraOf = (pattern: Pattern): number => Math.max(0, pattern.flagged - ordinaryOf(pattern))

function PriorityText({ pattern }: { pattern: Pattern }) {
  return (
    <>
      <strong>What to check first</strong>
      <span>1. Welds out of window come before missing data.</span>
      <span>2. Then the most welds above the usual rate.</span>
      <span>
        Here: {formatCount(pattern.flagged)} welds. At the rate of all others it would be about{' '}
        {formatCount(ordinaryOf(pattern))}, so {formatCount(extraOf(pattern))} more than usual.
      </span>
    </>
  )
}

function SeverityText({ pattern: { severity } }: { pattern: Pattern }) {
  if (!severity) {
    return (
      <>
        <strong>How far outside the limits</strong>
        <span>Readings are missing here, so nobody can say. The welds may be in window.</span>
      </>
    )
  }
  return (
    <>
      <strong>How far outside the limits</strong>
      <span>For each weld: how far a reading went past its limit, times how long it was outside.</span>
      <span>
        High from {seconds(SEVERITY_STEPS.high)} at a full window width, medium from{' '}
        {seconds(SEVERITY_STEPS.medium)}. The word is that of the weld in the middle.
      </span>
      <span>
        Here: {formatCount(severity.high)} high, {formatCount(severity.medium)} medium,{' '}
        {formatCount(severity.low)} low. It does not say how bad a weld is.
      </span>
    </>
  )
}

/** What to check first and how far the welds were outside (AC16.10), each with how it is counted. */
export function Assessment({ pattern, priority }: { pattern: Pattern; priority: number }) {
  const { severity } = pattern
  const typical = severity && typicalSeverity(severity)
  return (
    <dl className={styles.assessment} data-tour="pattern-priority">
      <div>
        <dt>
          Priority
          <Explain label="How priority is counted">
            <PriorityText pattern={pattern} />
          </Explain>
        </dt>
        <dd>
          <strong>
            {priority}
            {priority === 1 && <span className={styles.first}>Check first</span>}
          </strong>
          {severity ? `${formatCount(extraOf(pattern))} extra welds` : 'Missing data'}
        </dd>
      </div>
      <div>
        <dt>
          Severity
          <Explain label="How severity is counted">
            <SeverityText pattern={pattern} />
          </Explain>
        </dt>
        <dd>
          <strong className={typical === 'high' ? styles.outside : undefined}>
            {typical ? LEVEL[typical] : 'Unknown'}
          </strong>
          {severity
            ? `${formatCount(severity.high)} of ${formatCount(pattern.flagged)} high`
            : 'Not measured'}
        </dd>
      </div>
    </dl>
  )
}
