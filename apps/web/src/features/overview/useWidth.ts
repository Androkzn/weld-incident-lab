import { useEffect, useRef, useState } from 'react'

/** The drawn width of an element, so a chart is laid out in real pixels and its text never scales. */
export function useWidth<Element extends HTMLElement>(fallback: number) {
  const ref = useRef<Element>(null)
  const [width, setWidth] = useState(fallback)
  useEffect(() => {
    const element = ref.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width > 0) setWidth(entry.contentRect.width)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return [ref, width] as const
}
