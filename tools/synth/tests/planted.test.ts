import { DEFAULT_RULE, evaluateWeld, findPatterns, type PatternGroup } from '@weld/core'
import { describe, expect, it } from 'vitest'
import { generateWelds, PLANTED_VERSION, PROFILE_PLAN, referenceData, toEvaluateInput } from '../src/index.ts'

const NOW = new Date('2026-12-29T00:00:00Z')
const { welds, days } = PROFILE_PLAN.full

describe('the cause hidden in the generated data', () => {
  it(
    'AC16.7 is found by name in the last 30 days, beside the two troubled cells',
    { timeout: 120_000 },
    () => {
      const reference = referenceData()
      const groups: PatternGroup[] = []
      const range = { from: Math.floor(welds * (1 - 30 / days)), to: welds }
      for (const weld of generateWelds({ profile: 'full', seed: 2026, now: NOW, range })) {
        if (weld.tenant !== 'northline') continue
        const samples = [...weld.samples, ...weld.lateSamples]
        const { status, checks } = evaluateWeld(toEvaluateInput(weld, reference, samples, DEFAULT_RULE))
        const findings = checks
          .filter((check) => check.status === status)
          .flatMap((check) => (status === 'out_of_window' ? check.parameter : (check.reason ?? [])))
        groups.push({
          cellId: reference.cells.findIndex((cell) => cell.name === weld.cell),
          wpsId:
            weld.procedure && reference.procedures.findIndex(({ code }) => code === weld.procedure?.code),
          softwareVersion: weld.softwareVersion,
          status: status === 'in_window' ? null : status,
          findings,
          welds: 1,
        })
      }
      const name = (value: string | number) =>
        typeof value === 'number' ? reference.cells[value]?.name : value
      const found = findPatterns(groups).patterns
      expect(found.map(({ status, factor }) => [status, factor.dimension, name(factor.value)])).toEqual([
        ['not_verifiable', 'cell', 'S-02'],
        ['out_of_window', 'cell', 'C-02'],
        ['out_of_window', 'software', PLANTED_VERSION],
      ])
      expect(found[2]).toMatchObject({ findings: ['wire_feed_speed'] })
      expect(found[2]?.cells.map((cell) => name(cell.cellId)).sort()).toEqual(['R-01', 'R-02', 'R-03'])
    },
  )
})
