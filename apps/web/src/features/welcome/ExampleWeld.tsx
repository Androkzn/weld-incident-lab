import { useEffect, useId, useRef, useState } from 'react'
import clip from '../../assets/example-pool.mp4'
import poster from '../../assets/example-pool.jpg'
import { formatDuration } from '../../ui/format.ts'
import { Icon } from '../../ui/Icon.tsx'
import { INFRARED, InfraredFilter } from '../../ui/InfraredFilter.tsx'
import { currentAt, EXAMPLE, phaseAt, type Phase } from './example.ts'
import styles from './ExampleWeld.module.css'

const WIDTH = 700
const HEIGHT = 120
const SCALE = { min: 172, max: 246 }

const x = (ms: number) => (ms / EXAMPLE.durationMs) * WIDTH
const y = (value: number) => HEIGHT - ((value - SCALE.min) / (SCALE.max - SCALE.min)) * HEIGHT

const TRACE = EXAMPLE.current
  .map((value, index) => `${index ? 'L' : 'M'}${x(index * EXAMPLE.intervalMs)} ${y(value).toFixed(1)}`)
  .join('')

const { limits, excursion } = EXAMPLE
const OUTSIDE = formatDuration(excursion.endMs - excursion.startMs)

const VERDICT: Record<Phase, string> = {
  inside: 'Inside its limits',
  below: 'Below the limit',
  flagged: `Flagged: ${OUTSIDE} below the limit`,
}

const prefersStill = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

type Props = { disabled: boolean; onOpen: () => void }

/** The product in one picture: a clip, the signal behind it, and the moment a weld gets flagged. */
export function ExampleWeld({ disabled, onOpen }: Props) {
  const video = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [infrared, setInfrared] = useState(false)
  const [tried, setTried] = useState(false)
  const [still] = useState(prefersStill)
  // Without motion the picture stands after the excursion, where the whole story is visible.
  const [positionMs, setPosition] = useState(still ? excursion.endMs + 900 : 0)
  const played = useId()

  useEffect(() => {
    if (!playing) return
    let frame = requestAnimationFrame(function follow() {
      if (video.current) setPosition(video.current.currentTime * 1000)
      frame = requestAnimationFrame(follow)
    })
    return () => cancelAnimationFrame(frame)
  }, [playing])

  const phase = phaseAt(positionMs)
  const seenOutside = Math.min(positionMs, excursion.endMs) - excursion.startMs

  function toggle() {
    if (playing) video.current?.pause()
    else void video.current?.play()
  }

  return (
    <figure className={styles.example} data-phase={phase}>
      <div className={styles.picture} data-infrared={infrared}>
        <InfraredFilter />
        <video
          ref={video}
          style={{ filter: infrared ? INFRARED : undefined }}
          src={clip}
          poster={poster}
          autoPlay={!still}
          muted
          loop
          playsInline
          aria-hidden="true"
          onPlaying={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
        />
        <span className={styles.verdict} aria-hidden="true">
          {VERDICT[phase]}
        </span>
        <button
          type="button"
          className={styles.infrared}
          data-on={infrared}
          data-inviting={playing && !tried}
          title={
            infrared
              ? 'Back to the clip as the camera recorded it'
              : 'False colours by brightness, not a measured temperature'
          }
          onClick={() => {
            setInfrared(!infrared)
            setTried(true)
          }}
        >
          <Icon name={infrared ? 'video' : 'infrared'} />
          {infrared ? 'Normal view' : 'Infrared view'}
        </button>
        <button type="button" className={styles.toggle} onClick={toggle}>
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <path d={playing ? 'M2 1h3v10H2zM7 1h3v10H7z' : 'M2.5 1 11 6l-8.5 5z'} fill="currentColor" />
          </svg>
          <span className="visually-hidden">{playing ? 'Pause the example' : 'Play the example'}</span>
        </button>
      </div>
      <div className={styles.signal} aria-hidden="true">
        <p className={styles.reading}>
          <span>Welding current</span>
          {/* The number follows the current itself: it is calm again as soon as the current is back. */}
          <strong className="num" data-outside={phase === 'below'}>
            {currentAt(positionMs)} {EXAMPLE.unit}
          </strong>
          <span className={styles.limits}>
            limits {limits.min} to {limits.max} {EXAMPLE.unit}
          </span>
        </p>
        <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none">
          <clipPath id={played}>
            <rect width={x(positionMs)} height={HEIGHT} />
          </clipPath>
          <rect
            className={styles.window}
            y={y(limits.max)}
            width={WIDTH}
            height={y(limits.min) - y(limits.max)}
          />
          {seenOutside > 0 && (
            <rect
              className={styles.outside}
              x={x(excursion.startMs)}
              width={x(seenOutside)}
              height={HEIGHT}
            />
          )}
          <line className={styles.limit} x2={WIDTH} y1={y(limits.min)} y2={y(limits.min)} />
          <path className={styles.ahead} d={TRACE} />
          <path className={styles.trace} d={TRACE} clipPath={`url(#${played})`} />
          <line className={styles.cursor} x1={x(positionMs)} x2={x(positionMs)} y2={HEIGHT} />
        </svg>
      </div>
      <figcaption className={styles.caption}>
        <span>
          Weld {EXAMPLE.weldNo}: the current drops below its limit for {OUTSIDE}, so a person gets to see it.
        </span>
        <button type="button" className={styles.open} disabled={disabled} onClick={onOpen}>
          Open this weld
        </button>
      </figcaption>
    </figure>
  )
}
