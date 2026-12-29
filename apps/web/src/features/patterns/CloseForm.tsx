import { useState, type FormEvent } from 'react'
import { Icon } from '../../ui/Icon.tsx'
import styles from './Patterns.module.css'

type Props = {
  name: string
  /** A note to start from, when the playbook has one. */
  example?: string
  onClose: (note: string) => Promise<void>
}

/** Closes a whole group at once: the cause is fixed. The welds themselves still need their decisions. */
export function CloseForm({ name, example, onClose }: Props) {
  const [isOpen, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!isOpen) {
    return (
      <button
        type="button"
        className="button button-primary"
        data-tour="pattern-close"
        onClick={() => setOpen(true)}
      >
        <Icon name="accept" /> Cause fixed
      </button>
    )
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || note.trim() === '') return
    setBusy(true)
    setError(null)
    try {
      await onClose(note.trim())
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The group was not closed.')
      setBusy(false)
    }
  }

  return (
    <form className={styles.form} aria-label={`Close ${name}`} onSubmit={(event) => void submit(event)}>
      <label className="field">
        What was fixed?
        <textarea
          className="textarea"
          rows={3}
          maxLength={500}
          autoFocus
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </label>
      {note === '' && example && (
        <button type="button" className={styles.example} onClick={() => setNote(example)}>
          Use an example: “{example}”
        </button>
      )}
      <p className="muted small">
        The group leaves this list and its next welds are watched. Welds that are already flagged stay in the
        queue: a repair does not check them.
      </p>
      <div className={styles.actions}>
        <button type="submit" className="button button-primary" disabled={busy || note.trim() === ''}>
          {busy ? 'Closing…' : 'Close this group'}
        </button>
        <button type="button" className="button" disabled={busy} onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
      {error && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}
    </form>
  )
}
