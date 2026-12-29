import { isDeepStrictEqual } from 'node:util'
import type { RecoveryMetrics } from '@weld/contracts/recovery'
import { canonicalSamples, type Sample } from '@weld/core'
import { words, type Proof } from './proof.ts'
import { STRETCH, inStretch, openTrialWeld } from './trial-weld.ts'

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`
const amperes = (value: number | null) => (value === null ? 'no reading' : `${Number(value.toFixed(1))} A`)
const PLACE = `from ${seconds(STRETCH.startMs)} to ${seconds(STRETCH.endMs)}`

/** AC2.1: a drop of the current is found, once and where it was. */
export const excursion: Proof = async (client, { tenant }) => {
  const weld = await openTrialWeld(client, tenant)
  await weld.send(weld.dropped)
  await weld.close()
  const { status, samples, excursions } = await weld.outcome()

  const [found] = excursions
  const complete = samples.length === weld.dropped.length
  const inPlace = found?.startMs === STRETCH.startMs && found.endMs === STRETCH.endMs
  if (status === 'out_of_window' && complete && excursions.length === 1 && inPlace) {
    const reading = `lowest ${amperes(found.extreme)}, limit ${amperes(found.limit)}`
    return {
      passed: true,
      observed: `${samples.length} samples stored and checked. The drop ${PLACE} was found: ${reading}.`,
    }
  }
  const stored = `${samples.length} of ${weld.dropped.length} samples were stored.`
  const result = `The weld came out as ${words(status)}, drops found: ${excursions.length}`
  return { passed: false, observed: `${stored} The current dropped ${PLACE}. ${result}.` }
}

/** AC7.1: sending everything a second time changes nothing. */
export const repeatedData: Proof = async (client, { tenant }) => {
  const weld = await openTrialWeld(client, tenant)
  await weld.send(weld.dropped)
  await weld.close()
  const before = await weld.outcome()
  const receipt = await weld.send(weld.dropped)
  const after = await weld.outcome()

  const added = receipt.stored + receipt.conflicting
  const sent = `The same ${weld.dropped.length} samples were sent twice. The second time ${added} were stored`
  const result = `${words(after.status)}, evaluation ${after.evaluationNo}`
  if (added === 0 && after.samples.length === weld.dropped.length && isDeepStrictEqual(after, before)) {
    return { passed: true, observed: `${sent}, and the result stayed the same: ${result}.` }
  }
  const earlier = `${words(before.status)}, evaluation ${before.evaluationNo}`
  return { passed: false, observed: `${sent}. The result was ${earlier}, and is now ${result}.` }
}

/** AC2.4: missing samples are never read as in window, even when all the others are. */
export const lostData: Proof = async (client, { tenant }) => {
  const weld = await openTrialWeld(client, tenant)
  await weld.send(weld.normal.filter((sample) => !inStretch(sample)))
  await weld.close()
  const { status, samples, checks } = await weld.outcome()

  const lost = `${weld.normal.length - samples.length} of ${weld.normal.length} samples never arrived, ${PLACE}.`
  if (status === 'not_verifiable' && checks.every((check) => check.reason === 'telemetry_gap')) {
    const why = 'The others were inside their limits, but the weld came out as not verifiable'
    return { passed: true, observed: `${lost} ${why} because of this gap.` }
  }
  return { passed: false, observed: `${lost} In spite of this gap the weld came out as ${words(status)}.` }
}

// D12: compare the stored precision of every channel. Canonicalization alone removes duplicates.
function sameSamples(actual: Sample[], expected: Sample[]) {
  return actual.length === expected.length && canonicalSamples(actual) === canonicalSamples(expected)
}

/** AC7.2 and AC7.1: recover a lost packet after close, then retry the same packet. */
export const lateData: Proof = async (client, { tenant }) => {
  const weld = await openTrialWeld(client, tenant)
  const onTime = weld.normal.filter((sample) => !inStretch(sample))
  const missing = weld.dropped.filter(inStretch)
  await weld.send(onTime)
  await weld.close()
  const before = await weld.outcome()

  const startedAt = performance.now()
  const receipt = await weld.send(missing)
  const durationMs = Number((performance.now() - startedAt).toFixed(1))
  const after = await weld.outcome()
  const replay = await weld.send(missing)
  const final = await weld.outcome()

  // Count actual readings after recovery, independently of what the write claimed to store.
  const stored = new Set(after.samples.map((sample) => canonicalSamples([sample])))
  const recovered = missing.filter((sample) => stored.has(canonicalSamples([sample]))).length
  const duplicates = final.samples.length - new Set(final.samples.map((sample) => sample.tMs)).size
  const recovery: RecoveryMetrics = { expected: missing.length, recovered, duplicates, durationMs }
  const unchanged =
    replay.repeated === missing.length &&
    replay.stored === 0 &&
    replay.conflicting === 0 &&
    !replay.reevaluated &&
    isDeepStrictEqual(final, after)
  const late = `${recovered} of ${missing.length} missing samples recovered. Duplicate timestamps after retry: ${duplicates}.`
  const evaluation = `evaluation ${after.evaluationNo}`
  if (
    before.status === 'not_verifiable' &&
    before.evaluationNo === 1 &&
    sameSamples(before.samples, onTime) &&
    receipt.reevaluated &&
    receipt.stored === missing.length &&
    sameSamples(after.samples, weld.dropped) &&
    unchanged &&
    after.status === 'out_of_window' &&
    after.evaluationNo === 2 &&
    after.revisedAfterLateData &&
    after.excursions.some(
      (drop) =>
        drop.parameter === 'current' && drop.startMs === STRETCH.startMs && drop.endMs === STRETCH.endMs,
    )
  ) {
    return {
      passed: true,
      recovery,
      observed: `${late} The current drop was found in ${evaluation}, marked as revised.`,
    }
  }
  const mark = after.revisedAfterLateData ? 'marked as revised' : 'not marked as revised'
  const change = `${words(before.status)} before and ${words(after.status)} after`
  const retry = unchanged ? '' : ' The retry was not handled as a repeat.'
  return {
    passed: false,
    recovery,
    observed: `${late} The weld is at ${evaluation}, ${mark}: ${change}.${retry}`,
  }
}

/** AC2.5: of two different readings for one instant neither is believed. */
export const contradictoryData: Proof = async (client, { tenant }) => {
  const weld = await openTrialWeld(client, tenant)
  await weld.send(weld.normal)
  await weld.send(weld.dropped.filter((sample) => sample.tMs === STRETCH.startMs))
  await weld.close()
  const { status, samples, checks } = await weld.outcome()

  const kept = samples.filter((sample) => sample.tMs === STRETCH.startMs)
  const readings = kept.map((sample) => amperes(sample.current)).join(' and ')
  const current = checks.find((check) => check.parameter === 'current')
  const sent = `Two different readings arrived for the same moment, ${seconds(STRETCH.startMs)}`
  if (status === 'not_verifiable' && kept.length === 2 && current?.reason === 'conflicting_samples') {
    const result = 'Both were kept, neither was believed, and the weld came out as not verifiable.'
    return { passed: true, observed: `${sent}: ${readings}. ${result}` }
  }
  const result = `Readings kept: ${kept.length}. The weld came out as ${words(status)}.`
  return { passed: false, observed: `${sent}. ${result}` }
}
