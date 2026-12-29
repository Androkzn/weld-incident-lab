import type { Excursion, ParameterCheck } from '@weld/contracts'
import type { Evaluation, Sample } from '@weld/core'
import type { GeneratedWeld, ReferenceData } from '@weld/synth'
import type { Evaluate } from '../prepare.ts'

/**
 * Stand-ins for the generator and the evaluator, so the loader is tested on its own. The fake
 * evaluator is not the rule of the spec: a current above 200 is "out of window", nothing more.
 */

export const FAKE_REFERENCE: ReferenceData = {
  sourceClasses: [
    {
      code: 'adaptive_robot',
      label: 'Adaptive robot (test)',
      parameters: ['current', 'voltage'],
      hasStateTimeline: true,
      hasVideo: true,
      assumptionNote: 'Test row.',
    },
  ],
  tenants: ['alpha', 'beta'].map((slug) => ({
    slug,
    name: `Synthetic ${slug}`,
    timeZone: 'America/Vancouver',
  })),
  cells: ['alpha', 'beta'].map((tenant) => ({
    tenant,
    name: 'Cell 1',
    site: 'Test site',
    sourceClass: 'adaptive_robot' as const,
  })),
  procedures: ['alpha', 'beta'].map((tenant) => ({
    tenant,
    code: 'WPS-T',
    revision: 1,
    process: 'test',
    description: 'Synthetic test procedure',
    windows: [{ state: 'steady' as const, parameter: 'current' as const, min: 100, max: 200 }],
  })),
}

export function sample(tMs: number, current: number | null, state: Sample['state'] = 'steady'): Sample {
  return { tMs, current, voltage: 24, wireFeedSpeed: null, travelSpeed: null, state }
}

export function fakeWeld(index: number, overrides: Partial<GeneratedWeld> = {}): GeneratedWeld {
  return {
    index,
    tenant: index % 2 === 0 ? 'alpha' : 'beta',
    cell: 'Cell 1',
    procedure: { code: 'WPS-T', revision: 1 },
    weldNo: `W-${index}`,
    job: 'JOB-1',
    part: 'P-1',
    joint: 'J-1',
    pass: 1,
    operator: null,
    softwareVersion: 'test-1',
    wireBatch: null,
    startedAt: new Date(Date.UTC(2026, 10, 1) + index * 60_000),
    durationMs: 2000,
    sampleIntervalMs: 50,
    scenario: 'clean',
    samples: [sample(0, 150), sample(50, 151), sample(100, 152)],
    lateSamples: [],
    stateSpans: [{ state: 'steady', startMs: 0, endMs: 2000 }],
    video: null,
    rawRetained: true,
    reviews: [],
    expectedStatusAtClose: 'in_window',
    expectedStatus: 'in_window',
    ...overrides,
  }
}

function check(parameter: ParameterCheck['parameter'], out: boolean): ParameterCheck {
  return {
    parameter,
    status: out ? 'out_of_window' : 'in_window',
    reason: null,
    coveragePct: 100,
    outsidePct: out ? 33.5 : 0,
    ticksExpected: 3,
    ticksValid: 3,
    conflictCount: 0,
    longestGapMs: 0,
    excursionCount: out ? 1 : 0,
    longestExcursionMs: out ? 250 : 0,
    worstDeviationPct: out ? 12.5 : null,
  }
}

export const fakeEvaluate: Evaluate = (weld, samples) => {
  const windows = weld.procedure ? (FAKE_REFERENCE.procedures[0]?.windows ?? []) : []
  return { evaluation: fakeEvaluation(samples), windows }
}

function fakeEvaluation(samples: readonly Sample[]): Evaluation {
  const high = samples.filter((reading) => (reading.current ?? 0) > 200)
  const out = high.length > 0
  const excursion: Excursion = {
    parameter: 'current',
    state: 'steady',
    startMs: high[0]?.tMs ?? 0,
    endMs: high.at(-1)?.tMs ?? 0,
    direction: 'above',
    extreme: 212.5,
    limit: 200,
  }
  const checks = [check('current', out), check('voltage', false)]
  return {
    status: out ? 'out_of_window' : 'in_window',
    scope: 'partial',
    longestExcursionMs: out ? 250 : 0,
    severity: out ? 40 : 0,
    maxOutsidePct: out ? 33.5 : 0,
    checks,
    excursions: out ? [excursion] : [],
    // A sample without a current reading stands for a place that cannot be verified.
    unverifiedSpans: samples
      .filter((reading) => reading.current === null)
      .map(({ tMs }) => ({ parameter: 'current', startMs: tMs, endMs: tMs, reason: 'telemetry_gap' })),
    margins: checks
      .filter(({ status }) => status === 'in_window')
      .map(({ parameter }) => ({ parameter, abovePct: 40.5, belowPct: 25.25 })),
  }
}
