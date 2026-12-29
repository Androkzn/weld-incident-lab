import type { EditPlaybook, PlaybookEntry } from '@weld/contracts'
import { useEffect, useRef, useState } from 'react'
import { formatDateTime } from '../../ui/format.ts'
import { useTimeZone } from '../../ui/time-zone.ts'
import { STATUS_LABEL } from '../../ui/vocabulary.ts'
import { EntryForm } from './EntryForm.tsx'
import { FINDING_LABEL, inGeneral, titleOf } from './words.ts'
import styles from './Playbook.module.css'

type Props = {
  entry: PlaybookEntry
  /** Left out for a role that only reads. */
  onSave?: (edit: EditPlaybook) => Promise<void>
}

function GeneralText({ entry: { dimension, look, steps, example } }: { entry: PlaybookEntry }) {
  return (
    <dl className={styles.text}>
      <dt>Where to look first</dt>
      <dd>{inGeneral(look ?? '', dimension)}</dd>
      <dt>What to do next</dt>
      <dd>
        <ol>
          {steps.map((step) => (
            <li key={step}>{inGeneral(step, dimension)}</li>
          ))}
        </ol>
      </dd>
      <dt>Example note when it is fixed</dt>
      <dd>“{inGeneral(example ?? '', dimension)}”</dd>
    </dl>
  )
}

function FindingText({ finding, entry }: { finding: string; entry: PlaybookEntry }) {
  return (
    <div className={styles.finding}>
      <h4>{finding}</h4>
      <div>
        {entry.steps.map((step) => (
          <p key={step}>{inGeneral(step, entry.dimension)}</p>
        ))}
      </div>
    </div>
  )
}

/** One text of the playbook, general or for a single finding, with where it comes from. */
export function Entry({ entry, onSave }: Props) {
  const timeZone = useTimeZone()
  const [isEditing, setEditing] = useState(false)
  const [isSaved, setSaved] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const wasEditing = useRef(false)
  const title = titleOf(entry, STATUS_LABEL[entry.status])

  // The form takes the focus with it when it closes. Back to where it was opened.
  useEffect(() => {
    if (wasEditing.current && !isEditing) button.current?.focus()
    wasEditing.current = isEditing
  }, [isEditing])

  if (isEditing && onSave) {
    return (
      <div className={styles.entry}>
        {entry.finding && <h4>{FINDING_LABEL[entry.finding]}</h4>}
        <EntryForm
          entry={entry}
          title={title}
          onSave={onSave}
          onDone={(outcome) => {
            setSaved(outcome === 'saved')
            setEditing(false)
          }}
        />
      </div>
    )
  }

  return (
    <div className={styles.entry}>
      {entry.finding ? (
        <FindingText finding={FINDING_LABEL[entry.finding]} entry={entry} />
      ) : (
        <GeneralText entry={entry} />
      )}
      <div className={styles.origin}>
        <p className="muted small">
          {entry.edited
            ? `Edited by ${entry.edited.by}, ${formatDateTime(entry.edited.at, timeZone).slice(0, 10)}`
            : 'Standard text'}
        </p>
        <span className="small" role="status">
          {isSaved && 'Saved.'}
        </span>
        {onSave && (
          <button
            ref={button}
            type="button"
            className={styles.edit}
            aria-label={`Edit: ${title}`}
            onClick={() => {
              setSaved(false)
              setEditing(true)
            }}
          >
            Edit
          </button>
        )}
      </div>
    </div>
  )
}
