import type { Sample } from '@weld/core'

export type StoredSample = Sample & { variant: number }

/** weld_sample.state: 0 steady, 1 tack, 2 gap. */
export const STATE_CODE = { steady: 0, tack: 1, gap: 2 } as const

function sameReading(a: Sample, b: Sample): boolean {
  return (
    a.current === b.current &&
    a.voltage === b.voltage &&
    a.wireFeedSpeed === b.wireFeedSpeed &&
    a.travelSpeed === b.travelSpeed &&
    a.state === b.state
  )
}

/**
 * The rows that keep what was received (AC7.1): for one instant an identical reading is stored once,
 * and each differing one gets the next variant, in order of arrival. Returned in time order.
 */
export function toStoredSamples(received: readonly Sample[]): StoredSample[] {
  const instants = new Map<number, StoredSample[]>()
  for (const sample of received) {
    const readings = instants.get(sample.tMs)
    if (!readings) {
      instants.set(sample.tMs, [{ ...sample, variant: 0 }])
    } else if (!readings.some((reading) => sameReading(reading, sample))) {
      readings.push({ ...sample, variant: readings.length })
    }
  }
  return [...instants.keys()].sort((a, b) => a - b).flatMap((tMs) => instants.get(tMs) ?? [])
}
