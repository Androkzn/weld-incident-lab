import { isDeepStrictEqual } from 'node:util'
import type { Parameter } from '@weld/contracts'
import { DEFAULT_RULE, evaluateWeld, findDrift, type Drift, type Evaluation } from '@weld/core'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  generateWelds,
  isWorn,
  PROFILE_PLAN,
  referenceData,
  toEvaluateInput,
  type GeneratedWeld,
} from '../src/index.ts'

const NOW = new Date('2026-12-29T00:00:00Z')
const DAY_MS = 86_400_000
const { welds, days } = PROFILE_PLAN.full
const reference = referenceData()

const evaluate = (weld: GeneratedWeld, samples: GeneratedWeld['samples']): Evaluation =>
  evaluateWeld(toEvaluateInput(weld, reference, samples, DEFAULT_RULE))
const latest = (weld: GeneratedWeld): Evaluation => evaluate(weld, [...weld.samples, ...weld.lateSamples])

function lastDays(count: number, wear: boolean): GeneratedWeld[] {
  const range = { from: Math.floor(welds * (1 - count / days)), to: welds }
  return [...generateWelds({ profile: 'full', seed: 2026, now: NOW, range, wear })]
}

type Series = { cell: string; parameter: Parameter; limit: 'upper' | 'lower'; days: Map<number, number[]> }

/** The margins of every cell, signal and limit by UTC day, 0 being the newest. */
function marginsByDay(records: readonly GeneratedWeld[]): Series[] {
  const found = new Map<string, Series>()
  for (const weld of records) {
    const day = -Math.floor((NOW.getTime() - 1 - weld.startedAt.getTime()) / DAY_MS)
    for (const { parameter, abovePct, belowPct } of latest(weld).margins) {
      for (const [limit, margin] of [['upper', abovePct] as const, ['lower', belowPct] as const]) {
        const cell = `${weld.tenant} ${weld.cell}`
        const key = `${cell} ${parameter} ${limit}`
        const series = found.get(key) ?? { cell, parameter, limit, days: new Map<number, number[]>() }
        found.set(key, series)
        series.days.set(day, [...(series.days.get(day) ?? []), margin])
      }
    }
  }
  return [...found.values()]
}

/** What nine in ten had at least, interpolated like percentile_cont in PostgreSQL. */
function lowestTenth(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const position = (sorted.length - 1) * 0.1
  const below = sorted[Math.floor(position)] ?? Number.NaN
  const above = sorted[Math.ceil(position)] ?? Number.NaN
  return below + (above - below) * (position % 1)
}

function warnings(records: readonly GeneratedWeld[]): { name: string; drift: Drift }[] {
  return marginsByDay(records).flatMap((series) => {
    const drift = findDrift(
      [...series.days].map(([day, values]) => ({
        day,
        marginPct: lowestTenth(values),
        welds: values.length,
      })),
    )
    return drift ? [{ name: `${series.cell} ${series.parameter} ${series.limit}`, drift }] : []
  })
}

describe('the wear planted in the generated data', () => {
  let records: GeneratedWeld[]
  let unworn: GeneratedWeld[]

  beforeAll(() => {
    records = lastDays(28, true)
    unworn = lastDays(28, false)
  }, 120_000)

  it('AC18.4 the rule finds the current of cell C-01 and names nothing else, in either shop', () => {
    const found = warnings(records)
    expect(found.map(({ name }) => name)).toEqual(['northline C-01 current lower'])
    const daysLeft = found[0]?.drift.daysLeft
    // About 20 points are left and about one is lost a day. Less cannot be left while no reading crosses.
    expect(daysLeft?.from).toBeGreaterThanOrEqual(15)
    expect(daysLeft?.to).toBeLessThanOrEqual(30)
  }, 120_000)

  it('AC18.4 without the wear the rule finds nothing', () => {
    expect(warnings(unworn)).toEqual([])
  }, 120_000)

  it('AC18.4 no result changes: status, checks and excursions of every worn weld are those without wear', () => {
    let worn = 0
    const different: string[] = []
    for (const [position, weld] of records.entries()) {
      const before = unworn[position]
      if (!before) throw new Error('The two lists differ in length')
      if (!isWorn('full', weld)) {
        if (!isDeepStrictEqual(weld, before)) different.push(weld.weldNo)
        continue
      }
      worn += 1
      const { samples, lateSamples, ...record } = weld
      const { samples: samplesBefore, lateSamples: lateBefore, ...recordBefore } = before
      const pairs = [
        [record, recordBefore],
        [
          { ...evaluate(weld, samples), margins: [] },
          { ...evaluate(before, samplesBefore), margins: [] },
        ],
        [
          { ...latest(weld), margins: [] },
          { ...latest(before), margins: [] },
        ],
      ]
      if (pairs.some(([a, b]) => !isDeepStrictEqual(a, b))) different.push(weld.weldNo)
      // Only the current moved.
      const others = (list: GeneratedWeld['samples']) =>
        list.map((reading) => ({ ...reading, current: null }))
      if (
        !isDeepStrictEqual(others([...samples, ...lateSamples]), others([...samplesBefore, ...lateBefore]))
      ) {
        different.push(weld.weldNo)
      }
    }
    expect(different).toEqual([])
    expect(worn).toBeGreaterThan(900)
  }, 120_000)

  it('AC18.4 the index decides which records are worn and how far, never the reference instant', () => {
    const range = { from: welds - 3000, to: welds }
    const readings = (now: Date) =>
      [...generateWelds({ profile: 'full', seed: 2026, now, range })].map((weld) => weld.samples)
    expect(readings(new Date('2027-03-01T00:00:00Z'))).toEqual(readings(NOW))
  }, 60_000)
})
