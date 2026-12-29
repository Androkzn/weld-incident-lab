import { describe, expect, it } from 'vitest'
import {
  DURATION_RANGE_MS,
  PROFILE_PLAN,
  SCENARIO_SHARES,
  SHOWCASE,
  generateWelds,
  referenceData,
} from '../src/index.ts'
import type { GeneratedWeld, SeedProfile } from '../src/index.ts'

const NOW = new Date('2026-12-28T00:00:00Z')
const DAY_MS = 86_400_000

function generate(profile: SeedProfile, seed = 2026, range?: { from: number; to: number }) {
  return [...generateWelds({ profile, seed, now: NOW, ...(range && { range }) })]
}

const ci = generate('ci')
const reference = referenceData()
const isFlaggedExpected = (weld: GeneratedWeld) => weld.expectedStatus !== 'in_window'

describe('generator', () => {
  it('gives the same records for the same options', () => {
    expect(generate('ci')).toEqual(ci)
  })

  it('gives other records for another seed', () => {
    expect(generate('ci', 7)).not.toEqual(ci)
  })

  it('gives in a range the records the full run has at those indexes', () => {
    expect(generate('ci', 2026, { from: 95, to: 130 })).toEqual(ci.slice(95, 130))
    expect(generate('ci', 2026, { from: 290, to: 999 })).toEqual(ci.slice(290))
  })

  it('yields the planned number of records, oldest first and before now', () => {
    expect(ci.map((weld) => weld.index)).toEqual([...Array(PROFILE_PLAN.ci.welds).keys()])
    const times = ci.map((weld) => weld.startedAt.getTime())
    expect(times).toEqual([...times].sort((a, b) => a - b))
    expect(NOW.getTime() - (times.at(-1) ?? 0)).toBeLessThan(3 * 3_600_000)
  })

  it('produces every scenario in ci, whatever the seed', () => {
    for (const seed of [2026, 1, -5]) {
      const seen = new Set(generate('ci', seed).map((weld) => weld.scenario))
      expect([...seen].sort()).toEqual(Object.keys(SCENARIO_SHARES).sort())
    }
  })

  it('leaves out what a source does not report', () => {
    for (const weld of ci) {
      const cell = reference.cells.find((row) => row.tenant === weld.tenant && row.name === weld.cell)
      const source = reference.sourceClasses.find((row) => row.code === cell?.sourceClass)
      expect(weld.stateSpans !== null).toBe(source?.hasStateTimeline)
      for (const sample of weld.samples) {
        expect(sample.state !== null).toBe(source?.hasStateTimeline)
        expect(sample.travelSpeed !== null).toBe(source?.parameters.includes('travel_speed'))
      }
    }
  })

  it('gives video to showcase records only', () => {
    const withVideo = ci.filter((weld) => weld.video !== null).map((weld) => weld.weldNo)
    expect(withVideo.sort()).toEqual(SHOWCASE.map((entry) => entry.weldNo).sort())
  })

  it('AC1.1 makes the base showcase record the newest one', () => {
    expect(ci.at(-1)?.weldNo).toBe(SHOWCASE[0]?.weldNo)
  })

  it('keeps a backlog: most older flagged records are decided, some recent ones are not', () => {
    const older = ci.filter((w) => isFlaggedExpected(w) && NOW.getTime() - w.startedAt.getTime() > 3 * DAY_MS)
    const recent = ci.filter(
      (w) => isFlaggedExpected(w) && NOW.getTime() - w.startedAt.getTime() <= 3 * DAY_MS,
    )
    expect(older.filter((w) => w.reviews.length > 0).length / older.length).toBeGreaterThan(0.6)
    expect(recent.some((w) => w.reviews.length === 0)).toBe(true)
  })

  // Six thousand records take a second, and on a loaded machine more than the usual five.
  it('keeps the shares near the table over many records', () => {
    const welds = generate('dev', 2026, { from: 0, to: 6000 })
    const share = (status: string) => welds.filter((w) => w.expectedStatusAtClose === status).length / 6000
    expect(share('in_window')).toBeGreaterThan(0.9)
    expect(share('in_window')).toBeLessThan(0.94)
    expect(share('out_of_window')).toBeGreaterThan(0.028)
    expect(share('out_of_window')).toBeLessThan(0.042)
    expect(share('not_verifiable')).toBeGreaterThan(0.038)
    expect(share('not_verifiable')).toBeLessThan(0.055)
  }, 30_000)
})

describe('rows fit the database (0001_init.sql)', () => {
  const unique = (keys: string[]) => new Set(keys).size === keys.length

  it('reference rows', () => {
    expect(unique(reference.tenants.map((t) => t.slug))).toBe(true)
    expect(unique(reference.cells.map((c) => `${c.tenant}/${c.name}`))).toBe(true)
    expect(unique(reference.procedures.map((p) => `${p.tenant}/${p.code}/${p.revision}`))).toBe(true)
    for (const procedure of reference.procedures) {
      expect(procedure.revision).toBeGreaterThan(0)
      expect(unique(procedure.windows.map((w) => `${w.state}/${w.parameter}`))).toBe(true)
      expect(procedure.windows.every((w) => w.min < w.max)).toBe(true)
    }
  })

  it('weld, span, sample and review rows', () => {
    expect(unique(ci.map((weld) => `${weld.tenant}/${weld.weldNo}`))).toBe(true)
    for (const weld of ci) {
      expect(weld.pass).toBeGreaterThan(0)
      expect(Number.isInteger(weld.durationMs) && weld.durationMs > 0).toBe(true)
      expect(Number.isInteger(weld.video?.offsetMs ?? 0)).toBe(true)
      const spans = weld.stateSpans ?? []
      expect(unique(spans.map((span) => String(span.startMs)))).toBe(true)
      expect(spans.every((span) => span.startMs < span.endMs)).toBe(true)
      for (const sample of [...weld.samples, ...weld.lateSamples]) {
        expect(Number.isInteger(sample.tMs) && sample.tMs >= 0 && sample.tMs < weld.durationMs).toBe(true)
      }
      expect(weld.reviews.every((r) => r.note.length <= 500 && r.at <= NOW && r.at >= weld.startedAt)).toBe(
        true,
      )
    }
  })
})

describe('volume', () => {
  const retained = (profile: SeedProfile) => {
    const { welds, days, rawRetentionDays } = PROFILE_PLAN[profile]
    const range = DURATION_RANGE_MS[profile]
    const records = Math.floor((welds * rawRetentionDays) / days)
    return { records, samples: (records * (range.min + range.max)) / 2 / 50 }
  }

  it('AC8.1 the full plan holds 200,000 records and 20,000,000 retained samples', () => {
    expect(PROFILE_PLAN.full.welds).toBeGreaterThanOrEqual(200_000)
    // 57,534 records of 400 samples on average; the margin covers gaps and jitter.
    expect(retained('full').samples).toBeGreaterThan(21_000_000)
  })

  it('the arithmetic matches a slice of retained full records', () => {
    const { welds } = PROFILE_PLAN.full
    const slice = generate('full', 2026, { from: welds - 2000, to: welds })
    expect(slice.every((weld) => weld.rawRetained)).toBe(true)
    const mean = slice.reduce((sum, weld) => sum + weld.samples.length, 0) / slice.length
    expect(mean * retained('full').records).toBeGreaterThan(21_000_000)
    const count = welds - 2000
    expect(generate('full', 2026, { from: count - 1, to: count })[0]?.rawRetained).toBe(true)
  })

  it('dev holds about 2,000,000 retained samples', () => {
    expect(retained('dev').samples).toBeGreaterThan(1_800_000)
    expect(retained('dev').samples).toBeLessThan(2_200_000)
  })

  it('ci stays under 60,000 samples in total', () => {
    const total = ci.reduce((sum, weld) => sum + weld.samples.length + weld.lateSamples.length, 0)
    expect(total).toBeLessThan(60_000)
  })
})
