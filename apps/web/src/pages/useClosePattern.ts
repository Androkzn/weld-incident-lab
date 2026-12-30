import type { Pattern, PatternReport } from '@weld/contracts'
import { useRef } from 'react'
import { useClosePatternMutation } from '../api/api.ts'
import { describeError, outcomeUnknown } from '../api/errors.ts'
import { useAppSelector } from '../app/hooks.ts'
import { factorValueOf } from '../features/patterns/advice.ts'

/**
 * Closing a pattern of this report, for the role that may (AC17.1). The key of an attempt is kept while its
 * outcome is unknown, so that sending it again cannot record it twice (AC4.3).
 */
export function useClosePattern(report: PatternReport | undefined) {
  const role = useAppSelector((state) => state.session.session?.user.role)
  const [closePattern] = useClosePatternMutation()
  const pending = useRef<{ signature: string; key: string } | null>(null)
  const seenUntil = report?.newest
  if (role !== 'qa' || !seenUntil) return undefined

  return async (pattern: Pattern, note: string): Promise<void> => {
    const body = { status: pattern.status, factor: factorValueOf(pattern), seenUntil, note }
    const signature = JSON.stringify(body)
    if (pending.current?.signature !== signature) pending.current = { signature, key: crypto.randomUUID() }
    const { error } = await closePattern({ ...body, idempotencyKey: pending.current.key })
    if (!error) {
      pending.current = null
      return
    }
    if (!outcomeUnknown(error)) pending.current = null
    throw new Error(describeError(error))
  }
}
