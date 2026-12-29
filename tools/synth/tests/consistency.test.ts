import { isDeepStrictEqual } from 'node:util'
import { DEFAULT_RULE, evaluateWeld } from '@weld/core'
import { describe, expect, it } from 'vitest'
import { SHOWCASE, generateWelds, referenceData, toEvaluateInput } from '../src/index.ts'
import type { GeneratedWeld } from '../src/index.ts'

const NOW = new Date('2026-12-28T00:00:00Z')
const reference = referenceData()

const inputOf = (weld: GeneratedWeld, merged: boolean) =>
  toEvaluateInput(
    weld,
    reference,
    merged ? [...weld.samples, ...weld.lateSamples] : weld.samples,
    DEFAULT_RULE,
  )
const evaluate = (weld: GeneratedWeld, merged: boolean) => evaluateWeld(inputOf(weld, merged))
const ciRecords = (seed: number) => [...generateWelds({ profile: 'ci', seed, now: NOW })]
/** Records as long as real ones. */
const devSlice = [...generateWelds({ profile: 'dev', seed: 2026, now: NOW, range: { from: 0, to: 3000 } })]

describe('the evaluator reaches the status the generator intends', () => {
  for (const seed of [2026, 1, 424242]) {
    it(`for every ci record, seed ${seed}`, () => {
      const mismatches = ciRecords(seed).flatMap((weld) => {
        const atClose = evaluate(weld, false).status
        const final = evaluate(weld, true).status
        return atClose === weld.expectedStatusAtClose && final === weld.expectedStatus
          ? []
          : [{ index: weld.index, scenario: weld.scenario, atClose, final }]
      })
      expect(mismatches).toEqual([])
    })
  }

  it('for a slice of long dev records', () => {
    const mismatches = devSlice
      .filter((weld) => evaluate(weld, false).status !== weld.expectedStatusAtClose)
      .map((weld) => ({ index: weld.index, scenario: weld.scenario }))
    expect(mismatches).toEqual([])
  })

  it('AC2.16 no generated record contradicts its timeline, so the rule changes no result', () => {
    const declared = [...[2026, 1, 424242].flatMap(ciRecords), ...devSlice].filter((weld) => weld.stateSpans)
    expect(declared.length).toBeGreaterThan(1000)
    const changed = declared.filter((weld) =>
      (weld.lateSamples.length > 0 ? [false, true] : [false]).some((merged) => {
        const input = inputOf(weld, merged)
        return !isDeepStrictEqual(evaluateWeld(input), evaluateWeld({ ...input, stateSpans: null }))
      }),
    )
    expect(changed.map((weld) => weld.weldNo)).toEqual([])
  })

  it('AC2.16 a tack crossing whose samples all claim steady is never verified', () => {
    const stuck = devSlice
      .filter((weld) => weld.scenario === 'adaptive_switch')
      .map((weld) => {
        const { samples, ...input } = inputOf(weld, false)
        return evaluateWeld({ ...input, samples: samples.map((s) => ({ ...s, state: 'steady' })) }).status
      })
    expect(stuck.length).toBeGreaterThan(100)
    expect(new Set(stuck)).toEqual(new Set(['not_verifiable']))
  })

  it('AC1.1 the base showcase record heads its tenant queue', () => {
    const rank = { out_of_window: 2, not_verifiable: 1, in_window: 0 }
    const queue = ciRecords(2026)
      .filter((weld) => weld.tenant === 'northline')
      .map((weld) => ({ weld, result: evaluate(weld, true) }))
      .sort(
        (a, b) =>
          rank[b.result.status] - rank[a.result.status] ||
          b.result.longestExcursionMs - a.result.longestExcursionMs ||
          b.weld.startedAt.getTime() - a.weld.startedAt.getTime(),
      )
    expect(queue[0]?.weld.weldNo).toBe(SHOWCASE[0]?.weldNo)
    expect(queue[0]?.result.longestExcursionMs).toBe(2200)
  })
})
