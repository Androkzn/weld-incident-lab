import { useCallback, useEffect, useRef, useState } from 'react'

/** The part of a video element the clock needs, so a test can stand in for the element. */
export type ClockMedia = {
  currentTime: number
  readonly duration: number
  readonly paused: boolean
  play(): Promise<void>
  pause(): void
  addEventListener(type: string, listener: () => void): void
  removeEventListener(type: string, listener: () => void): void
}

export type WeldClock = {
  /** Position on the weld clock, ms from arc start. */
  positionMs: number
  durationMs: number
  isPlaying: boolean
  seek: (ms: number) => void
  toggle: () => void
}

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value))

/**
 * Calls `onFrame` once per display frame until the returned function stops it. Not the video frame
 * callback: that fires once per clip frame, which left the readout up to 35 ms behind currentTime at
 * 30 frames a second, more than AC3.1 allows.
 */
function followFrames(onFrame: () => void): () => void {
  let handle = requestAnimationFrame(function tick() {
    onFrame()
    handle = requestAnimationFrame(tick)
  })
  return () => cancelAnimationFrame(handle)
}

/**
 * AC3.1: the one clock of the weld view. With a clip the media element is the master:
 * position = currentTime x 1000 + offsetMs. Without one, the position is held here.
 */
export function useWeldClock({
  durationMs,
  offsetMs,
}: {
  durationMs: number
  offsetMs: number | null
}): [WeldClock, (media: ClockMedia | null) => void] {
  // The state restarts the listeners when the element changes; the ref is what gets written to.
  const mediaRef = useRef<ClockMedia | null>(null)
  const [media, setMedia] = useState<ClockMedia | null>(null)
  const [positionMs, setPositionMs] = useState(0)
  const [isPlaying, setIsPlaying] = useState(false)
  // A seek outside the footage (before or after the clip) keeps the asked position on the cursor.
  const pendingSeek = useRef<{ ms: number; seconds: number } | null>(null)
  const offset = offsetMs ?? 0

  useEffect(() => {
    if (!media) return
    let stopFollowing: (() => void) | undefined
    const read = () => {
      const pending = pendingSeek.current
      if (pending && Math.abs(media.currentTime - pending.seconds) < 0.001) {
        setPositionMs(pending.ms)
        return
      }
      pendingSeek.current = null
      setPositionMs(clamp(media.currentTime * 1000 + offset, 0, durationMs))
    }
    const stop = () => {
      stopFollowing?.()
      stopFollowing = undefined
    }
    const onPlay = () => {
      stop()
      setIsPlaying(true)
      stopFollowing = followFrames(read)
    }
    const onPause = () => {
      stop()
      setIsPlaying(false)
      read()
    }
    const listeners: [string, () => void][] = [
      ['play', onPlay],
      ['pause', onPause],
      ['ended', onPause],
      ['seeking', read],
      ['seeked', read],
      ['timeupdate', read],
    ]
    for (const [type, listener] of listeners) media.addEventListener(type, listener)
    if (!media.paused) onPlay()
    return () => {
      stop()
      for (const [type, listener] of listeners) media.removeEventListener(type, listener)
    }
  }, [media, offset, durationMs])

  const attach = useCallback((element: ClockMedia | null) => {
    mediaRef.current = element
    setMedia(element)
  }, [])

  const seek = useCallback(
    (ms: number) => {
      const target = clamp(ms, 0, durationMs)
      setPositionMs(target)
      const media = mediaRef.current
      if (!media) return
      const end = Number.isFinite(media.duration) ? media.duration : Number.POSITIVE_INFINITY
      const seconds = clamp((target - offset) / 1000, 0, end)
      pendingSeek.current = { ms: target, seconds }
      media.currentTime = seconds
    },
    [offset, durationMs],
  )

  const toggle = useCallback(() => {
    const media = mediaRef.current
    if (!media) return
    if (media.paused) {
      // A refused or interrupted play() leaves the clip paused, which the button already shows.
      media.play().catch(() => setIsPlaying(false))
    } else {
      media.pause()
    }
  }, [])

  return [{ positionMs, durationMs, isPlaying, seek, toggle }, attach]
}
