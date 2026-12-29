import { DEFAULT_RULE, evaluateWeld } from '@weld/core'
import { toEvaluateInput, type ReferenceData } from '@weld/synth'
import type { Evaluate } from './prepare.ts'

/** The rule of the spec, applied to a generated record. */
export const evaluatorFor =
  (reference: ReferenceData): Evaluate =>
  (weld, samples) => {
    const input = toEvaluateInput(weld, reference, samples, DEFAULT_RULE)
    return { evaluation: evaluateWeld(input), windows: input.windows }
  }
