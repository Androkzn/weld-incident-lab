import { ROUTES } from '@weld/contracts'
import { describe, expect, it, vi } from 'vitest'
import { UnexpectedAnswer, type Send } from '../../src/live-test/client.ts'
import { checkRecovery } from '../../src/live-test/recovery.ts'

const recovery = { expected: 41, recovered: 41, duplicates: 0, durationMs: 12.5 }
const report = { name: 'late_data', passed: true, observed: 'Current drop found.', durationMs: 58, recovery }

function respond(body: unknown) {
  return vi.fn<Send>().mockResolvedValue({ status: 200, body, ms: 100, serverMs: 60, sentAgain: false })
}

describe('Telemetry recovery', () => {
  it('AC14.1 shows the measured recovery time separately from the full trial or network time', async () => {
    const send = respond(report)
    expect(await checkRecovery(send, 'token')).toEqual({
      recovery: { ...recovery, passed: true },
      observed: report.observed,
    })
    expect(send).toHaveBeenCalledExactlyOnceWith(ROUTES.liveCheck.replace(':name', 'late_data'), {
      method: 'POST',
      token: 'token',
    })
  })

  it('AC7.2 preserves a failed evaluation even with all readings recovered', async () => {
    const observed = 'The weld was not revised.'
    const send = respond({ ...report, passed: false, observed })
    expect(await checkRecovery(send, 'token')).toEqual({ recovery: { ...recovery, passed: false }, observed })
  })

  it.each([
    { ...report, name: 'lost_data' },
    { ...report, recovery: undefined },
    { ...report, recovery: { ...recovery, durationMs: -1 } },
    { ...report, recovery: { ...recovery, duplicates: 1 } },
    { ...report, recovery: { ...recovery, recovered: 40 } },
    { ...report, passed: false, recovery: { ...recovery, recovered: 42 } },
  ])('AC14.1 rejects missing or inconsistent results %#', async (body) => {
    await expect(checkRecovery(respond(body), 'token')).rejects.toThrow(UnexpectedAnswer)
  })
})
