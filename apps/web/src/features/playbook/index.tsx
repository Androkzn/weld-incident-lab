import { Finding, FlaggedStatus, PlaybookEntry, type EditPlaybook, type Playbook } from '@weld/contracts'
import { useId } from 'react'
import { StatusBadge } from '../../ui/StatusBadge.tsx'
import { Entry } from './Entry.tsx'
import { DIMENSION_LABEL, type Dimension } from './words.ts'
import styles from './Playbook.module.css'

export type PlaybookViewProps = {
  /** Undefined while loading, and when it could not be loaded. */
  playbook: Playbook | undefined
  errorMessage?: string
  onRetry: () => void
  /** The name of the shop. */
  shop: string
  /** Saves an edit and rejects with the reason. Left out for a role that only reads. */
  onSave?: (edit: EditPlaybook) => Promise<void>
}

const DIMENSIONS: readonly Dimension[] = PlaybookEntry.shape.dimension.options

const keyOf = ({ dimension, status, finding }: PlaybookEntry): string => `${dimension} ${status} ${finding}`

/** The general entry first, then the findings in the order used everywhere. */
const rankOf = ({ finding }: PlaybookEntry): number => (finding ? Finding.options.indexOf(finding) : -1)

function Kind({
  entries,
  status,
  onSave,
}: Pick<PlaybookViewProps, 'onSave'> & { entries: PlaybookEntry[]; status: FlaggedStatus }) {
  const [first, ...others] = [...entries].sort((a, b) => rankOf(a) - rankOf(b))
  if (!first) return null
  return (
    <article className={styles.kind}>
      <h3>
        <StatusBadge status={status} />
      </h3>
      <Entry entry={first} onSave={onSave} />
      {others.length > 0 && (
        <div className={styles.findings}>
          <p className="muted small">When this was found, these steps come first:</p>
          {others.map((entry) => (
            <Entry key={keyOf(entry)} entry={entry} onSave={onSave} />
          ))}
        </div>
      )}
    </article>
  )
}

function Group({
  dimension,
  entries,
  onSave,
}: Pick<PlaybookViewProps, 'onSave'> & { dimension: Dimension; entries: PlaybookEntry[] }) {
  const titleId = useId()
  if (entries.length === 0) return null
  return (
    <section className={styles.group} aria-labelledby={titleId}>
      <h2 id={titleId}>{DIMENSION_LABEL[dimension]}</h2>
      <div className={styles.kinds}>
        {FlaggedStatus.options.map((status) => (
          <Kind
            key={status}
            status={status}
            entries={entries.filter((entry) => entry.status === status)}
            onSave={onSave}
          />
        ))}
      </div>
    </section>
  )
}

/** What a shop does about each kind of trouble, to read and, for the quality engineer, to edit (R19). */
export function PlaybookView({ playbook, errorMessage, onRetry, shop, onSave }: PlaybookViewProps) {
  return (
    <div className={styles.playbook}>
      <header className={styles.header}>
        <h1>Playbook</h1>
        <p>
          What {shop} does about each kind of trouble. The cards and early warnings take their text from here,
          and every shop has its own.
        </p>
        <p className="muted small">
          {onSave
            ? 'You can edit every text. On this public site only you see your edits, and they are removed overnight.'
            : 'Only the quality engineer can edit these texts.'}
        </p>
      </header>
      {errorMessage && (
        <div className="notice notice-error" role="alert">
          <p>{errorMessage}</p>
          <button type="button" className="button" onClick={onRetry}>
            Try again
          </button>
        </div>
      )}
      {!playbook && !errorMessage && <p role="status">Loading the playbook…</p>}
      {playbook &&
        DIMENSIONS.map((dimension) => (
          <Group
            key={dimension}
            dimension={dimension}
            entries={playbook.entries.filter((entry) => entry.dimension === dimension)}
            onSave={onSave}
          />
        ))}
    </div>
  )
}
