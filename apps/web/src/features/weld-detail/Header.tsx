import type { WeldDetail } from '@weld/contracts'
import { formatDateTime, formatDuration } from '../../ui/format.ts'
import { Icon, type IconName } from '../../ui/Icon.tsx'
import { SeverityTag } from '../../ui/SeverityTag.tsx'
import { StatusBadge } from '../../ui/StatusBadge.tsx'
import { useTimeZone } from '../../ui/time-zone.ts'
import { SCOPE_LABEL, SOURCE_CLASS_LABEL } from '../../ui/vocabulary.ts'
import styles from './Header.module.css'
import { summarySentences } from './summary.ts'

export function Header({ detail }: { detail: WeldDetail }) {
  const timeZone = useTimeZone()
  const { procedure, cell } = detail
  const facts: [string, string, IconName?][] = [
    ['Job', detail.job],
    ['Part', detail.part],
    ['Joint', detail.joint],
    ['Pass', String(detail.pass)],
    ['Cell', `${cell.name}, ${cell.site} (${SOURCE_CLASS_LABEL[cell.sourceClass]})`, cell.sourceClass],
    [
      'Procedure',
      procedure ? `${procedure.code} revision ${procedure.revision}` : 'Not recorded',
      'procedure',
    ],
    ['Start', formatDateTime(detail.startedAt, timeZone)],
    ['Duration', formatDuration(detail.durationMs)],
    ['Software version', detail.softwareVersion],
    ['Wire batch', detail.wireBatch ?? 'Not recorded'],
    ['Operator', detail.operator ?? 'Not recorded', 'operator'],
  ]
  return (
    <header className={`card card-body ${styles.header}`}>
      <div className={styles.title}>
        <h1>Weld {detail.weldNo}</h1>
        <StatusBadge status={detail.status} />
        {detail.severity && <SeverityTag level={detail.severity} />}
        {detail.scope === 'partial' && <span className="tag">{SCOPE_LABEL.partial}</span>}
      </div>
      <div className={styles.summary} data-tour="weld-summary">
        {summarySentences(detail).map((sentence) => (
          <p key={sentence}>{sentence}</p>
        ))}
      </div>
      <dl className={styles.facts} data-tour="weld-facts">
        {facts.map(([label, value, icon]) => (
          <div key={label}>
            <dt className="eyebrow">{label}</dt>
            <dd>
              {icon && <Icon name={icon} size={15} />} {value}
            </dd>
          </div>
        ))}
      </dl>
      {detail.evaluationHistory.length > 1 && <Revisions detail={detail} />}
    </header>
  )
}

/** AC3.6: a revised result shows what it replaced. */
function Revisions({ detail }: { detail: WeldDetail }) {
  const timeZone = useTimeZone()
  return (
    <section className="notice" aria-label="Evaluations">
      <p>The result was revised. Every evaluation of this record:</p>
      <ol className={styles.evaluations}>
        {detail.evaluationHistory.map((evaluation) => (
          <li key={evaluation.evaluationNo}>
            <span>
              Evaluation {evaluation.evaluationNo}, rule {evaluation.ruleVersion}
            </span>
            <StatusBadge status={evaluation.status} />
            <span className="muted">{formatDateTime(evaluation.computedAt, timeZone)}</span>
            {evaluation.evaluationNo === detail.evaluation.evaluationNo && (
              <span className="tag">Current</span>
            )}
          </li>
        ))}
      </ol>
    </section>
  )
}
