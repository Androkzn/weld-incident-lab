import type { Finding } from '@weld/contracts'
import { describe, expect, it } from 'vitest'
import { findPatterns, PATTERN_RULE, type PatternGroup } from '../src/index.ts'

const base = { cellId: 1, wpsId: 1, softwareVersion: 'a' }
type Where = Partial<Pick<PatternGroup, 'cellId' | 'wpsId' | 'softwareVersion'>>

const calm = (welds: number, where: Where = {}): PatternGroup => ({
  ...base,
  ...where,
  status: null,
  findings: [],
  welds,
})
const out = (welds: number, findings: Finding[], where: Where = {}): PatternGroup => ({
  ...calm(welds, where),
  status: 'out_of_window',
  findings,
})
const unverified = (welds: number, findings: Finding[], where: Where = {}): PatternGroup => ({
  ...calm(welds, where),
  status: 'not_verifiable',
  findings,
})

const factors = (groups: PatternGroup[]) => findPatterns(groups).patterns.map((pattern) => pattern.factor)

/** Three cells with two versions each: 1,000 welds per version and cell, one in a hundred with a low current. */
const shop = (): PatternGroup[] =>
  [1, 2, 3].flatMap((cellId) =>
    ['a', 'b'].flatMap((softwareVersion) => [
      calm(990, { cellId, softwareVersion }),
      out(10, ['current'], { cellId, softwareVersion }),
    ]),
  )

describe('patterns', () => {
  it('AC16.1 stays silent when every cell and version has the same rate', () => {
    expect(findPatterns(shop())).toEqual({ flagged: 60, covered: 0, patterns: [] })
  })

  it('AC16.1 names the version that different cells share, with the figures behind it', () => {
    const groups = [
      ...shop(),
      ...[1, 2, 3].map((cellId) => out(12, ['wire_feed_speed'], { cellId, softwareVersion: 'b' })),
    ]
    const { patterns, flagged, covered } = findPatterns(groups)
    expect(patterns).toEqual([
      {
        status: 'out_of_window',
        factor: { dimension: 'software', value: 'b' },
        findings: ['wire_feed_speed'],
        flagged: 36,
        welds: 3036,
        otherFlagged: 0,
        otherWelds: 3000,
        cells: [
          { cellId: 1, flagged: 12, welds: 1012 },
          { cellId: 2, flagged: 12, welds: 1012 },
          { cellId: 3, flagged: 12, welds: 1012 },
        ],
      },
    ])
    expect({ flagged, covered }).toEqual({ flagged: 96, covered: 36 })
  })

  it('AC16.1 needs enough flagged welds, twice the rate and more than chance', () => {
    const { minFlagged, minWelds } = PATTERN_RULE
    const few = (count: number) => [
      calm(5000),
      calm(100, { cellId: 2 }),
      out(count, ['voltage'], { cellId: 2 }),
    ]
    expect(factors(few(minFlagged - 1))).toEqual([])
    expect(factors(few(minFlagged))).toEqual([{ dimension: 'cell', value: 2 }])
    // Every weld of a cell too small to compare.
    expect(factors([calm(5000), out(minWelds - 1, ['voltage'], { cellId: 2 })])).toEqual([])
    // 1.9 times the rate, far beyond chance.
    const often = [calm(90_000), out(10_000, ['voltage']), calm(81_000, { cellId: 2 })]
    expect(factors([...often, out(19_000, ['voltage'], { cellId: 2 })])).toEqual([])
    // Twice the rate, but the ten welds could be chance.
    const rare = [calm(4_975), out(25, ['voltage']), calm(990, { cellId: 2 })]
    expect(factors([...rare, out(10, ['voltage'], { cellId: 2 })])).toEqual([])
  })

  it('AC16.2 a version is not named for what one troubled cell does', () => {
    // Version c runs on cell 4 only half of the time, and cell 4 drifts with either version.
    const groups = [
      ...shop(),
      ...['b', 'c'].flatMap((softwareVersion) => [
        calm(850, { cellId: 4, softwareVersion }),
        out(150, ['current'], { cellId: 4, softwareVersion }),
      ]),
    ]
    expect(factors(groups)).toEqual([{ dimension: 'cell', value: 4 }])
  })

  it('AC16.2 a version that runs on one cell only is reported as the cell', () => {
    const only = { cellId: 4, softwareVersion: 'c' }
    expect(factors([...shop(), calm(850, only), out(150, ['current'], only)])).toEqual([
      { dimension: 'cell', value: 4 },
    ])
  })

  it('AC16.2 a signal that only moves together with another one is not a finding of its own', () => {
    const pair = [1, 2, 3].map((cellId) =>
      out(20, ['current', 'wire_feed_speed'], { cellId, softwareVersion: 'b' }),
    )
    const alone = [1, 2, 3].map((cellId) => out(20, ['voltage'], { cellId, softwareVersion: 'b' }))
    expect(findPatterns([...shop(), ...pair]).patterns).toMatchObject([{ findings: ['wire_feed_speed'] }])
    expect(findPatterns([...shop(), ...pair, ...alone]).patterns).toMatchObject([
      { findings: ['voltage', 'wire_feed_speed'], flagged: 120 },
    ])
  })

  it('AC17.1 a closed cause is left out, and named again only for the welds since', () => {
    const fixed = (welds: number, findings: Finding[]) => ({
      ...out(welds, findings, { cellId: 2 }),
      closedFor: ['out_of_window' as const],
    })
    const closed = [...shop(), fixed(200, ['current'])]
    expect(findPatterns(closed)).toEqual({ flagged: 60, covered: 0, patterns: [] })
    // The same cell can still stand out for another result.
    const gaps = unverified(200, ['telemetry_gap'], { cellId: 2 })
    expect(factors([...closed, gaps])).toEqual([{ dimension: 'cell', value: 2 }])
    const again = [...closed, calm(300, { cellId: 2 }), out(200, ['current'], { cellId: 2 })]
    expect(findPatterns(again).patterns).toMatchObject([{ flagged: 220, welds: 2500 }])
  })

  it('AC16.1 keeps what is outside apart from what could not be verified', () => {
    const groups = [
      ...shop(),
      out(200, ['current'], { cellId: 2, softwareVersion: 'a' }),
      unverified(300, ['telemetry_gap'], { cellId: 3, softwareVersion: 'a' }),
    ]
    expect(findPatterns(groups).patterns.map(({ status, factor }) => [status, factor.value])).toEqual([
      ['not_verifiable', 3],
      ['out_of_window', 2],
    ])
  })

  it('AC16.1 a missing procedure is not a pattern', () => {
    const unlinked = unverified(100, ['no_window_defined'], { cellId: 2, wpsId: null })
    expect(factors([...shop(), unlinked])).toEqual([])
  })

  it('AC16.1 gives the same answer whatever the order of the counts, and none for no welds', () => {
    const groups = [...shop(), out(200, ['current'], { cellId: 2 }), out(90, ['voltage'], { cellId: 3 })]
    expect(findPatterns([...groups].reverse())).toEqual(findPatterns(groups))
    expect(findPatterns([])).toEqual({ flagged: 0, covered: 0, patterns: [] })
  })
})
