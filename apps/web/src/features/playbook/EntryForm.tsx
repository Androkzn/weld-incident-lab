import type { EditPlaybook, PlaybookEntry } from '@weld/contracts'
import { useId, useState, type FormEvent } from 'react'
import { asSample, draftOf, editOf, LIMITS, problemOf, SAMPLE_NAME } from './words.ts'
import styles from './Playbook.module.css'

type Props = {
  entry: PlaybookEntry
  title: string
  /** Rejects with the reason. */
  onSave: (edit: EditPlaybook) => Promise<void>
  onDone: (outcome: 'saved' | 'cancelled') => void
}

/** Edits one entry in its place. What was written stays when saving fails. */
export function EntryForm({ entry, title, onSave, onDone }: Props) {
  const [draft, setDraft] = useState(() => draftOf(entry))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const helpId = useId()
  const problemId = useId()

  const edit = editOf(entry, draft)
  const problem = problemOf(edit)
  const isChanged = JSON.stringify(edit) !== JSON.stringify(editOf(entry, draftOf(entry)))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || problem || !isChanged) return
    setBusy(true)
    setError(null)
    try {
      await onSave(edit)
      onDone('saved')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The text was not saved.')
      setBusy(false)
    }
  }

  return (
    <form className={styles.form} aria-label={`Edit: ${title}`} onSubmit={(event) => void submit(event)}>
      {draft.look !== null && (
        <label className="field">
          Where to look first
          <textarea
            className="textarea"
            rows={2}
            maxLength={LIMITS.look}
            autoFocus
            value={draft.look}
            onChange={(event) => setDraft({ ...draft, look: event.target.value })}
          />
        </label>
      )}
      <label className="field">
        Steps, one per line
        <textarea
          className="textarea"
          rows={draft.look === null ? 2 : 5}
          autoFocus={draft.look === null}
          aria-describedby={`${helpId} ${problemId}`}
          value={draft.steps}
          onChange={(event) => setDraft({ ...draft, steps: event.target.value })}
        />
      </label>
      <p className="muted small" id={helpId}>
        Up to {LIMITS.steps} steps of {LIMITS.step} characters. <code>{'{name}'}</code> becomes the name, such
        as {SAMPLE_NAME[entry.dimension]}. <code>{'{signals}'}</code> becomes the signals that were found.
      </p>
      {draft.example !== null && (
        <label className="field">
          Example note when it is fixed
          <textarea
            className="textarea"
            rows={2}
            maxLength={LIMITS.example}
            value={draft.example}
            onChange={(event) => setDraft({ ...draft, example: event.target.value })}
          />
        </label>
      )}
      <div className={styles.preview} role="group" aria-label="Preview">
        <p className="eyebrow">Preview with {SAMPLE_NAME[entry.dimension]}</p>
        {edit.look && <p>{asSample(edit.look, entry)}</p>}
        <ol>
          {edit.steps.map((step, index) => (
            <li key={index}>{asSample(step, entry)}</li>
          ))}
        </ol>
        {edit.example && <p className="muted">“{asSample(edit.example, entry)}”</p>}
      </div>
      <div className={styles.actions}>
        <button
          type="submit"
          className="button button-primary"
          disabled={busy || problem !== null || !isChanged}
        >
          {busy ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className="button" disabled={busy} onClick={() => onDone('cancelled')}>
          Cancel
        </button>
        <p className={styles.problem} id={problemId} role="status">
          {problem}
        </p>
      </div>
      {error && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}
    </form>
  )
}
