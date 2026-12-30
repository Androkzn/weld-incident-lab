import styles from './SectionLinks.module.css'

/** The headings of the first page, by id. */
const SECTIONS = [
  { id: 'approach', label: 'Approach' },
  { id: 'cases', label: 'Seven cases' },
  { id: 'problems', label: 'Problems' },
  { id: 'how-it-works', label: 'How it works' },
  { id: 'live-test', label: 'Live test' },
  { id: 'architecture', label: 'Architecture' },
  { id: 'shops', label: 'Two shops' },
]

/** What the first page holds below the fold, for a visitor who has not picked a role yet. */
export function SectionLinks() {
  return (
    <nav className={styles.sections} aria-label="On this page">
      {SECTIONS.map(({ id, label }) => (
        <a key={id} href={`#${id}`}>
          {label}
        </a>
      ))}
    </nav>
  )
}
