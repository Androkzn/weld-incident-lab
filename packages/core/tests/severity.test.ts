import { severityLevel, typicalSeverity } from '@weld/contracts'
import { describe, expect, it } from 'vitest'

describe('severity in steps', () => {
  it('AC1.8 names three steps, and none for a weld that is not outside', () => {
    expect([0, 1, 149, 150, 399, 400, 2250].map(severityLevel)).toEqual([
      null,
      'low',
      'low',
      'medium',
      'medium',
      'high',
      'high',
    ])
  })

  it('AC16.10 the typical weld of a pattern is the one in the middle', () => {
    expect(typicalSeverity({ high: 2, medium: 5, low: 3 })).toBe('medium')
    expect(typicalSeverity({ high: 6, medium: 1, low: 3 })).toBe('high')
    expect(typicalSeverity({ high: 1, medium: 1, low: 8 })).toBe('low')
    expect(typicalSeverity({ high: 0, medium: 0, low: 0 })).toBeNull()
  })
})
