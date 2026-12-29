import { locate } from './marks.ts'
import { hangTag, placeBubble, scrollNeeded, standAt, type Box, type Point, type Room } from './place.ts'
import type { Stop } from './scripts.ts'
import { walk, type Walk } from './scroll.ts'
import { GLIDE_MS } from './timing.ts'

/** Between what the tour shows and the edge of the window or the control bar. */
const MARGIN = 12
/** The light is a little larger than the area, so that it does not cut along its edge. */
const HALO = 6

/** What is drawn over the page, and the control bar that has to stay free. */
export type Layers = {
  light: HTMLElement
  person: HTMLElement
  tag: HTMLElement
  bubble: HTMLElement
  bar: HTMLElement
}

export type Stage = {
  /** Sends the pointer and the light to a stop that is on the page. The words are out of sight. */
  turnTo: (stop: Stop) => void
  /** Shows the words, which React has put into the bubble. */
  speak: () => void
  /** The pointer presses. The element itself is not touched. */
  press: () => void
  /** The words fade, and at the end of a tour the light and the pointer with them. */
  hush: (isEnd: boolean) => void
  close: () => void
}

type Scene = {
  stop: Stop
  /** Where the arrow ends, seen from the top left corner of the element. */
  aim: Point
  walk: Walk
  from: { tip: Point; light: Box | null }
  /** Set by the first frame, so that a slow one does not cut the beginning. */
  startedAt: number | null
}

const sizeOf = ({ offsetWidth, offsetHeight }: HTMLElement) => ({ width: offsetWidth, height: offsetHeight })

const grow = ({ left, top, right, bottom }: Box, by: number): Box => ({
  left: left - by,
  top: top - by,
  right: right + by,
  bottom: bottom + by,
})

/** Slow at both ends, like a hand. */
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2)
const between = (from: number, to: number, share: number) => from + (to - from) * share

const pointBetween = (from: Point, to: Point, share: number): Point => ({
  x: between(from.x, to.x, share),
  y: between(from.y, to.y, share),
})

const boxBetween = (from: Box, to: Box, share: number): Box => ({
  left: between(from.left, to.left, share),
  top: between(from.top, to.top, share),
  right: between(from.right, to.right, share),
  bottom: between(from.bottom, to.bottom, share),
})

function moveTo(layer: HTMLElement, x: number, y: number): void {
  layer.style.transform = `translate(${x}px, ${y}px)`
}

/**
 * The light, the pointer and the bubble of a tour. They follow the page frame by frame, past React: the
 * page scrolls, reloads and grows under them, and what they show has to stay on its element.
 */
export function createStage({ light, person, tag, bubble, bar }: Layers, still: boolean): Stage {
  let scene: Scene | null = null
  let tip: Point | null = null
  let lit: Box | null = null
  let isSpeaking = false
  let frame = requestAnimationFrame(draw)

  function room(): Room {
    const { clientWidth, clientHeight } = document.documentElement
    const window = { left: 0, top: 0, right: clientWidth, bottom: clientHeight }
    return { window: grow(window, -MARGIN), bar: grow(bar.getBoundingClientRect(), MARGIN) }
  }

  /** The person comes out of the bar, where their picture is. */
  function start(): Point {
    const { left, top } = bar.getBoundingClientRect()
    return { x: left + MARGIN, y: top }
  }

  function turnTo(stop: Stop): void {
    const target = locate(stop)
    if (!target) return
    const size = { tag: sizeOf(tag), bubble: sizeOf(bubble) }
    const boxes = () => [target.element.getBoundingClientRect(), target.area.getBoundingClientRect()] as const
    const way = walk(target.area, scrollNeeded(...boxes(), room(), size))
    // The page is where the glide will end. Only there can be seen where the person finds a place.
    const [mark, area] = boxes()
    const goal = standAt(mark, area, room(), size).tip
    if (!still) way.to(0)
    scene = {
      stop,
      aim: { x: goal.x - mark.left, y: goal.y - mark.top },
      walk: way,
      from: { tip: tip ?? start(), light: lit },
      startedAt: null,
    }
    isSpeaking = false
    bubble.dataset.shown = 'false'
    person.dataset.shown = 'true'
    person.dataset.pressing = 'false'
  }

  function draw(now: number): void {
    frame = requestAnimationFrame(draw)
    if (!scene) return
    const target = locate(scene.stop)
    light.dataset.shown = String(target !== null)
    if (!target) {
      // The press has led to another page. The light goes out where it was, and so do the words.
      if (isSpeaking) bubble.dataset.shown = 'fading'
      lit = null
      return
    }
    scene.startedAt ??= now
    const share = still ? 1 : ease(Math.min(1, (now - scene.startedAt) / GLIDE_MS))
    // First the page, then everything that is measured on it: the light never lags behind the scrolling.
    scene.walk.to(share)
    const mark = target.element.getBoundingClientRect()
    const area = target.area.getBoundingClientRect()
    const goal = { x: mark.left + scene.aim.x, y: mark.top + scene.aim.y }
    const halo = grow(area, HALO)
    tip = pointBetween(scene.from.tip, goal, share)
    lit = boxBetween(scene.from.light ?? halo, halo, share)
    if (isSpeaking) bubble.dataset.shown = 'true'
    drawPerson(tip, mark, area)
    drawLight(lit)
  }

  function drawPerson(at: Point, mark: Box, area: Box): void {
    const free = room()
    const tagBox = hangTag(at, sizeOf(tag), free)
    const words = placeBubble(tagBox, mark, area, free, sizeOf(bubble))
    moveTo(person, at.x, at.y)
    moveTo(tag, tagBox.left - at.x, tagBox.top - at.y)
    moveTo(bubble, words.left, words.top)
    bubble.dataset.side = words.side
    bubble.style.setProperty('--tail', `${words.tail}px`)
  }

  function drawLight({ left, top, right, bottom }: Box): void {
    moveTo(light, left, top)
    light.style.width = `${right - left}px`
    light.style.height = `${bottom - top}px`
  }

  return {
    turnTo,
    speak() {
      isSpeaking = true
    },
    press() {
      person.dataset.pressing = 'true'
    },
    hush(isEnd) {
      isSpeaking = false
      bubble.dataset.shown = 'fading'
      if (!isEnd) return
      scene = null
      light.dataset.shown = 'false'
      person.dataset.shown = 'false'
    },
    close() {
      cancelAnimationFrame(frame)
    },
  }
}
