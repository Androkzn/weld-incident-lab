import { Parameter, type StateSpan } from '@weld/contracts'
import { describe, expect, it } from 'vitest'

import { canonicalSamples, DEFAULT_RULE, evaluateWeld, type Rule } from '../src/index.ts'
import { add, checkOf, disturb, drop, DURATION, record, sample, WINDOWS } from './helpers.ts'

const HIGH = { current: 230 }
/** Inside the tack windows and outside the steady ones. */
const TACK = { state: 'tack', current: 300, voltage: 124, wireFeedSpeed: 108, travelSpeed: 106 } as const

function rule(thresholds: Partial<Rule['thresholds']>): Rule {
  return {
    version: 'test',
    thresholds: { ...DEFAULT_RULE.thresholds, ...thresholds },
  }
}

describe('clean record', () => {
  it('is in window with full scope and complete counters', () => {
    const result = evaluateWeld(record())
    expect(result).toMatchObject({
      status: 'in_window',
      scope: 'full',
      longestExcursionMs: 0,
    })
    expect(result.excursions).toEqual([])
    expect(result.checks.map((c) => c.parameter)).toEqual(Parameter.options)
    expect(result.checks[0]).toEqual({
      parameter: 'current',
      status: 'in_window',
      reason: null,
      coveragePct: 100,
      outsidePct: 0,
      ticksExpected: 45,
      ticksValid: 45,
      conflictCount: 0,
      longestGapMs: 0,
      excursionCount: 0,
      longestExcursionMs: 0,
      worstDeviationPct: null,
    })
  })
})

describe('excursions', () => {
  it('AC2.1 a run of exactly minExcursionMs is out of window', () => {
    const result = evaluateWeld(disturb(record(), 1000, 5, HIGH))
    expect(result.status).toBe('out_of_window')
    expect(result.longestExcursionMs).toBe(200)
    expect(result.excursions).toEqual([
      {
        parameter: 'current',
        state: 'steady',
        startMs: 1000,
        endMs: 1200,
        direction: 'above',
        extreme: 230,
        limit: 220,
      },
    ])
    expect(result.checks[0]).toMatchObject({
      status: 'out_of_window',
      reason: null,
      excursionCount: 1,
      longestExcursionMs: 200,
      worstDeviationPct: 25,
    })
  })

  it('AC2.1 a run one tick shorter is not an excursion', () => {
    const input = disturb(record(), 1000, 4, HIGH)
    expect(evaluateWeld(input).status).toBe('in_window')
    expect(checkOf(input)).toMatchObject({
      excursionCount: 0,
      worstDeviationPct: null,
    })
  })

  it('AC2.1 a reading on either window edge is inside', () => {
    for (const current of [180, 220]) {
      expect(evaluateWeld(disturb(record(), 1000, 10, { current })).status).toBe('in_window')
    }
    for (const current of [179.9, 220.1]) {
      expect(evaluateWeld(disturb(record(), 1000, 10, { current })).status).toBe('out_of_window')
    }
  })

  it('AC2.1 an inside reading ends the run', () => {
    const input = disturb(disturb(record(), 1000, 9, HIGH), 1200, 1, {
      current: 200,
    })
    expect(evaluateWeld(input).excursions).toEqual([])
  })

  it('AC2.1 one run crossing from above to below is reported by its worst reading', () => {
    const input = disturb(disturb(record(), 1000, 3, HIGH), 1150, 2, {
      current: 150,
    })
    expect(evaluateWeld(input).excursions).toEqual([
      expect.objectContaining({
        startMs: 1000,
        endMs: 1200,
        direction: 'below',
        extreme: 150,
        limit: 180,
      }),
    ])
    expect(checkOf(input).worstDeviationPct).toBe(75)
  })

  it('AC2.1 counts several excursions, keeps the longest and sorts by start then parameter', () => {
    let input = disturb(record(), 2000, 5, HIGH)
    input = disturb(input, 1000, 7, HIGH)
    input = disturb(input, 2000, 5, { current: 230, voltage: 30 })
    const result = evaluateWeld(input)
    expect(result.excursions.map((e) => [e.startMs, e.parameter])).toEqual([
      [1000, 'current'],
      [2000, 'current'],
      [2000, 'voltage'],
    ])
    expect(result.longestExcursionMs).toBe(300)
    expect(checkOf(input)).toMatchObject({
      excursionCount: 2,
      longestExcursionMs: 300,
    })
  })

  it('AC2.2 readings in the start and end exclusions never create an excursion', () => {
    let input = disturb(record(), 0, 10, HIGH) // 0..450
    input = disturb(input, 2750, 6, HIGH) // 2750..3000
    expect(evaluateWeld(input).status).toBe('in_window')
  })

  it('AC2.2 the first and last evaluated ticks are included', () => {
    const atStart = evaluateWeld(disturb(record(), 500, 5, HIGH))
    expect(atStart.excursions).toEqual([expect.objectContaining({ startMs: 500, endMs: 700 })])
    const atEnd = evaluateWeld(disturb(record(), 2500, 5, HIGH))
    expect(atEnd.excursions).toEqual([expect.objectContaining({ startMs: 2500, endMs: 2700 })])
    expect(evaluateWeld(disturb(record(), 300, 8, HIGH)).excursions).toEqual([]) // 300..650: 4 ticks count
    expect(evaluateWeld(disturb(record(), 2550, 8, HIGH)).excursions).toEqual([]) // 2550..2900
  })

  it('AC2.2 exclusions that are not multiples of the interval keep only the ticks inside', () => {
    const input = record({
      rule: rule({ arcStartExcludeMs: 501, arcEndExcludeMs: 301 }),
    })
    expect(checkOf(input).ticksExpected).toBe(43) // 550..2650
  })

  it('AC2.3 tack and gap samples are compared with their own window', () => {
    const tackValue = disturb(record(), 1000, 10, {
      state: 'tack',
      current: 300,
    })
    const inState = disturb(tackValue, 1000, 10, {
      voltage: 124,
      wireFeedSpeed: 108,
      travelSpeed: 106,
    })
    expect(evaluateWeld(inState).status).toBe('in_window')

    const steadyValue = disturb(record(), 1000, 10, { state: 'gap' })
    expect(evaluateWeld(steadyValue).excursions[0]).toMatchObject({
      state: 'gap',
      direction: 'below',
      limit: 380,
      extreme: 200,
    })
  })

  it('AC2.3 a run continues across a state change and takes the state of its worst reading', () => {
    let input = disturb(record(), 1000, 3, HIGH)
    input = disturb(input, 1150, 2, {
      state: 'tack',
      current: 350,
      voltage: 124,
      wireFeedSpeed: 108,
      travelSpeed: 106,
    })
    expect(evaluateWeld(input).excursions).toEqual([
      {
        parameter: 'current',
        state: 'tack',
        startMs: 1000,
        endMs: 1200,
        direction: 'above',
        extreme: 350,
        limit: 320,
      },
    ])
  })

  it('AC2.3 a source without a state timeline is evaluated as steady', () => {
    const input = disturb(record({ hasStateTimeline: false }), 0, 61, { state: null })
    expect(evaluateWeld(input).status).toBe('in_window')
    expect(evaluateWeld(disturb(input, 1000, 5, HIGH)).excursions[0]?.state).toBe('steady')
  })

  it('AC2.3 the worst deviation is relative to the width of each reading own window', () => {
    const windows = WINDOWS.map((w) =>
      w.state === 'tack' && w.parameter === 'current' ? { ...w, min: 290, max: 300 } : w,
    )
    let input = disturb(record({ windows }), 1000, 3, { current: 240 }) // 20 of 40 = 50 %
    input = disturb(input, 1150, 2, { state: 'tack', current: 310 }) // 10 of 10 = 100 %
    expect(evaluateWeld(input).excursions[0]).toMatchObject({
      extreme: 240,
      state: 'steady',
    })
    expect(checkOf(input).worstDeviationPct).toBe(100)
  })

  it('AC2.3 a window without width gives an excursion with no percentage', () => {
    const windows = WINDOWS.map((w) => (w.parameter === 'current' ? { ...w, min: 200, max: 200 } : w))
    const input = disturb(record({ windows }), 1000, 5, HIGH)
    expect(checkOf(input)).toMatchObject({
      status: 'out_of_window',
      worstDeviationPct: null,
    })
  })
})

describe('not verifiable', () => {
  it('AC2.4 a gap long enough to hide an excursion is not verifiable', () => {
    // A low threshold keeps coverage from being the reason.
    const input = drop(record({ rule: rule({ minCoveragePct: 0 }) }), 1000, 5)
    expect(evaluateWeld(input).status).toBe('not_verifiable')
    expect(checkOf(input)).toMatchObject({
      reason: 'telemetry_gap',
      longestGapMs: 250,
      ticksValid: 40,
    })
  })

  it('AC2.4 a gap one tick shorter is not a telemetry gap', () => {
    const input = drop(record({ rule: rule({ minCoveragePct: 0 }) }), 1000, 4)
    expect(evaluateWeld(input).status).toBe('in_window')
    expect(checkOf(input).longestGapMs).toBe(200)
  })

  it('AC2.4 null readings are a gap for that parameter only', () => {
    const input = disturb(record(), 1000, 5, { current: null })
    expect(checkOf(input).reason).toBe('telemetry_gap')
    expect(checkOf(input, 'voltage').status).toBe('in_window')
  })

  it('AC2.4 a value that is not finite is not a reading', () => {
    const input = disturb(record(), 1000, 5, { current: Number.NaN })
    expect(checkOf(input).reason).toBe('telemetry_gap')
  })

  it('AC2.4 an empty record is a telemetry gap', () => {
    const result = evaluateWeld(record({ samples: [] }))
    expect(result.status).toBe('not_verifiable')
    expect(result.checks[0]).toMatchObject({
      reason: 'telemetry_gap',
      coveragePct: 0,
      ticksValid: 0,
      longestGapMs: 2250,
    })
  })

  it('AC2.4 coverage exactly at minCoveragePct is enough and just under is not', () => {
    // 1250..2200 gives 20 expected ticks, so one lost tick is exactly 95 %.
    const clean = record({
      durationMs: 2500,
      rule: rule({ arcStartExcludeMs: 1250 }),
    })
    const atLimit = drop(clean, 1500, 1)
    expect(checkOf(atLimit)).toMatchObject({
      status: 'in_window',
      coveragePct: 95,
    })
    const under = drop(atLimit, 1700, 1)
    expect(checkOf(under)).toMatchObject({
      reason: 'insufficient_coverage',
      coveragePct: 90,
    })
    const stricter = {
      ...atLimit,
      rule: rule({ arcStartExcludeMs: 1250, minCoveragePct: 95.01 }),
    }
    expect(checkOf(stricter).reason).toBe('insufficient_coverage')
  })

  it('AC2.4 a record shorter than the exclusions has no expected ticks', () => {
    for (const durationMs of [0, 600, 799]) {
      expect(checkOf(record({ durationMs }))).toMatchObject({
        reason: 'insufficient_coverage',
        ticksExpected: 0,
        coveragePct: 0,
      })
    }
    expect(checkOf(record({ durationMs: 800 }))).toMatchObject({
      status: 'in_window',
      ticksExpected: 1,
    })
  })

  it('AC2.5 a conflicting tick is not verifiable', () => {
    const input = add(record(), sample(1000, { current: 201 }))
    expect(evaluateWeld(input).status).toBe('not_verifiable')
    expect(checkOf(input)).toMatchObject({
      reason: 'conflicting_samples',
      conflictCount: 1,
      ticksValid: 44,
      longestGapMs: 50,
    })
    expect(checkOf(input, 'voltage')).toMatchObject({
      status: 'in_window',
      conflictCount: 0,
    })
  })

  it('AC2.5 identical readings and nulls in one tick are not a conflict', () => {
    const input = add(record(), sample(1000), sample(1000, { current: null }), sample(1020))
    expect(checkOf(input)).toMatchObject({
      status: 'in_window',
      conflictCount: 0,
    })
  })

  it('AC2.5 samples map to the nearest tick and a half rounds up', () => {
    const other = { current: 201 }
    const conflictAt = (tMs: number) =>
      evaluateWeld(add(record(), sample(tMs, other), sample(tMs))).checks[0]?.conflictCount
    expect(conflictAt(2724)).toBe(1) // tick 2700, the last expected one
    expect(conflictAt(2725)).toBe(0) // tick 2750, excluded
    expect(conflictAt(475)).toBe(1) // tick 500, the first expected one
    expect(conflictAt(474)).toBe(0) // tick 450, excluded
  })

  it('AC2.5 two states in one tick discard it for every parameter', () => {
    const input = add(record(), sample(1000, { state: 'tack' }))
    for (const parameter of Parameter.options) {
      expect(checkOf(input, parameter)).toMatchObject({
        reason: 'conflicting_samples',
        conflictCount: 1,
        ticksValid: 44,
      })
    }
  })

  it('AC2.5 a conflict ends an excursion run', () => {
    const input = add(disturb(record({ durationMs: 10_000 }), 1000, 9, HIGH), sample(1200, { current: 231 }))
    expect(evaluateWeld(input).excursions).toEqual([])
    expect(checkOf(input).reason).toBe('conflicting_samples')
  })

  it('AC2.6 a state without a window is not verifiable', () => {
    const windows = WINDOWS.filter((w) => !(w.state === 'tack' && w.parameter === 'current'))
    const input = disturb(record({ windows }), 1000, 1, { state: 'tack' })
    expect(checkOf(input).reason).toBe('no_window_defined')
    expect(checkOf(record({ windows })).status).toBe('in_window')
  })

  it('AC2.6 a state without a window counts even when the reading is missing', () => {
    const windows = WINDOWS.filter((w) => w.state !== 'gap')
    const input = disturb(record({ windows }), 1000, 1, {
      state: 'gap',
      current: null,
    })
    expect(checkOf(input).reason).toBe('no_window_defined')
  })

  it('AC2.6 with no windows at all nothing can be verified', () => {
    const result = evaluateWeld(record({ windows: [] }))
    expect(result.status).toBe('not_verifiable')
    expect(result.checks.map((c) => c.reason)).toEqual(Parameter.options.map(() => 'no_window_defined'))
  })

  it('AC2.6 a tick without a window ends an excursion run', () => {
    const windows = WINDOWS.filter((w) => w.state !== 'gap')
    const input = disturb(disturb(record({ windows, durationMs: 10_000 }), 1000, 9, HIGH), 1200, 1, {
      state: 'gap',
    })
    expect(evaluateWeld(input).excursions).toEqual([])
    expect(checkOf(input).reason).toBe('no_window_defined')
  })

  it('AC2.6 reasons are reported in priority order', () => {
    const windows = WINDOWS.filter((w) => w.state !== 'tack')
    const gap = drop(record({ windows }), 2000, 10)
    expect(checkOf(gap).reason).toBe('telemetry_gap')
    const conflict = add(gap, sample(1500, { current: 201 }))
    expect(checkOf(conflict).reason).toBe('conflicting_samples')
    const noWindow = disturb(conflict, 1000, 1, { state: 'tack' })
    expect(checkOf(noWindow).reason).toBe('no_window_defined')
  })

  it('AC2.7 an excursion in a record with gaps, conflicts and missing windows is out of window', () => {
    const windows = WINDOWS.filter((w) => w.state !== 'tack')
    let input = disturb(record({ windows }), 600, 5, HIGH)
    input = drop(input, 1500, 10)
    input = add(input, sample(2200, { current: 201 }))
    input = disturb(input, 2500, 1, { state: 'tack' })
    expect(evaluateWeld(input).status).toBe('out_of_window')
    expect(checkOf(input)).toMatchObject({
      status: 'out_of_window',
      reason: null,
      conflictCount: 1,
    })
  })

  it('AC2.10 out-of-window readings joined by unknown ticks are a telemetry gap', () => {
    // high, high, lost, high, high: 200 ms from first to last, never 200 ms observed.
    const input = drop(disturb(record(), 1000, 5, HIGH), 1100, 1)
    expect(evaluateWeld(input).excursions).toEqual([])
    expect(checkOf(input)).toMatchObject({
      reason: 'telemetry_gap',
      coveragePct: (44 * 100) / 45,
    })
  })

  it('AC2.10 a mixed run one tick shorter is in window', () => {
    const input = drop(disturb(record(), 1000, 4, HIGH), 1100, 1)
    expect(evaluateWeld(input).status).toBe('in_window')
  })

  it('AC2.10 a lost tick next to a short deviation completes the hiding run', () => {
    expect(checkOf(drop(disturb(record(), 1000, 4, HIGH), 1200, 1)).reason).toBe('telemetry_gap')
    expect(checkOf(drop(disturb(record(), 1000, 4, HIGH), 950, 1)).reason).toBe('telemetry_gap')
    expect(checkOf(drop(disturb(record(), 1000, 4, HIGH), 1200, 2)).reason).toBe('telemetry_gap')
  })

  it('AC2.10 an inside reading separates the lost tick from the deviation', () => {
    const input = drop(disturb(record(), 1000, 4, HIGH), 1250, 1)
    expect(checkOf(input).status).toBe('in_window')
  })
})

describe('scope', () => {
  it('AC2.8 an unmeasured parameter is not in scope and leaves the status unchanged', () => {
    const measured = ['voltage', 'current'] as const
    const input = disturb(record({ measured }), 1000, 10, { travelSpeed: 99 })
    const result = evaluateWeld(input)
    expect(result).toMatchObject({ status: 'in_window', scope: 'partial' })
    expect(result.excursions).toEqual([])
    expect(result.checks.map((c) => c.status)).toEqual([
      'in_window',
      'in_window',
      'not_in_scope',
      'not_in_scope',
    ])
    expect(result.checks[3]).toEqual({
      parameter: 'travel_speed',
      status: 'not_in_scope',
      reason: null,
      coveragePct: null,
      outsidePct: null,
      ticksExpected: 0,
      ticksValid: 0,
      conflictCount: 0,
      longestGapMs: 0,
      excursionCount: 0,
      longestExcursionMs: 0,
      worstDeviationPct: null,
    })
  })

  it('AC2.8 with nothing measured the weld is not verifiable', () => {
    const result = evaluateWeld(record({ measured: [] }))
    expect(result).toMatchObject({
      status: 'not_verifiable',
      scope: 'partial',
      longestExcursionMs: 0,
    })
  })

  it('AC2.8 the weld status is the worst in-scope status', () => {
    const gap = disturb(record(), 1000, 10, { voltage: null })
    expect(evaluateWeld(gap).status).toBe('not_verifiable')
    expect(evaluateWeld(disturb(gap, 2000, 5, HIGH)).status).toBe('out_of_window')
  })
})

describe('severity', () => {
  const long = record({ durationMs: 10_000 })

  it('AC1.7 a short deep drop is more severe than a long slight drift', () => {
    const drop = evaluateWeld(disturb(long, 2000, 11, { current: 120 }))
    const drift = evaluateWeld(disturb(long, 2000, 61, { current: 178 }))
    expect(drop.longestExcursionMs).toBeLessThan(drift.longestExcursionMs)
    // 11 ticks of 50 ms, 1.5 window widths below; 61 ticks, 0.05 widths below.
    expect(drop.severity).toBe(825)
    expect(drift.severity).toBe(153)
  })

  it('AC1.7 a weld flagged only by its share outside has a severity', () => {
    let input = record()
    for (let fromMs = 600; fromMs < 2600; fromMs += 400) input = disturb(input, fromMs, 2, HIGH)
    const result = evaluateWeld(input)
    expect(result).toMatchObject({ status: 'out_of_window', longestExcursionMs: 0 })
    // 10 ticks of 50 ms, a quarter of the width above.
    expect(result.severity).toBe(125)
  })

  it('AC1.7 is the highest of the parameters, not their sum', () => {
    const current = disturb(long, 2000, 11, { current: 120 })
    const both = disturb(current, 4000, 11, { voltage: 28 })
    expect(evaluateWeld(both).severity).toBe(evaluateWeld(current).severity)
  })

  it('AC1.7 is zero for a weld that is not out of window', () => {
    expect(evaluateWeld(record()).severity).toBe(0)
    expect(evaluateWeld(disturb(record(), 1000, 4, HIGH)).severity).toBe(0)
    expect(evaluateWeld(drop(record(), 1000, 10)).severity).toBe(0)
  })

  it('AC1.7 counts a reading outside a window without width as one width', () => {
    const windows = WINDOWS.map((w) => (w.parameter === 'current' ? { ...w, min: 200, max: 200 } : w))
    expect(evaluateWeld(disturb(record({ windows }), 1000, 5, HIGH)).severity).toBe(250)
  })
})

describe('purity', () => {
  it('AC2.9 the thresholds of the given rule decide the result', () => {
    const input = disturb(record(), 1000, 4, HIGH)
    expect(evaluateWeld(input).status).toBe('in_window')
    expect(evaluateWeld({ ...input, rule: rule({ minExcursionMs: 150 }) }).status).toBe('out_of_window')
  })

  it('does not mutate the input', () => {
    const input = disturb(record(), 1000, 10, HIGH)
    const frozen = structuredClone(input)
    input.samples.forEach(Object.freeze)
    Object.freeze(input.samples)
    evaluateWeld(input)
    expect(input).toEqual(frozen)
  })

  it('rejects a sample interval that is not positive', () => {
    expect(() => evaluateWeld(record({ samples: [], sampleIntervalMs: 0 }))).toThrow(RangeError)
  })
})

describe('deviations that never last long enough', () => {
  /** Outside for `on` ticks, back inside for one, over and over. */
  const flickering = (on: number, ticks: number) =>
    Array.from({ length: ticks }, (_, i) => i)
      .filter((i) => i % (on + 1) !== on)
      .reduce((input, i) => disturb(input, 1000 + i * 50, 1, HIGH), record({ durationMs: 10_000 }))

  it('AC2.11 many short deviations that add up are out of window', () => {
    const input = flickering(4, 100)
    expect(evaluateWeld(input).excursions).toEqual([])
    const check = checkOf(input)
    expect(check.status).toBe('out_of_window')
    expect(check.outsidePct).toBeCloseTo((80 / 185) * 100)
    expect(evaluateWeld(input).maxOutsidePct).toBeCloseTo((80 / 185) * 100)
  })

  it('AC2.11 a share exactly at maxOutsidePct is not out of window', () => {
    // 185 ticks: 9 outside are 4.9 %, 10 are 5.4 %.
    expect(checkOf(flickering(1, 17)).status).toBe('in_window')
    expect(checkOf(flickering(1, 19)).status).toBe('out_of_window')
  })

  it('AC2.11 in a short weld one brief deviation is still not enough', () => {
    const input = disturb(record({ durationMs: 1500 }), 700, 4, HIGH) // 4 of 15 ticks, 150 ms
    expect(checkOf(input).status).toBe('in_window')
  })
})

describe('clocks and timelines', () => {
  it('AC2.12 a sample clock that runs slightly fast is not a conflict', () => {
    const durationMs = 60_000
    const samples = Array.from({ length: 1201 }, (_, i) =>
      sample(Math.round(i * 49.95), { current: 200 + (i % 7) }),
    )
    const result = evaluateWeld(record({ durationMs, samples }))
    expect(result.status).toBe('in_window')
    expect(result.checks.every((check) => check.conflictCount === 0)).toBe(true)
  })

  it('AC2.12 two instants in one tick are judged by the worse one', () => {
    let input = record()
    for (let tMs = 1000; tMs <= 1200; tMs += 50) input = add(input, sample(tMs + 10, HIGH))
    expect(checkOf(input)).toMatchObject({ status: 'out_of_window', longestExcursionMs: 200 })
  })

  it('AC2.13 a state lost by a source that reports states is unknown, not steady', () => {
    expect(evaluateWeld(disturb(record(), 1000, 20, TACK)).status).toBe('in_window')
    const lost = evaluateWeld(disturb(record(), 1000, 20, { ...TACK, state: null }))
    expect(lost.excursions).toEqual([])
    expect(lost.checks[0]?.reason).toBe('telemetry_gap')
  })
})

describe('records that cannot be checked at all', () => {
  it('AC2.14 samples further apart than the shortest excursion are not verifiable', () => {
    const at = (sampleIntervalMs: number) =>
      record({
        durationMs: 60_000,
        sampleIntervalMs,
        samples: Array.from({ length: 60_000 / sampleIntervalMs + 1 }, (_, i) =>
          sample(i * sampleIntervalMs),
        ),
      })
    expect(checkOf(at(200)).status).toBe('in_window')
    expect(checkOf(at(1000)).reason).toBe('sampling_too_slow')
  })

  it('AC2.14 samples after the declared end are not verifiable', () => {
    expect(checkOf(add(record(), sample(3050))).status).toBe('in_window')
    expect(checkOf(add(record(), sample(3100))).reason).toBe('samples_after_end')
  })
})

describe('unverified spans', () => {
  it('AC2.15 every place that cannot be verified is reported, not only the first reason', () => {
    const windows = WINDOWS.filter((w) => w.state !== 'tack')
    let input = drop(record({ windows }), 2000, 10)
    input = add(input, sample(1500, { current: 201 }))
    input = disturb(input, 1000, 2, { state: 'tack' })
    expect(evaluateWeld(input).unverifiedSpans.filter((span) => span.parameter === 'current')).toEqual([
      { parameter: 'current', startMs: 1000, endMs: 1050, reason: 'no_window_defined' },
      { parameter: 'current', startMs: 1500, endMs: 1500, reason: 'conflicting_samples' },
      { parameter: 'current', startMs: 2000, endMs: 2450, reason: 'telemetry_gap' },
    ])
  })

  it('AC2.15 lost samples too few to hide an excursion are not a span', () => {
    expect(evaluateWeld(drop(record(), 2000, 4)).unverifiedSpans).toEqual([])
  })
})

describe('samples against the declared timeline', () => {
  /** A timeline that is steady except for tacks at the given times. */
  const tackAt = (...tacks: [startMs: number, endMs: number][]): StateSpan[] => {
    const edges = [0, ...tacks.flat(), DURATION]
    return edges.slice(1).map((endMs, i) => ({
      state: i % 2 === 0 ? 'steady' : 'tack',
      startMs: edges[i] ?? 0,
      endMs,
    }))
  }
  /** The samples cross a tack from 1000 to 2000 ms, inside its windows. */
  const crossing = disturb(record(), 1000, 20, TACK)

  it('AC2.16 a timeline that runs minExcursionMs early or late changes nothing', () => {
    const result = evaluateWeld(crossing)
    expect(result.status).toBe('in_window')
    for (const shift of [-200, 0, 200]) {
      const stateSpans = tackAt([1000 + shift, 2000 + shift])
      expect(evaluateWeld({ ...crossing, stateSpans }), `${shift} ms`).toEqual(result)
    }
  })

  it('AC2.16 a timeline one tick further off is a conflict for every parameter', () => {
    for (const shift of [-250, 250]) {
      const result = evaluateWeld({ ...crossing, stateSpans: tackAt([1000 + shift, 2000 + shift]) })
      expect(result.status, `${shift} ms`).toBe('not_verifiable')
      for (const check of result.checks) {
        // 200 ms at either end of the tack, five ticks each.
        expect(check).toMatchObject({ reason: 'conflicting_samples', conflictCount: 10 })
      }
    }
  })

  it('AC2.16 samples that miss a declared tack are a conflict for as long as they miss it', () => {
    const stuck = disturb(crossing, 1000, 20, { state: 'steady' })
    expect(evaluateWeld(stuck).status).toBe('out_of_window')
    const result = evaluateWeld({ ...stuck, stateSpans: tackAt([1000, 2000]) })
    expect(result).toMatchObject({ status: 'not_verifiable', excursions: [], maxOutsidePct: 0 })
    expect(result.unverifiedSpans.filter((span) => span.reason === 'conflicting_samples')).toEqual(
      Parameter.options.map((parameter) => ({
        parameter,
        startMs: 1000,
        endMs: 1950,
        reason: 'conflicting_samples',
      })),
    )
  })

  it('AC2.16 short contradictions do not add up, unless nothing between them agrees', () => {
    // 150 ms, one sample that agrees, 150 ms.
    const input = { ...record(), stateSpans: tackAt([1000, 1200], [1250, 1450]) }
    expect(evaluateWeld(input)).toEqual(evaluateWeld(record()))
    for (const lost of [drop(input, 1200, 1), disturb(input, 1200, 1, { state: null })]) {
      expect(checkOf(lost).reason).toBe('conflicting_samples')
    }
  })

  it('AC2.16 a time the timeline leaves out is contradicted by any state', () => {
    const stateSpans = tackAt([1000, 2000]).filter((span) => span.state === 'steady')
    expect(checkOf({ ...crossing, stateSpans })).toMatchObject({
      reason: 'conflicting_samples',
      conflictCount: 20,
    })
  })

  it('AC2.16 without a declared timeline there is nothing to contradict', () => {
    for (const stateSpans of [undefined, null, []]) {
      expect(evaluateWeld({ ...crossing, stateSpans }).status).toBe('in_window')
    }
    const stateSpans = tackAt([1000, 2000])
    expect(evaluateWeld(record({ hasStateTimeline: false, stateSpans })).status).toBe('in_window')
  })

  it('AC2.2 a contradiction inside the exclusions does not count', () => {
    // 650 ms long, of which 500, 550 and 600 are evaluated.
    const input = { ...record(), stateSpans: tackAt([0, 650]) }
    expect(evaluateWeld(input)).toEqual(evaluateWeld(record()))
  })

  it('AC2.7 an excursion beside a contradiction is out of window', () => {
    const input = disturb({ ...record(), stateSpans: tackAt([1000, 2000]) }, 2200, 5, HIGH)
    expect(evaluateWeld(input).status).toBe('out_of_window')
    expect(checkOf(input, 'voltage').reason).toBe('conflicting_samples')
  })
})

describe('canonicalSamples', () => {
  it('AC5.3 gives the same text whatever the order and however often a reading arrived', () => {
    const samples = [sample(0), sample(50, { current: null }), sample(50, { current: 201 })]
    const text = canonicalSamples(samples)
    expect(text).toBe('0,200,24,8,6,steady\n50,,24,8,6,steady\n50,201,24,8,6,steady\n')
    expect(canonicalSamples([...samples, ...samples].reverse())).toBe(text)
  })

  it('AC5.3 gives the same text for a value before and after 32-bit storage', () => {
    const value = 201.34567891
    expect(canonicalSamples([sample(0, { current: value })])).toBe(
      canonicalSamples([sample(0, { current: Math.fround(value) })]),
    )
  })
})
