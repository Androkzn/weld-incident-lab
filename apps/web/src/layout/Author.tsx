import photo from '../assets/andrei-tekhtelev.webp'
import styles from './Author.module.css'

const PORTFOLIO = 'https://andreitekhtelev.dev/'

/** Who built this, on every page. Compact leaves only the photo when the header is short of room. */
export function Author({ compact }: { compact: boolean }) {
  return (
    <a
      className={compact ? `${styles.author} ${styles.compact}` : styles.author}
      href={PORTFOLIO}
      target="_blank"
      rel="noopener"
      aria-label="Andrei Tekhtelev, portfolio (opens in a new tab)"
    >
      <img className={styles.photo} src={photo} alt="" width={36} height={36} />
      <span className={styles.text}>
        <span className={styles.name}>Andrei Tekhtelev</span>
        <span className={styles.link}>
          Portfolio
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M2 8 8 2M3.5 2H8v4.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
          </svg>
        </span>
      </span>
    </a>
  )
}
