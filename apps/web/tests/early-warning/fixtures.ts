import type { EarlyWarning, EarlyWarnings, Playbook } from '@weld/contracts'

/** 02:30 on the 28th in UTC is still the 27th in Vancouver. */
export const NEWEST = '2026-12-28T02:30:00.000Z'

export const PLAYBOOK: Playbook = {
  entries: [
    {
      dimension: 'cell',
      status: 'out_of_window',
      finding: null,
      look: 'The cell itself.',
      steps: ['Weld one test piece and compare its signals with those of another cell.'],
      example: 'Contact tip replaced.',
      edited: null,
    },
    {
      dimension: 'cell',
      status: 'out_of_window',
      finding: 'current',
      look: null,
      steps: ['Check the contact tip of {name} and its distance to the work.'],
      example: null,
      edited: null,
    },
  ],
}

/** Level at 31 % until two weeks before the newest day, then down to 12 %. */
const days = Array.from({ length: 28 }, (_, index) => {
  const offset = index - 27
  const line = offset < -13 ? 31 : 12 - (offset * 18) / 13
  const scatter = [0.9, -1.2, 0.3, 1.4, -0.7][index % 5] ?? 0
  const date = new Date(Date.UTC(2026, 11, 28 + offset)).toISOString().slice(0, 10)
  return { date, marginPct: line + scatter, welds: 40 + (index % 7) }
})

export const makeWarning = (over: Partial<EarlyWarning> = {}): EarlyWarning => ({
  cell: { id: 1, name: 'C-01', site: 'Bay 1', sourceClass: 'adaptive_robot' },
  parameter: 'current',
  limit: 'lower',
  marginBeforePct: 30.2,
  marginPct: 12.1,
  daysLeft: { from: 9, to: 13 },
  welds: 602,
  days,
  fixedBefore: [],
  ...over,
})

export const makeReport = (over: Partial<EarlyWarnings> = {}): EarlyWarnings => ({
  newest: NEWEST,
  signals: 14,
  welds: 8400,
  warnings: [makeWarning()],
  ...over,
})
