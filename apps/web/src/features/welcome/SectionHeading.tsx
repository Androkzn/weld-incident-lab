import type { ReactNode } from 'react'
import styles from './SectionHeading.module.css'

type Props = { id: string; title: string; children: ReactNode }

/** The title of a section and its first sentence. The links in the header lead to the id. */
export function SectionHeading({ id, title, children }: Props) {
  return (
    <div className={styles.heading}>
      <h2 id={id}>{title}</h2>
      <p>{children}</p>
    </div>
  )
}
