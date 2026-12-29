import type { MinMaxSeries } from './index.ts'

/**
 * Min/max decimation. `t` must be in ascending order.
 *
 * Choices beyond the definition:
 * - every bucket is returned, also an empty one, so the result has exactly `buckets` points and a gap in
 *   time stays a gap;
 * - a sample on the boundary of two buckets belongs to the later one, and the last sample to the last;
 * - when all samples share one instant there is no time to slice, and one point is returned;
 * - a value that is not a finite number is treated as null.
 */
export function minMaxBuckets(
  t: readonly number[],
  values: readonly (number | null)[],
  buckets: number,
): MinMaxSeries {
  if (t.length <= buckets) {
    const unchanged = t.map((_, index) => values[index] ?? null)
    return { t: [...t], min: unchanged, max: [...unchanged] }
  }
  if (!(buckets >= 1)) {
    throw new RangeError('buckets must be at least 1')
  }
  const first = t[0] ?? 0
  const span = (t[t.length - 1] ?? first) - first
  const count = span > 0 ? Math.floor(buckets) : 1

  const starts = Array.from({ length: count }, (_, bucket) => first + (bucket * span) / count)
  const min = new Array<number | null>(count).fill(null)
  const max = new Array<number | null>(count).fill(null)

  t.forEach((time, index) => {
    const value = values[index] ?? null
    if (value === null || !Number.isFinite(value)) {
      return
    }
    const slice = span > 0 ? Math.floor(((time - first) * count) / span) : 0
    const bucket = Math.min(slice, count - 1)
    min[bucket] = Math.min(min[bucket] ?? value, value)
    max[bucket] = Math.max(max[bucket] ?? value, value)
  })

  return { t: starts, min, max }
}
