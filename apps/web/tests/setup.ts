import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

// Dates are formatted in the viewer's zone; tests pin it so expectations hold on every machine.
process.env.TZ = 'UTC'

// jsdom has no media queries. None matches, so motion is on and the layout is the wide one.
window.matchMedia = (query) =>
  Object.assign(new EventTarget(), {
    matches: false,
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
  })

// Nor does it scroll.
window.scrollTo = () => undefined

afterEach(() => {
  cleanup()
})
