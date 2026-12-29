import type { StateSpan } from '@weld/contracts'
import { describe, expect, it } from 'vitest'

import { downsampleMinMax, evaluateWeld, type EvaluateInput, type Sample } from '../src/index.ts'
import { record, sample, WINDOWS } from './helpers.ts'

/** mulberry32: a small seeded generator, so a failure reproduces from its seed. */
function generator(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let x = Math.imul(state ^ (state >>> 15), 1 | state)
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
}

const SEEDS = Array.from({ length: 200 }, (_, i) => i + 1)

function pick<T>(random: () => number, items: readonly [T, ...T[]]): T {
  return items[Math.floor(random() * items.length)] ?? items[0]
}

/** A record with deviations, losses, state changes, jitter and conflicts, some against a timeline. */
function randomRecord(random: () => number): EvaluateInput {
  const samples: Sample[] = []
  let current = 200
  let state: Sample['state'] = 'steady'
  for (let tMs = 0; tMs <= 3000; tMs += 50) {
    if (random() < 0.15) current = pick(random, [200, 180, 220, 230, 150, 300])
    if (random() < 0.05) state = pick(random, ['steady', 'tack', 'gap', null])
    if (random() < 0.05) continue
    const jittered = tMs + Math.floor(random() * 20) - 10
    samples.push(sample(jittered, { current: random() < 0.03 ? null : current, state }))
    if (random() < 0.01) samples.push(sample(tMs, { current: current + 1, state }))
  }
  const windows = random() < 0.3 ? WINDOWS.filter((w) => w.state !== 'gap') : WINDOWS
  const steady: StateSpan = { state: 'steady', startMs: 0, endMs: 3000 }
  return record({ samples, windows, stateSpans: random() < 0.3 ? [steady] : null })
}

function shuffled<T>(random: () => number, items: readonly T[]): T[] {
  return items
    .map((item) => ({ item, key: random() }))
    .sort((a, b) => a.key - b.key)
    .map(({ item }) => item)
}

describe('evaluateWeld properties', () => {
  it('generates records with every status', () => {
    const statuses = new Set(SEEDS.map((seed) => evaluateWeld(randomRecord(generator(seed))).status))
    expect(statuses.size).toBe(3)
  })

  it('AC2.5 shuffling the samples never changes the result', () => {
    for (const seed of SEEDS) {
      const random = generator(seed)
      const input = randomRecord(random)
      const other = { ...input, samples: shuffled(random, input.samples) }
      expect(evaluateWeld(other), `seed ${seed}`).toEqual(evaluateWeld(input))
    }
  })

  it('AC2.5 repeating every sample never changes the result', () => {
    for (const seed of SEEDS) {
      const input = randomRecord(generator(seed))
      const other = { ...input, samples: [...input.samples, ...input.samples] }
      expect(evaluateWeld(other), `seed ${seed}`).toEqual(evaluateWeld(input))
    }
  })

  it('AC2.2 readings added inside the excluded zones never change the result', () => {
    for (const seed of SEEDS) {
      const random = generator(seed)
      const input = randomRecord(random)
      // Anything that rounds to a tick below 500 ms or above 2700 ms.
      const excluded = Array.from({ length: 30 }, () => {
        const tMs = random() < 0.5 ? Math.floor(random() * 475) : 2725 + Math.floor(random() * 300)
        return sample(tMs, {
          current: 999,
          state: pick(random, ['steady', 'tack', 'gap']),
        })
      })
      const other = { ...input, samples: [...input.samples, ...excluded] }
      expect(evaluateWeld(other), `seed ${seed}`).toEqual(evaluateWeld(input))
    }
  })
})

describe('downsampleMinMax', () => {
  it('AC3.2 a one-sample spike is the max of some bucket at every bucket count', () => {
    for (const seed of SEEDS) {
      const random = generator(seed)
      const length = 1 + Math.floor(random() * 500)
      const t = Array.from({ length }, (_, i) => i * 50)
      const values: (number | null)[] = t.map(() => (random() < 0.1 ? null : random()))
      values[Math.floor(random() * length)] = 1000
      for (const buckets of [1, 2, 3, 7, 64, length - 1, length, length + 1]) {
        if (buckets < 1) continue
        const series = downsampleMinMax(t, values, buckets)
        expect(series.max, `seed ${seed}, buckets ${buckets}`).toContain(1000)
        expect(series.t.length).toBeLessThanOrEqual(buckets)
        expect(series.min).toHaveLength(series.t.length)
        expect(series.max).toHaveLength(series.t.length)
      }
    }
  })

  it('AC3.2 a downward spike is the min of its bucket', () => {
    const series = downsampleMinMax([0, 10, 20, 30, 40], [5, 5, -9, 5, 5], 2)
    expect(series).toEqual({ t: [0, 20], min: [5, -9], max: [5, 5] })
  })

  it('AC3.2 a series that fits comes back unchanged and is a copy', () => {
    const t = [0, 50, 100]
    const values = [1, null, 3]
    const series = downsampleMinMax(t, values, 3)
    expect(series).toEqual({ t, min: values, max: values })
    expect(series.t).not.toBe(t)
  })

  it('AC3.2 a bucket without a reading stays null so the gap is visible', () => {
    const series = downsampleMinMax([0, 10, 20, 90, 100], [1, 2, null, 3, 4], 4)
    expect(series).toEqual({
      t: [0, 25, 50, 75],
      min: [1, null, null, 3],
      max: [2, null, null, 4],
    })
  })

  it('AC3.2 a sample on a bucket boundary belongs to the later bucket', () => {
    const series = downsampleMinMax([0, 50, 100], [1, 2, Number.POSITIVE_INFINITY], 2)
    expect(series).toEqual({ t: [0, 50], min: [1, 2], max: [1, 2] })
  })

  it('AC3.2 samples at one instant become one point', () => {
    expect(downsampleMinMax([5, 5, 5], [1, 9, 2], 2)).toEqual({
      t: [5],
      min: [1],
      max: [9],
    })
  })

  it('returns an empty series for empty input and rejects zero buckets otherwise', () => {
    expect(downsampleMinMax([], [], 10)).toEqual({ t: [], min: [], max: [] })
    expect(downsampleMinMax([], [], 0)).toEqual({ t: [], min: [], max: [] })
    expect(() => downsampleMinMax([0], [1], 0)).toThrow(RangeError)
  })
})
