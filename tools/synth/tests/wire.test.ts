import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { generateWelds, PLANTED_BATCH, PROFILE_PLAN, referenceData, type SeedProfile } from '../src/index.ts'
import { wireBatches } from '../src/wire.ts'

const reference = referenceData()
const { welds, days } = PROFILE_PLAN.full
const SEED = 2026

type Use = { tenant: string; batch: string; first: number; last: number; cells: Set<string> }

/** Every batch of a year, from one weld in ten and as if none had deviated. Days count from the start. */
function batchesOfAYear(): Use[] {
  const wireBatchOf = wireBatches({ seed: SEED, welds, days }, reference)
  const uses = new Map<string, Use>()
  for (let index = 0; index < welds; index += 10) {
    const day = (index * days) / welds
    for (const cell of reference.cells) {
      const batch = wireBatchOf({ index, cell, deviating: [] })
      if (batch === null) continue
      const key = `${cell.tenant} ${batch}`
      const use = uses.get(key) ?? { tenant: cell.tenant, batch, first: day, last: day, cells: new Set() }
      use.last = day
      use.cells.add(cell.name)
      uses.set(key, use)
    }
  }
  return [...uses.values()]
}

const batches = batchesOfAYear()
const planted = batches.find(({ batch }) => batch === PLANTED_BATCH)
const usual = batches.filter(({ batch }) => batch !== PLANTED_BATCH)

describe('wire batches', () => {
  it('AC16.8 came to the records without changing any other field', () => {
    // Taken from the generator as it was before. Loaded databases get their batches by these records.
    const digest = createHash('sha256')
    for (const weld of generateWelds({ profile: 'ci', seed: SEED, now: new Date('2026-12-29T00:00:00Z') })) {
      digest.update(JSON.stringify({ ...weld, wireBatch: undefined }))
    }
    expect(digest.digest('hex')).toBe('b644c4e3774d5e9287fe748aed7fbec890fc9e1003f1fba451ea4deff8a965ef')
  })

  it('AC16.8 does not depend on the instant of the run', () => {
    const batchesAt = (now: string, profile: SeedProfile) =>
      [...generateWelds({ profile, seed: SEED, now: new Date(now) })].map((weld) => weld.wireBatch)
    expect(batchesAt('2026-12-29T00:00:00Z', 'ci')).toEqual(batchesAt('2027-03-05T11:00:00Z', 'ci'))
  })

  it('AC16.8 a batch has a number of its own, and the two shops never share one', () => {
    expect(batches.length).toBeGreaterThan(60)
    expect(new Set(batches.map(({ batch }) => batch)).size).toBe(batches.length)
    for (const { batch } of batches) expect(batch).toMatch(/^WB-\d{4}$/)
  })

  it('AC16.8 a batch is used on every recording cell of its shop for one to two weeks', () => {
    for (const { tenant, first, last, cells } of usual) {
      // The oldest and the newest batch are cut off by the period.
      if (first === 0 || last > days - 1) continue
      expect(cells.size).toBe(tenant === 'northline' ? 6 : 4)
      expect(last - first).toBeGreaterThan(6.5)
      // The cells change within two days and a half.
      expect(last - first).toBeLessThan(16.5)
    }
  })

  it('AC16.8 the planted batch is used at the end of the period, on four robots at two sites', () => {
    expect(planted?.tenant).toBe('northline')
    expect([...(planted?.cells ?? [])].sort()).toEqual(['R-01', 'R-02', 'R-03', 'S-01'])
    expect(days - (planted?.first ?? 0)).toBeGreaterThan(30)
    expect(days - (planted?.first ?? 0)).toBeLessThanOrEqual(35)
  })

  it('AC16.9 one cell does not record the batch', () => {
    const ci = [...generateWelds({ profile: 'ci', seed: SEED, now: new Date('2026-12-29T00:00:00Z') })]
    const without = ci.filter((weld) => weld.wireBatch === null)
    expect([...new Set(without.map(({ tenant, cell }) => `${tenant} ${cell}`))]).toEqual(['northline S-02'])
    expect(ci.filter((weld) => weld.cell === 'S-02')).toHaveLength(without.length)
  })
})
