import { ROUTES } from '@weld/contracts'
import { LiveCheckResponse, type RecoveryMetrics } from '@weld/contracts/recovery'
import { read, UnexpectedAnswer, type Send } from './client.ts'

export type Recovery = RecoveryMetrics & { passed: boolean }

export async function checkRecovery(
  send: Send,
  token: string,
): Promise<{ recovery: Recovery; observed: string }> {
  const path = ROUTES.liveCheck.replace(':name', 'late_data')
  const answer = await send(path, { method: 'POST', token })
  const { name, recovery, passed, observed } = read(answer, LiveCheckResponse)
  if (name !== 'late_data') throw new UnexpectedAnswer('The system returned a different check.')
  if (!recovery) throw new UnexpectedAnswer(passed ? 'No recovery measurements were returned.' : observed)
  if (
    recovery.recovered > recovery.expected ||
    (passed && (recovery.recovered !== recovery.expected || recovery.duplicates !== 0))
  ) {
    throw new UnexpectedAnswer('The recovery counts do not match the result.')
  }
  return { recovery: { ...recovery, passed }, observed }
}
