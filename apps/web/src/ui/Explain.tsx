import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import styles from './Explain.module.css'
import { Icon } from './Icon.tsx'

/**
 * A small "i" that says how a figure is counted. Opened by a press, so that it works on a phone and with the
 * keyboard. The text spans the nearest positioned ancestor and so never leaves the card.
 */
export function Explain({ label, children }: { label: string; children: ReactNode }) {
  const [isOpen, setOpen] = useState(false)
  const root = useRef<HTMLSpanElement>(null)
  const textId = useId()

  useEffect(() => {
    if (!isOpen) return
    const onPress = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPress)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPress)
      document.removeEventListener('keydown', onKey)
    }
  }, [isOpen])

  return (
    <span ref={root}>
      <button
        type="button"
        className={styles.button}
        aria-label={label}
        aria-expanded={isOpen}
        aria-controls={isOpen ? textId : undefined}
        onClick={() => setOpen(!isOpen)}
      >
        <Icon name="info" size={16} />
      </button>
      {isOpen && (
        <span id={textId} role="note" className={styles.text}>
          {children}
        </span>
      )}
    </span>
  )
}
