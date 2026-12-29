import type { WeldVideo } from '@weld/contracts'
import { useState } from 'react'
import { formatClock } from '../../ui/format.ts'
import { Icon } from '../../ui/Icon.tsx'
import { INFRARED, InfraredFilter } from '../../ui/InfraredFilter.tsx'
import styles from './Player.module.css'
import { handleSliderKey } from './sliderKeys.ts'
import type { ClockMedia, WeldClock } from './useWeldClock.ts'

/** AC3.5: beyond this the misalignment is called out on the player. */
const OFFSET_WARNING_MS = 100

function OffsetNotice({ offsetMs }: { offsetMs: number | null }) {
  if (offsetMs === null) {
    return (
      <p className="notice notice-warning">
        The camera offset was not measured. Clip and signals may be misaligned.
      </p>
    )
  }
  if (Math.abs(offsetMs) <= OFFSET_WARNING_MS) return null
  return (
    <p className="notice notice-warning">
      Measured camera offset is {offsetMs} ms, beyond {OFFSET_WARNING_MS} ms. Compare clip and signals with
      care.
    </p>
  )
}

type Props = {
  video: WeldVideo | null
  clock: WeldClock
  onMedia: (media: ClockMedia | null) => void
}

export function Player({ video, clock, onMedia }: Props) {
  const [failed, setFailed] = useState(false)
  const [infrared, setInfrared] = useState(false)
  const position = formatClock(clock.positionMs)
  const duration = formatClock(clock.durationMs)
  return (
    <section className={`card card-body ${styles.player}`} aria-label="Player" data-tour="player">
      <h2 className="eyebrow">Weld-pool clip</h2>
      {video ? (
        <>
          <OffsetNotice offsetMs={video.offsetMs} />
          <InfraredFilter />
          {/* The ground is on the frame: on the clip itself it would turn violet in the infrared view. */}
          <div className={styles.frame}>
            <video
              ref={onMedia}
              className={styles.video}
              style={{ filter: infrared ? INFRARED : undefined }}
              src={video.url}
              muted
              playsInline
              preload="auto"
              aria-label="Weld-pool clip"
              onError={() => setFailed(true)}
            />
          </div>
          {failed && <p className="notice notice-error">The clip could not be loaded.</p>}
          {infrared && (
            <p className="muted small">False colours by brightness, not a measured temperature.</p>
          )}
        </>
      ) : (
        <p className="notice">No weld-pool clip for this record. The position moves on the signals alone.</p>
      )}
      <div className={styles.controls}>
        {video && (
          <div className={styles.buttons}>
            <button type="button" className={`button ${styles.play}`} onClick={clock.toggle} data-tour="play">
              <Icon name={clock.isPlaying ? 'pause' : 'play'} />
              {clock.isPlaying ? 'Pause' : 'Play'}
            </button>
            <button
              type="button"
              className={`button ${styles.view}`}
              onClick={() => setInfrared(!infrared)}
              data-tour="infrared"
            >
              <Icon name={infrared ? 'video' : 'infrared'} />
              {infrared ? 'Normal view' : 'Infrared view'}
            </button>
          </div>
        )}
        <span className="num small">
          {position} / {duration}
        </span>
        <input
          type="range"
          className={styles.seek}
          aria-label="Seek"
          aria-valuetext={`${position} of ${duration}`}
          min={0}
          max={clock.durationMs}
          step={1}
          value={Math.round(clock.positionMs)}
          onChange={(event) => clock.seek(Number(event.target.value))}
          onKeyDown={(event) => handleSliderKey(event, clock, { fromMs: 0, toMs: clock.durationMs })}
        />
      </div>
    </section>
  )
}
