import { describe, expect, it } from 'vitest'
import { DEFAULT_RULE, evaluateWeld, findDrift, type MarginDay, type Sample } from '../src/index.ts'

/** 28 days up to the newest one, with the margin a day has. */
const days = (marginOn: (day: number) => number, welds = 40): MarginDay[] =>
  Array.from({ length: 28 }, (_, index) => ({ day: index - 27, marginPct: marginOn(index - 27), welds }))

/** Goes up and down by one point from day to day, so that no line fits exactly. */
const scatter = (day: number) => (day % 2 === 0 ? 1 : -1)

describe('early warning', () => {
  it('AC18.1 names a margin that shrinks steadily, with the days left at this pace', () => {
    const drift = findDrift(days((day) => 10 - day))
    expect(drift?.marginBeforePct).toBeCloseTo(23)
    expect(drift?.marginPct).toBeCloseTo(10)
    expect(drift?.daysLeft).toEqual({ from: 10, to: 10 })
  })

  it('AC18.1 gives a range when the last week is faster than the two weeks before', () => {
    const drift = findDrift(days((day) => (day < -6 ? 30 : 30 - 2.5 * (day + 7))))
    expect(drift?.daysLeft.from).toBeLessThan(drift?.daysLeft.to ?? 0)
  })

  it.each([
    ['level margins', days(() => 30)],
    ['margins that only scatter', days((day) => 30 + 4 * scatter(day))],
    ['margins that grow', days((day) => 30 + day)],
    ['a drift too small to matter', days((day) => 30 - 0.3 * day)],
    ['a drift that has stopped', days((day) => (day < -6 ? 14 - (day + 7) : 14 + 0.1 * day))],
    ['a limit too far away', days((day) => 80 - day)],
    ['days with too few welds', days((day) => 10 - day, 9)],
    ['too few days', days((day) => 10 - day).slice(-9)],
    ['no welds at all', []],
  ])('AC18.1 names nothing for %s', (_name, given) => {
    expect(findDrift(given)).toBeNull()
  })
})

/** Window 0 to 100 and a record of 3 s, so a margin reads like the distance to the limit. */
function marginsOf(valueAt: (tick: number) => number | null) {
  const samples = Array.from({ length: 60 }, (_, tick): Sample => ({
    tMs: tick * 50,
    current: valueAt(tick),
    voltage: null,
    wireFeedSpeed: null,
    travelSpeed: null,
    state: null,
  }))
  return evaluateWeld({
    durationMs: 3000,
    sampleIntervalMs: 50,
    samples,
    windows: [{ state: 'steady', parameter: 'current', min: 0, max: 100 }],
    measured: ['current'],
    hasStateTimeline: false,
    rule: DEFAULT_RULE,
  }).margins
}

describe('margin of a signal', () => {
  it('AC18.1 is the distance to both limits at the level the signal held', () => {
    const margins = marginsOf(() => 40)
    expect(margins.map((margin) => margin.parameter)).toEqual(['current'])
    expect(margins[0]?.abovePct).toBeCloseTo(60)
    expect(margins[0]?.belowPct).toBeCloseTo(40)
  })

  it('AC18.1 ignores a dip shorter than an excursion and counts one as long', () => {
    // 200 ms are five readings 50 ms apart (D8).
    const dip = (length: number) => marginsOf((tick) => (tick >= 20 && tick < 20 + length ? 10 : 40))[0]
    expect(dip(4)?.belowPct).toBeCloseTo(40)
    expect(dip(5)?.belowPct).toBeCloseTo(10)
  })

  it('AC18.1 is not given for a signal that was out of window or not verifiable', () => {
    expect(marginsOf((tick) => (tick >= 20 && tick < 30 ? -5 : 40))).toEqual([])
    expect(marginsOf((tick) => (tick >= 20 && tick < 30 ? null : 40))).toEqual([])
  })
})
