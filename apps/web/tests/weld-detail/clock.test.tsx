import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useWeldClock } from '../../src/features/weld-detail/useWeldClock.ts'

const FRAME_MS = 33

class FakeMedia extends EventTarget {
  duration = 12
  paused = true
  private seconds = 0

  get currentTime() {
    return this.seconds
  }

  set currentTime(value: number) {
    this.seconds = value
    this.dispatchEvent(new Event('seeking'))
    this.dispatchEvent(new Event('seeked'))
  }

  play() {
    this.paused = false
    this.dispatchEvent(new Event('play'))
    return Promise.resolve()
  }

  pause() {
    this.paused = true
    this.dispatchEvent(new Event('pause'))
  }

  /** Playback reaches `seconds` and the display draws a frame, without any media event. */
  present(seconds: number) {
    this.seconds = seconds
    vi.advanceTimersToNextFrame()
  }
}

function setup(offsetMs: number | null) {
  const media = new FakeMedia()
  const hook = renderHook(() => useWeldClock({ durationMs: 12_000, offsetMs }))
  act(() => hook.result.current[1](media))
  return { media, clock: () => hook.result.current[0] }
}

const near = (actual: number, expected: number) =>
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(FRAME_MS)

describe('weld clock', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] }))
  afterEach(() => vi.useRealTimers())

  it('AC3.1 seeking the clip moves the position, offset included', () => {
    const { media, clock } = setup(180)
    act(() => {
      media.currentTime = 4.2
    })
    near(clock().positionMs, 4380)
  })

  it('AC3.1 seeking the position moves the clip', () => {
    const { media, clock } = setup(180)
    act(() => clock().seek(6000))
    near(media.currentTime * 1000 + 180, 6000)
    near(clock().positionMs, 6000)
  })

  it('AC3.1 the position follows the clip frame by frame while playing', () => {
    const { media, clock } = setup(null)
    act(() => clock().toggle())
    for (const seconds of [0.033, 0.066, 0.1]) {
      act(() => media.present(seconds))
      near(clock().positionMs, seconds * 1000)
    }
    expect(clock().isPlaying).toBe(true)
    act(() => clock().toggle())
    expect(clock().isPlaying).toBe(false)
  })

  it('AC3.1 a position before the footage keeps the cursor where it was put', () => {
    const { media, clock } = setup(400)
    act(() => clock().seek(100))
    expect(media.currentTime).toBe(0)
    expect(clock().positionMs).toBe(100)
  })

  it('AC3.1 without a clip the position still moves, inside the weld', () => {
    const hook = renderHook(() => useWeldClock({ durationMs: 12_000, offsetMs: null }))
    act(() => hook.result.current[0].seek(99_000))
    expect(hook.result.current[0].positionMs).toBe(12_000)
  })
})
