import { describe, expect, it } from 'vitest'
import { formatLarge } from '../../src/ui/format.ts'

describe('formatLarge', () => {
  it.each([
    [0, '0'],
    [30_000, '30,000'],
    [999_999, '999,999'],
    [1_991_050, '2 million'],
    [2_450_000, '2.5 million'],
    [22_976_668, '23 million'],
  ])('shows %i as %s', (value, text) => {
    expect(formatLarge(value)).toBe(text)
  })
})
