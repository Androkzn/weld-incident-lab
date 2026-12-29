import { ReviewDecision, type Review } from '@weld/contracts'
import { useState, type FormEvent } from 'react'
import { formatDateTime } from '../../ui/format.ts'
import { Icon } from '../../ui/Icon.tsx'
import { useTimeZone } from '../../ui/time-zone.ts'
import { DECISION_LABEL, DECISION_MEANING } from '../../ui/vocabulary.ts'
import type { WeldDetailViewProps } from './contract.ts'
import styles from './DecisionPanel.module.css'

const NOTE_LIMIT = 500

type Props = Pick<
  WeldDetailViewProps,
  'canReview' | 'canExport' | 'onSubmitReview' | 'reviewPending' | 'onExport'
> & { reviews: Review[]; evaluationNo: number }

export function DecisionPanel(props: Props) {
  const { reviews, evaluationNo, canReview, canExport, onSubmitReview, reviewPending, onExport } = props
  return (
    <section className={`card card-body ${styles.panel}`} aria-label="Decision" data-tour="decision">
      <h2>Decision</h2>
      <History reviews={reviews} />
      <Outdated reviews={reviews} evaluationNo={evaluationNo} />
      {canReview ? (
        <DecisionForm onSubmitReview={onSubmitReview} reviewPending={reviewPending} />
      ) : (
        <p className="notice">Your role can read decisions but not record them.</p>
      )}
      {canExport && (
        <div className={styles.export}>
          <button type="button" className="button" onClick={onExport} data-tour="export">
            <Icon name="export" />
            Export evidence package
          </button>
          <p className="muted small">
            The package is supporting process evidence, not a code-compliant weld record.
          </p>
        </div>
      )}
    </section>
  )
}

/** AC4.5: a decision covers only the evaluation its reviewer saw. */
function Outdated({ reviews, evaluationNo }: Pick<Props, 'reviews' | 'evaluationNo'>) {
  const latest = [...reviews].sort((a, b) => b.revision - a.revision)[0]
  if (!latest || latest.evaluationNo >= evaluationNo) return null
  return (
    <p className="notice notice-warning">
      The record was evaluated again after the latest decision (made on evaluation {latest.evaluationNo}, now
      evaluation {evaluationNo}). It needs a new decision.
    </p>
  )
}

/** AC4.2: every revision stays visible, newest first. */
function History({ reviews }: { reviews: Review[] }) {
  const timeZone = useTimeZone()
  if (reviews.length === 0) return <p className="muted">No decision recorded yet.</p>
  const newestFirst = [...reviews].sort((a, b) => b.revision - a.revision)
  return (
    <ol className={styles.history} aria-label="Decision history" data-tour="history">
      {newestFirst.map((review) => (
        <li key={review.revision}>
          <strong>
            <Icon name={review.decision} /> {DECISION_LABEL[review.decision]}
          </strong>
          <span className="muted small">
            Revision {review.revision} on evaluation {review.evaluationNo} · {review.reviewer} ·{' '}
            {formatDateTime(review.createdAt, timeZone)}
          </span>
          {review.note && <p className="small">{review.note}</p>}
        </li>
      ))}
    </ol>
  )
}

function DecisionForm({ onSubmitReview, reviewPending }: Pick<Props, 'onSubmitReview' | 'reviewPending'>) {
  const [decision, setDecision] = useState<ReviewDecision | null>(null)
  const [note, setNote] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [outcome, setOutcome] = useState<{ error: string } | 'recorded' | null>(null)
  const busy = reviewPending || submitting

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!decision || busy) return
    setSubmitting(true)
    setOutcome(null)
    try {
      await onSubmitReview({ decision, note })
      setDecision(null)
      setNote('')
      setOutcome('recorded')
    } catch (error) {
      // The note and choice are kept so the reviewer can try again.
      setOutcome({ error: error instanceof Error ? error.message : 'The decision was not recorded.' })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form className={styles.form} onSubmit={(event) => void submit(event)}>
      <fieldset className={styles.choices}>
        <legend>Record a decision</legend>
        {ReviewDecision.options.map((option) => (
          <div key={option} className={styles.choice}>
            <input
              type="radio"
              id={`decision-${option}`}
              name="decision"
              checked={decision === option}
              aria-describedby={`decision-${option}-meaning`}
              onChange={() => setDecision(option)}
            />
            <label htmlFor={`decision-${option}`} data-tour={`decide-${option}`}>
              <Icon name={option} /> {DECISION_LABEL[option]}
            </label>
            <span id={`decision-${option}-meaning`} className="muted small">
              {DECISION_MEANING[option]}
            </span>
          </div>
        ))}
      </fieldset>
      <label className="field">
        Note
        <textarea
          className="textarea"
          rows={2}
          maxLength={NOTE_LIMIT}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </label>
      <span className="muted small num">
        {note.length} / {NOTE_LIMIT}
      </span>
      <button
        type="submit"
        className="button button-primary"
        disabled={!decision || busy}
        data-tour="record-decision"
      >
        {busy ? 'Recording…' : 'Record decision'}
      </button>
      {outcome === 'recorded' && (
        <p className="notice" role="status">
          Decision recorded.
        </p>
      )}
      {outcome !== null && outcome !== 'recorded' && (
        <p className="notice notice-error" role="alert">
          {outcome.error}
        </p>
      )}
    </form>
  )
}
