import { DEFAULT_RULE, evaluateWeld, findPatterns, type FoundPattern, type PatternGroup } from '@weld/core'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  generateWelds,
  PLANTED_BATCH,
  PLANTED_VERSION,
  PROFILE_PLAN,
  referenceData,
  toEvaluateInput,
  type GeneratedWeld,
} from '../src/index.ts'

const NOW = new Date('2026-12-29T00:00:00Z')
const DAY_MS = 86_400_000
const LONGEST_DAYS = 90
const { welds, days } = PROFILE_PLAN.full
const reference = referenceData()

type Counted = { tenant: string; startedAt: number; group: PatternGroup }

function countedAlone(weld: GeneratedWeld): Counted {
  const samples = [...weld.samples, ...weld.lateSamples]
  const { status, checks } = evaluateWeld(toEvaluateInput(weld, reference, samples, DEFAULT_RULE))
  const findings = checks
    .filter((check) => check.status === status)
    .flatMap((check) => (status === 'out_of_window' ? check.parameter : (check.reason ?? [])))
  return {
    tenant: weld.tenant,
    startedAt: weld.startedAt.getTime(),
    group: {
      cellId: reference.cells.findIndex((cell) => cell.tenant === weld.tenant && cell.name === weld.cell),
      wpsId:
        weld.procedure &&
        reference.procedures.findIndex(
          ({ tenant, code }) => tenant === weld.tenant && code === weld.procedure?.code,
        ),
      softwareVersion: weld.softwareVersion,
      wireBatch: weld.wireBatch,
      status: status === 'in_window' ? null : status,
      findings,
      welds: 1,
    },
  }
}

const counted: Counted[] = []

beforeAll(() => {
  const range = { from: Math.floor(welds * (1 - LONGEST_DAYS / days)), to: welds }
  for (const weld of generateWelds({ profile: 'full', seed: 2026, now: NOW, range })) {
    counted.push(countedAlone(weld))
  }
}, 240_000)

const patternsOf = (tenant: string, lastDays: number): FoundPattern[] =>
  findPatterns(
    counted
      .filter((weld) => weld.tenant === tenant && weld.startedAt >= NOW.getTime() - lastDays * DAY_MS)
      .map(({ group }) => group),
  ).patterns

const cellName = (cellId: number) => reference.cells[cellId]?.name
const named = ({ status, factor }: FoundPattern) => [
  status,
  factor.dimension,
  factor.dimension === 'cell' ? cellName(factor.value) : factor.value,
]
const cellNames = (pattern: FoundPattern | undefined) =>
  pattern?.cells.map(({ cellId }) => cellName(cellId)).sort()

/** The first and the last in order of priority: missing data comes after every weld out of window. */
const FIRST = ['out_of_window', 'cell', 'C-02']
const LAST = ['not_verifiable', 'cell', 'S-02']

describe('the causes hidden in the generated data', () => {
  it.each([30, 90])(
    'AC16.7 AC16.8 both are found by name in the last %i days, beside the two troubled cells',
    (lastDays) => {
      const found = patternsOf('northline', lastDays)
      expect([found[0], found.at(-1)].map((pattern) => pattern && named(pattern))).toEqual([FIRST, LAST])
      // Which of the two stands out more depends on the period.
      expect(found.slice(1, -1).map(named).sort()).toEqual([
        ['out_of_window', 'software', PLANTED_VERSION],
        ['out_of_window', 'wire', PLANTED_BATCH],
      ])
      const software = found.find(({ factor }) => factor.dimension === 'software')
      const wire = found.find(({ factor }) => factor.dimension === 'wire')
      expect(software).toMatchObject({ findings: ['wire_feed_speed'] })
      expect(cellNames(software)).toEqual(['R-01', 'R-02', 'R-03'])
      expect(wire).toMatchObject({ findings: ['current'] })
      expect(cellNames(wire)).toEqual(['R-01', 'R-02', 'R-03', 'S-01'])
    },
  )

  it('AC16.8 the batch stands out at least threefold on the welds of two sites', () => {
    const wire = patternsOf('northline', 30).find(({ factor }) => factor.dimension === 'wire')
    if (!wire) throw new Error('The batch was not found')
    const ratio = wire.flagged / wire.welds / (wire.otherFlagged / wire.otherWelds)
    expect(ratio).toBeGreaterThan(3)
    expect(ratio).toBeLessThan(6)
    expect(new Set(wire.cells.map(({ cellId }) => reference.cells[cellId]?.site)).size).toBe(2)
  })

  it('AC16.8 in the last 7 days no other batch and no other cell is named', () => {
    expect(patternsOf('northline', 7).map(named)).toEqual([
      FIRST,
      ['out_of_window', 'wire', PLANTED_BATCH],
      LAST,
    ])
  })

  it.each([7, 30, 90])('AC16.8 nothing is named for the other shop in the last %i days', (lastDays) => {
    expect(patternsOf('harbour', lastDays)).toEqual([])
  })
})
