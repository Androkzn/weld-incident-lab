/** Formatting shared by every screen, so the same quantity always reads the same way. */

const pad = (value: number): string => String(value).padStart(2, '0')

/** 350 -> "350 ms", 2200 -> "2.2 s", 65000 -> "1 min 05 s". */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`
  const totalSeconds = Math.round(ms / 1000)
  return `${Math.floor(totalSeconds / 60)} min ${pad(totalSeconds % 60)} s`
}

/** Position on the weld clock: 11100 -> "0:11.1". */
export function formatClock(ms: number): string {
  const safe = Math.max(0, ms)
  const minutes = Math.floor(safe / 60_000)
  const seconds = Math.floor((safe % 60_000) / 1000)
  const tenths = Math.floor((safe % 1000) / 100)
  return `${minutes}:${pad(seconds)}.${tenths}`
}

/** A moment in the given time zone: "2026-12-28 14:05". Get the zone from useTimeZone(). */
export function formatDateTime(iso: string, timeZone: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')} ${part('hour')}:${part('minute')}`
}

/** 12.345 -> "12.3 %", 0 -> "0 %", 0.04 -> "< 0.1 %". */
export function formatPercent(value: number): string {
  if (value > 0 && value < 0.1) return '< 0.1 %'
  return `${Number(value.toFixed(1))} %`
}

/** A figure to take in at a glance: 22976668 -> "23 million", 1991050 -> "2 million", 30000 -> "30,000". */
export function formatLarge(value: number): string {
  if (value < 1_000_000) return formatCount(value)
  const millions = value / 1_000_000
  return `${Number(millions.toFixed(millions < 10 ? 1 : 0))} million`
}

/** Thousands separator that does not depend on the browser locale: 21400000 -> "21,400,000". */
export function formatCount(value: number): string {
  return Math.round(value)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}
