/*
 * Where the person of a tour stands, and where their words go. Plain geometry in pixels of the window,
 * so that it can be tested without a browser. A DOMRect is a Box.
 */

export type Point = { x: number; y: number }
export type Size = { width: number; height: number }
export type Box = { left: number; top: number; right: number; bottom: number }

/** What hangs from the tip of the arrow: the tag with the picture and the name, and the bubble. */
export type Person = { tag: Size; bubble: Size }

/** The window without its margins, and the control bar with a margin around it: nothing may cover it. */
export type Room = { window: Box; bar: Box }

export type Side = 'below' | 'right' | 'left' | 'above'

/** Where the bubble is, seen from the picture. */
export type Bubble = Box & {
  side: Side
  /** The point of its edge that faces the picture, counted from its top left corner. */
  tail: number
  /** It covers neither the element pointed at nor the control bar, and is inside the window. */
  clear: boolean
}

export type Stance = { tip: Point; tag: Box; bubble: Bubble; clear: boolean }

/** The tag hangs below and to the right of the tip, so what the arrow points at stays free. */
const TAG = { x: 12, y: 18 }
const GAP = 12
/** How far inside an element the arrow ends. */
const INSET = 14
/** Up to this height an element is a control or a line of text, and the arrow ends on its words. */
const LINE_HEIGHT = 60

const widthOf = (box: Box) => box.right - box.left
const heightOf = (box: Box) => box.bottom - box.top
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max))

/** The surface that two boxes share. */
function overlap(a: Box, b: Box): number {
  const across = Math.min(a.right, b.right) - Math.max(a.left, b.left)
  const down = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
  return across > 0 && down > 0 ? across * down : 0
}

function isFree(box: Box, { window, bar }: Room): boolean {
  const isInside =
    box.left >= window.left &&
    box.top >= window.top &&
    box.right <= window.right &&
    box.bottom <= window.bottom
  return isInside && overlap(box, bar) === 0
}

/** Low on the element, so that the tag hangs clear of it. */
const lowPoint = (mark: Box) => mark.bottom - Math.min(INSET, 0.4 * heightOf(mark))

/** What the person needs below the tip when the words stand under the picture. */
const reachBelow = ({ tag, bubble }: Person) => TAG.y + tag.height + GAP + bubble.height

/** The tag of an arrow that ends at `tip`. At the right edge of the window it moves back under the arrow. */
export function hangTag(tip: Point, tag: Size, { window }: Room): Box {
  const left = Math.min(tip.x + TAG.x, window.right - tag.width)
  const top = tip.y + TAG.y
  return { left, top, right: left + tag.width, bottom: top + tag.height }
}

/**
 * Next to the picture, where the words hide the least of the area they are about. What stands in line with
 * the element counts twice: in a list, that is the same thing of the next rows. Above only when there is no
 * other place: there the element itself stands between the words and the person.
 */
export function placeBubble(tag: Box, mark: Box, area: Box, room: Room, size: Size): Bubble {
  const { window, bar } = room
  // The picture is round and as high as the tag, at its left end.
  const face = { x: tag.left + heightOf(tag) / 2, y: (tag.top + tag.bottom) / 2 }
  // A person who stands on a large element cannot leave all of it free.
  const isOnMark = overlap(tag, mark) > 0
  function at(side: Side, left: number, top: number): Bubble {
    const box = { left, top, right: left + size.width, bottom: top + size.height }
    const tail = side === 'below' || side === 'above' ? face.x - left : face.y - top
    return { ...box, side, tail, clear: isFree(box, room) && (isOnMark || overlap(box, mark) === 0) }
  }

  // Side by side and not copied from the area: a DOMRect has nothing that a spread would take.
  const column = { left: mark.left, top: area.top, right: mark.right, bottom: area.bottom }
  const hidden = (words: Box) => overlap(words, area) + overlap(words, column)

  const left = clamp(tag.left, window.left, window.right - size.width)
  const top = clamp(tag.top, window.top, window.bottom - size.height)
  const nextToPicture = [
    at('below', left, tag.bottom + GAP),
    at('right', tag.right + GAP, top),
    at('left', tag.left - GAP - size.width, top),
  ].sort((a, b) => hidden(a) - hidden(b))
  const above = at('above', left, mark.top - GAP - size.height)
  const best = [...nextToPicture, above].find(({ clear }) => clear)
  // No place is clear: at least in the window, and above the control bar.
  return best ?? at('below', left, clamp(tag.bottom + GAP, window.top, bar.top - size.height))
}

/** Where the person stands to talk about an element of the page. */
export function standAt(mark: Box, area: Box, room: Room, person: Person): Stance {
  const { window, bar } = room
  function stand(x: number, y: number): Stance {
    const tag = hangTag({ x, y }, person.tag, room)
    const bubble = placeBubble(tag, mark, area, room, person.bubble)
    const clear = bubble.clear && isFree(tag, room) && overlap(tag, mark) === 0
    return { tip: { x, y }, tag, bubble, clear }
  }

  const start = mark.left + INSET
  const middle = mark.left + Math.min(widthOf(mark) / 2, 300)
  const corner = mark.right - TAG.x
  const isLine = heightOf(mark) <= LINE_HEIGHT
  const cornerFits = corner + TAG.x + person.tag.width <= window.right
  const first = isLine ? mark.left + Math.min(widthOf(mark) / 2, 90) : cornerFits ? corner : middle
  const low = lowPoint(mark)
  // An element that reaches down to the control bar has the person beside it, as low as they fit.
  const raised = clamp(low, mark.top + INSET, bar.top - reachBelow(person))
  const clear = [stand(first, low), stand(start, low), stand(corner, low), stand(corner, raised)].filter(
    (stance) => stance.clear,
  )
  const best = clear.find(({ bubble }) => bubble.side !== 'above') ?? clear[0]
  if (best) return best

  // Or on it, with the words outside the area if there is room for them on the left.
  const wordsFitLeft = area.left - GAP - person.bubble.width >= window.left
  return stand(wordsFitLeft ? start : middle, raised)
}

type Stretch = { top: number; bottom: number }

/** The shortest way to bring a part of the page into view. */
function shortestWay(part: Stretch, view: Stretch): number {
  if (part.top < view.top) return part.top - view.top
  return Math.max(0, part.bottom - view.bottom)
}

/**
 * How far the page has to move up. 0 when the element is in view and the person finds a place by it: the
 * page moves only when it has to.
 */
export function scrollNeeded(mark: Box, area: Box, room: Room, person: Person): number {
  const view = { top: room.window.top, bottom: room.bar.top }
  const height = view.bottom - view.top
  const isTall = heightOf(mark) > height
  const isInView = isTall
    ? mark.top >= view.top && mark.top <= view.top + height / 4
    : isFree(mark, room) && standAt(mark, area, room, person).clear
  if (isInView) return 0

  const feet = lowPoint(mark) + reachBelow(person)
  const whole = { top: area.top, bottom: Math.max(area.bottom, feet) }
  if (whole.bottom - whole.top <= height) return shortestWay(whole, view)
  // Taller than the room above the bar: from its top, unless the element is further down than that shows.
  if (isTall || feet - area.top <= height) return area.top - view.top
  return shortestWay({ top: mark.top, bottom: feet }, view)
}
