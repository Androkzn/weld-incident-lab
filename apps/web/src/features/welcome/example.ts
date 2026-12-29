/**
 * Weld W-990001 of the showcase data, 8.5 to 15.5 s: its current, and the limits of its procedure. The
 * clip beside it shows the same seconds, so one position fits both.
 */
export const EXAMPLE = {
  weldNo: 'W-990001',
  unit: 'A',
  intervalMs: 50,
  durationMs: 7000,
  limits: { min: 210, max: 240 },
  excursion: { startMs: 2600, endMs: 4800 },
  // prettier-ignore
  current: [
    224, 228, 227, 229, 227, 229, 227, 224, 228, 219, 225, 227, 226, 220, 220, 218, 221, 226, 224, 224,
    221, 227, 230, 228, 224, 230, 230, 226, 230, 222, 220, 223, 225, 227, 224, 219, 226, 224, 225, 221,
    220, 223, 228, 231, 230, 227, 229, 233, 231, 226, 221, 215, 205, 197, 188, 184, 185, 188, 187, 188,
    184, 187, 191, 193, 190, 188, 192, 194, 187, 186, 187, 187, 186, 186, 184, 180, 181, 184, 188, 187,
    186, 184, 185, 193, 190, 184, 191, 188, 192, 192, 187, 185, 192, 191, 195, 202, 207, 216, 223, 220,
    221, 223, 229, 224, 223, 221, 223, 233, 229, 227, 222, 228, 230, 230, 222, 224, 221, 227, 226, 219,
    221, 225, 226, 224, 223, 227, 227, 232, 234, 230, 224, 229, 229, 226, 223, 220, 220, 219, 224, 223,
    220,
  ],
} as const

export type Phase = 'inside' | 'below' | 'flagged'

/** What the check knows at a position: nothing yet, a value outside, or a finished excursion. */
export function phaseAt(positionMs: number): Phase {
  if (positionMs < EXAMPLE.excursion.startMs) return 'inside'
  return positionMs <= EXAMPLE.excursion.endMs ? 'below' : 'flagged'
}

export function currentAt(positionMs: number): number {
  const last = EXAMPLE.current.length - 1
  const index = Math.min(last, Math.max(0, Math.round(positionMs / EXAMPLE.intervalMs)))
  return EXAMPLE.current[index] ?? 0
}
