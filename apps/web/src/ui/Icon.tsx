import type {
  EvidenceItem,
  EvidenceState,
  NotVerifiableReason,
  Parameter,
  ParameterStatus,
  ReviewDecision,
  SourceClass,
} from '@weld/contracts'
import type { ReactNode } from 'react'
import styles from './Icon.module.css'

/** Pictured, but not a term of the contract. */
type Other =
  | 'awaiting_review'
  | 'partial'
  | 'revised'
  | 'export'
  | 'filter'
  | 'play'
  | 'pause'
  | 'infrared'
  | 'zoom_to_excursion'
  | 'whole_weld'
  | 'info'

/** Named after the contract's own values, so a value added there does not compile without a picture. */
export type IconName =
  | ParameterStatus
  | Parameter
  | SourceClass
  | NotVerifiableReason
  | EvidenceItem
  | EvidenceState
  | ReviewDecision
  | Other

const ring = (x: number, y: number, r: number): string =>
  `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`

const DISC = ring(8, 8, 6.25)
const WAVE = 'M4.75 8c1.1-1.7 2.2-1.7 3.25 0s2.15 1.7 3.25 0'

/** Strokes on a 16 by 16 grid. */
const SHAPE: Record<IconName, string> = {
  // Statuses. No tick for "in window": it would read as a verdict (D11).
  out_of_window: 'M8 2 14.5 13.5h-13ZM8 6.5v3M8 11.6v.01',
  not_verifiable: `${DISC}M6.1 6.3a1.95 1.95 0 1 1 2.8 1.75c-.6.3-.9.7-.9 1.25M8 11.5v.01`,
  in_window: `M3.5 3h9A1.5 1.5 0 0 1 14 4.5v7a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7A1.5 1.5 0 0 1 3.5 3Z${WAVE}`,
  not_in_scope: 'M4 8h8',
  info: `${DISC}M8 7.4v3.7M8 4.9v.01`,

  // Parameters
  current: 'M9 1.5 3.5 9H8l-1 5.5L12.5 7H8Z',
  voltage: `${DISC}M5.4 5.7 8 10.8l2.6-5.1`,
  wire_feed_speed: `${ring(6.5, 6.5, 4.75)}${ring(6.5, 6.5, 1.25)}M11.25 6.5v7.75M9 12l2.25 2.25L13.5 12`,
  travel_speed: 'M6 8h8.25M10.75 4.5 14.25 8l-3.5 3.5M1.75 8h1.5M3.5 4.75h3.75M3.5 11.25h3.75',

  // Source classes: an arm, a torch over a pipe joint, a module that sends
  adaptive_robot: `M1.5 14.25h7M5 14.25v-2.5${ring(5, 10, 1.75)}M6.1 8.6 9.3 4.7${ring(10.4, 3.4, 1.65)}M11.6 4.6 13.5 7v2.75`,
  pipe_cobot: 'M1.5 8h13v6h-13ZM8 8v6M5.75 1.75h4.5L8 5.25Z',
  sensor_package:
    'M2.5 5h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM10 5.5a3.5 3.5 0 0 1 0 5M12.2 3.3a6.6 6.6 0 0 1 0 9.4',

  // Why a check was not possible
  sampling_too_slow: `M1.5 14h13M3.5 14V9M8 14V5.25M12.5 14v-4${ring(3.5, 7.75, 1.25)}${ring(8, 4, 1.25)}${ring(12.5, 8.75, 1.25)}`,
  samples_after_end: 'M1.5 8H7M9.5 3v10M12 8h.01M14.5 8h.01',
  no_window_defined: `M5.25 3H3.5A1.5 1.5 0 0 0 2 4.5v1.25M2 10.25v1.25A1.5 1.5 0 0 0 3.5 13h1.75M10.75 13h1.75a1.5 1.5 0 0 0 1.5-1.5v-1.25M14 5.75V4.5A1.5 1.5 0 0 0 12.5 3h-1.75${WAVE}`,
  conflicting_samples: 'M1.5 8h4.25l3.5-4h5.25M5.75 8l3.5 4h5.25',
  telemetry_gap: 'M1.5 8H5M11 8h3.5M5.75 11.5l1.5-7M8.75 11.5l1.5-7',
  insufficient_coverage: 'M2.25 13.5V11M6 13.5V8M10 13.5h.01M13.75 13.5h.01',

  // Evidence
  telemetry: 'M1.5 8.5h2.75l2-5.5 3.5 10 2-4.5h2.75',
  state_timeline: 'M1.5 12H5V4h5v5h4.5',
  video:
    'M2.5 4H9a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H2.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM10 7.25l4.5-2.75v7L10 8.75',
  clock_alignment: `${DISC}M8 4.5V8l2.5 1.75`,
  procedure: 'M3.5 1.75h6l3 3v9.5h-9ZM9.25 1.75V5h3.25M6 8.25h4M6 11h4',
  operator: `${ring(8, 5, 2.75)}M2.75 14.25a5.25 5.25 0 0 1 10.5 0`,
  present: `${DISC}${ring(8, 8, 1.75)}${ring(8, 8, 0.6)}`,
  estimated: 'M2.5 6.25c1.8-1.7 3.7-1.7 5.5 0s3.7 1.7 5.5 0M2.5 10.25c1.8-1.7 3.7-1.7 5.5 0s3.7 1.7 5.5 0',
  absent: `${DISC}M3.6 12.4l8.8-8.8`,
  expired: 'M3.75 1.75h8.5M3.75 14.25h8.5M4.75 1.75v2L8 8l3.25-4.25v-2M4.75 14.25v-2L8 8l3.25 4.25v2',

  // Decisions
  inspect: `${ring(7, 7, 4.75)}M10.5 10.5l4 4`,
  accept: 'M1.75 3h12.5v3.25H1.75ZM2.75 6.25V13h10.5V6.25M6.5 9h3',
  needs_data:
    'M3 4c0-1.2 2.2-2.25 5-2.25S13 2.8 13 4 10.8 6.25 8 6.25 3 5.2 3 4ZM3 4v8c0 1.2 2.2 2.25 5 2.25s5-1.05 5-2.25V4M3 8c0 1.2 2.2 2.25 5 2.25S13 9.2 13 8',

  awaiting_review: 'M1.75 9h3.5l1.25 2h3l1.25-2h3.5M3.75 3h8.5l2 6v4.25H1.75V9Z',
  partial: `${DISC}M8 1.75v12.5M8 5h5.3M8 8h6.2M8 11h5.3`,
  revised: 'M13.75 8a5.75 5.75 0 1 1-1.9-4.25M13.75 1.75V5h-3.25',
  export: 'M8 1.75v8M5 7l3 2.75L11 7M2 10v4.25h12V10',
  filter: 'M1.75 2.5h12.5l-4.5 5.75v5.5L6.25 12V8.25Z',
  play: 'M4.5 2.75v10.5L13 8Z',
  pause: 'M5.25 3v10M10.75 3v10',
  infrared:
    'M4 13.5c-1.6-1.8-1.6-3.7 0-5.5s1.6-3.7 0-5.5M8 13.5c-1.6-1.8-1.6-3.7 0-5.5s1.6-3.7 0-5.5M12 13.5c-1.6-1.8-1.6-3.7 0-5.5s1.6-3.7 0-5.5',
  zoom_to_excursion: 'M1.5 8h4M3.5 5.75 5.75 8 3.5 10.25M14.5 8h-4M12.5 5.75 10.25 8l2.25 2.25M8 3v10',
  whole_weld: 'M1.5 8h13M4 5.5 1.5 8 4 10.5M12 5.5 14.5 8 12 10.5',
}

/** Stands beside a label and never replaces one, so it is hidden from assistive technology. */
export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg
      className={styles.icon}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      data-icon={name}
    >
      <path d={SHAPE[name]} />
    </svg>
  )
}

/** An icon with its label. A label that wraps stays clear of the icon. */
export function IconLabel({
  name,
  size = 14,
  children,
}: {
  name: IconName
  size?: number
  children: ReactNode
}) {
  return (
    <span className={styles.labelled}>
      <Icon name={name} size={size} />
      <span>{children}</span>
    </span>
  )
}
