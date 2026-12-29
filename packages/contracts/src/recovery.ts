import { z } from 'zod'
import { LiveCheck } from './index.ts'

/** AC7.2: time covers only the late packet and the resulting evaluation. */
export const RecoveryMetrics = z.object({
  expected: z.number().int().positive(),
  recovered: z.number().int().nonnegative(),
  duplicates: z.number().int().nonnegative(),
  durationMs: z.number().nonnegative(),
})
export type RecoveryMetrics = z.infer<typeof RecoveryMetrics>

/** A refused step can leave even a late_data check without measurements. */
export const LiveCheckResponse = LiveCheck.extend({ recovery: RecoveryMetrics.optional() })
