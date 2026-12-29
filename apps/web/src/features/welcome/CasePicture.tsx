import { useId } from 'react'
import styles from './Cases.module.css'
import type { Picture } from './cases.ts'
import { EXAMPLE } from './example.ts'

const { current, limits, excursion, intervalMs, durationMs } = EXAMPLE
const WIDTH = 280
const HEIGHT = 84
const SCALE = { min: 172, max: 248 }

const x = (sample: number) => ((sample * intervalMs) / durationMs) * WIDTH
const y = (value: number) => HEIGHT - ((value - SCALE.min) / (SCALE.max - SCALE.min)) * HEIGHT

/** First and last sample of the stretch in which the current is below its limit, with one more on each side. */
const FROM = excursion.startMs / intervalMs - 1
const TO = excursion.endMs / intervalMs + 1

const line = (values: readonly number[], from: number, to: number): string =>
  values
    .slice(from, to + 1)
    .map((value, index) => `${index ? 'L' : 'M'}${x(from + index).toFixed(1)} ${y(value).toFixed(1)}`)
    .join('')

/** The same seconds without the drop: the readings recorded just before it. */
const undisturbed = current.map((value, index) =>
  index >= FROM - 1 && index <= TO ? (current[index - (TO - FROM + 2)] ?? value) : value,
)

const BEFORE = line(current, 0, FROM)
const DROP = line(current, FROM, TO)
const AFTER = line(current, TO, current.length - 1)
const CALM = line(undisturbed, 0, current.length - 1)
const CALM_STRETCH = line(undisturbed, FROM, TO)

/** The clip as a strip of film below the signal. Its place against the signal is what the clocks decide. */
function Film({ shift, label }: { shift: number; label: string }) {
  return (
    <g className={styles.film}>
      <svg x={shift} y={HEIGHT + 7} width={WIDTH} height="12">
        {Array.from({ length: 14 }, (_, index) => (
          <rect key={index} x={index * 20 + 1} y="0.5" width="17" height="11" rx="2" />
        ))}
      </svg>
      <text x={WIDTH / 2} y={HEIGHT + 16.5}>
        {label}
      </text>
    </g>
  )
}

/** The current of the same seven seconds, as each case recorded it. The caption beside it says the same. */
export function CasePicture({ picture }: { picture: Picture }) {
  const hatch = useId()
  const uncertain = picture === 'lost' || picture === 'contradiction' || picture === 'arrives_late'
  const stretch = { x: x(FROM), width: x(TO) - x(FROM), height: HEIGHT }
  return (
    <svg className={styles.picture} viewBox={`0 0 ${WIDTH} ${HEIGHT + 22}`} aria-hidden="true">
      <pattern id={hatch} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect className={styles.hatch} width="2" height="7" />
      </pattern>
      <rect
        className={styles.window}
        y={y(limits.max)}
        width={WIDTH}
        height={y(limits.min) - y(limits.max)}
      />
      <line className={styles.limit} x2={WIDTH} y1={y(limits.min)} y2={y(limits.min)} />
      {picture === 'calm' ? (
        <path className={styles.trace} d={CALM} />
      ) : (
        <>
          {uncertain ? (
            <rect className={styles.uncertain} {...stretch} fill={`url(#${hatch})`} />
          ) : (
            <rect className={styles.outside} {...stretch} />
          )}
          <path className={styles.trace} d={BEFORE} />
          <path className={styles.trace} d={AFTER} />
          {picture !== 'lost' && (
            <path
              className={styles.drop}
              data-late={picture === 'arrives_late'}
              data-doubted={picture === 'contradiction'}
              d={DROP}
            />
          )}
          {picture === 'contradiction' && <path className={styles.other} d={CALM_STRETCH} />}
          {picture === 'lost' && (
            <text className={styles.question} x={stretch.x + stretch.width / 2} y={HEIGHT / 2 + 9}>
              ?
            </text>
          )}
        </>
      )}
      {picture === 'camera_offset' && <Film shift={x(180 / intervalMs)} label="clip + 180 ms" />}
      {picture === 'camera_unknown' && <Film shift={0} label="clip + ? ms" />}
    </svg>
  )
}
