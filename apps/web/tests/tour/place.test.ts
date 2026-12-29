import { Role } from '@weld/contracts'
import { describe, expect, it } from 'vitest'
import {
  hangTag,
  placeBubble,
  scrollNeeded,
  standAt,
  type Box,
  type Person,
  type Room,
} from '../../src/tour/place.ts'
import { TOURS } from '../../src/tour/scripts.ts'
import { GLIDE_MS, planStop, SETTLE_MS } from '../../src/tour/timing.ts'

const box = (left: number, top: number, width: number, height: number): Box => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
})

const overlaps = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

const isWithin = (inner: Box, outer: Box) =>
  inner.left >= outer.left &&
  inner.top >= outer.top &&
  inner.right <= outer.right &&
  inner.bottom <= outer.bottom

/** The two windows the tour is made for, without their margins and with the control bar at the bottom. */
const WIDE: Room = { window: box(12, 12, 1416, 786), bar: box(476, 699, 488, 111) }
const PHONE: Room = { window: box(12, 12, 366, 820), bar: box(0, 717, 390, 127) }

const PERSON: Person = { tag: { width: 176, height: 40 }, bubble: { width: 304, height: 73 } }
/** The shortest name has the shortest tag. */
const AUDITOR: Person = { ...PERSON, tag: { width: 114, height: 40 } }
const PERSON_ON_PHONE: Person = { tag: { width: 40, height: 40 }, bubble: { width: 304, height: 73 } }

describe('where the person of a tour stands', () => {
  it.each<[string, Box, Room, Person]>([
    ['a link in a list', box(520, 418, 70, 18), WIDE, PERSON],
    ['a button at the right edge', box(1316, 90, 72, 36), WIDE, PERSON],
    ['a button at the left edge', box(0, 300, 60, 36), WIDE, PERSON],
    ['a panel across the window', box(51, 146, 1338, 92), WIDE, PERSON],
    ['a panel in the side column', box(948, 278, 440, 200), WIDE, PERSON],
    ['a list that ends just above the control bar', box(948, 327, 440, 358), WIDE, PERSON],
    ['a paragraph just above the control bar', box(68, 633, 847, 38), WIDE, PERSON],
    ['a link on a phone', box(24, 400, 80, 20), PHONE, PERSON_ON_PHONE],
    ['a button at the right edge of a phone', box(310, 300, 68, 36), PHONE, PERSON_ON_PHONE],
    ['a card on a phone', box(12, 120, 366, 300), PHONE, PERSON_ON_PHONE],
  ])('points at %s and covers neither it nor the control bar', (_name, mark, room, person) => {
    const { tip, tag, bubble, clear } = standAt(mark, mark, room, person)
    expect(clear).toBe(true)
    expect(isWithin({ left: tip.x, top: tip.y, right: tip.x, bottom: tip.y }, mark), 'arrow').toBe(true)
    for (const part of [tag, bubble]) {
      expect(overlaps(part, mark), 'covers the element').toBe(false)
      expect(overlaps(part, room.bar), 'under the control bar').toBe(false)
      expect(isWithin(part, room.window), 'outside the window').toBe(true)
    }
    expect(overlaps(tag, bubble), 'covers the person').toBe(false)
  })

  it('has the words next to the person, although above the element they would hide less', () => {
    // "Zoom to excursion", at the top of the signals.
    const signals = box(324, 278, 608, 900)
    const { bubble, tag } = standAt(box(634, 295, 158, 36), signals, WIDE, PERSON)
    expect(bubble.side).toBe('right')
    expect(bubble.left - tag.right).toBeLessThan(20)
  })

  it('stands at the other end of an element when only there is room for the words', () => {
    const list = box(948, 327, 440, 358)
    const { tip, bubble } = standAt(list, list, WIDE, AUDITOR)
    expect(tip.x).toBe(list.left + 14)
    expect(bubble.side).toBe('right')
  })

  it('stands on an element that is larger than the window, with the words in the window', () => {
    for (const [room, person] of [
      [WIDE, PERSON],
      [PHONE, PERSON_ON_PHONE],
    ] as const) {
      const page = box(0, -200, room.window.right + 12, 3000)
      const { tag, bubble } = standAt(page, page, room, person)
      for (const part of [tag, bubble]) {
        expect(isWithin(part, room.window)).toBe(true)
        expect(overlaps(part, room.bar)).toBe(false)
      }
    }
  })
})

describe('the tag at the pointer', () => {
  it('hangs below and to the right of the arrow, and moves back at the edge of the window', () => {
    expect(hangTag({ x: 100, y: 100 }, PERSON.tag, WIDE)).toEqual(box(112, 118, 176, 40))
    expect(hangTag({ x: 1400, y: 100 }, PERSON.tag, WIDE)).toEqual(box(1252, 118, 176, 40))
  })
})

describe('the speech bubble', () => {
  const place = (tag: Box, mark: Box, area = mark) => placeBubble(tag, mark, area, WIDE, PERSON.bubble)

  it('goes below the person, with its tail at the middle of their picture', () => {
    const bubble = place(box(312, 218, 176, 40), box(200, 180, 200, 30))
    expect(bubble).toEqual({ ...box(312, 270, 304, 73), side: 'below', tail: 20, clear: true })
  })

  it('goes to the right or to the left when it hides less of the area there', () => {
    const area = box(400, 100, 400, 500)
    expect(place(box(620, 218, 176, 40), box(560, 180, 100, 30), area).side).toBe('right')
    expect(place(box(412, 218, 176, 40), box(400, 180, 60, 30), area).side).toBe('left')
  })

  it('leaves the same thing of the next rows of a list free', () => {
    // Why a weld is listed: the second column of a table across the window. Measured in a browser, whose
    // boxes are no plain objects.
    const reason = new DOMRect(239, 491, 176, 42)
    const list = new DOMRect(51, 448, 1338, 4080)
    const bubble = place(box(339, 537, 202, 40), reason, list)
    expect(overlaps(bubble, box(239, 537, 176, 1000))).toBe(false)
    expect(bubble).toMatchObject({ side: 'right', clear: true })
  })

  it('goes above the element when nothing else is free', () => {
    // On a phone, with the element just above the control bar.
    const mark = box(12, 600, 366, 40)
    const bubble = placeBubble(box(114, 644, 40, 40), mark, mark, PHONE, PERSON.bubble)
    expect(bubble).toMatchObject({ side: 'above', bottom: 588, clear: true })
  })

  it('stays above the control bar when no place is free', () => {
    const mark = box(12, 12, 366, 690)
    const bubble = placeBubble(box(200, 650, 40, 40), mark, mark, PHONE, PERSON.bubble)
    expect(bubble.bottom).toBe(PHONE.bar.top)
  })
})

describe('how far the page scrolls to an element', () => {
  const needed = (mark: Box, area = mark) => scrollNeeded(mark, area, WIDE, PERSON)

  it('does not scroll to an element in view that leaves room for the person', () => {
    expect(needed(box(520, 418, 70, 18))).toBe(0)
    expect(needed(box(634, 295, 158, 36), box(324, 278, 608, 900))).toBe(0)
  })

  it('scrolls only as far as needed, down and up', () => {
    // The person and their words go below the element, so they have to fit above the bar too.
    const down = needed(box(100, 900, 200, 30))
    const { bubble } = standAt(box(100, 900 - down, 200, 30), box(100, 900 - down, 200, 30), WIDE, PERSON)
    expect(bubble.bottom).toBeCloseTo(WIDE.bar.top)
    expect(needed(box(100, -300, 200, 30))).toBe(-312)
  })

  it('shows the top of an area that is taller than the window', () => {
    expect(needed(box(100, 500, 600, 2000))).toBe(488)
    // It begins above the window.
    expect(needed(box(100, -700, 600, 2000))).toBe(-712)
  })

  it('shows the element when it is further down in its area than the window reaches', () => {
    const mark = box(100, 1900, 200, 30)
    const by = needed(mark, box(100, 500, 600, 2000))
    expect(standAt(box(100, 1900 - by, 200, 30), box(100, 500 - by, 600, 2000), WIDE, PERSON).clear).toBe(
      true,
    )
  })
})

describe('the time of a stop', () => {
  it('AC15.2 is long enough to read the words, and to see what a press did', () => {
    const text = 'x'.repeat(40)
    expect(planStop({ mark: 'a', text })).toEqual({ waitMs: 10_000, pressAtMs: null, leaveAtMs: 2600 })
    expect(planStop({ mark: 'a', text, press: true })).toMatchObject({ pressAtMs: 1300, leaveAtMs: 2600 })
    // Few words: the time after the press counts.
    expect(planStop({ mark: 'a', text: 'Go', press: true })).toMatchObject({
      pressAtMs: 635,
      leaveAtMs: 1835,
    })
    expect(planStop({ mark: 'a', text, press: true, holdMs: 5000 }).leaveAtMs).toBe(6300)
  })

  it('does not wait long for what a page may not have', () => {
    expect(planStop({ mark: 'a', text: '', optional: true }).waitMs).toBe(400)
  })

  it.each(Role.options)('AC15.2 the tour of %s takes 20 to 38 seconds', (role) => {
    const stops = TOURS[role].map((stop) => GLIDE_MS + planStop(stop).leaveAtMs)
    const total = stops.reduce((sum, ms) => sum + ms, SETTLE_MS)
    expect(total).toBeGreaterThan(20_000)
    expect(total).toBeLessThan(38_000)
  })
})
