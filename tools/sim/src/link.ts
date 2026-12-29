/**
 * The unreliable link between a cell and the server. It wraps `fetch`, so every fault acts on a real
 * HTTP call: the server sees exactly what a bad shop-floor network would deliver (spec R7).
 *
 * The plan names the faults by chunk number, so the same plan always does the same thing.
 */
import { ChunkReceipt, SampleChunk } from '@weld/contracts/ingest'
import type { Timeline } from './timeline.ts'

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>

export type FaultPlan = {
  /** The first attempt never reaches the server. */
  drop?: readonly number[]
  /** Delivered twice. */
  duplicate?: readonly number[]
  /** Held until a later chunk has been delivered, so the server receives them out of order. */
  reorder?: readonly number[]
  /** Held until the record has been closed. */
  delayPastClose?: readonly number[]
  /** Delivered, then delivered again with different values. */
  conflict?: readonly number[]
  /** The server handles the call and its reply is lost, so the cell has to send it again. */
  loseReply?: { open?: boolean; close?: boolean; chunks?: readonly number[] }
  /** The link is down for these chunks until `restore()`. */
  outage?: { from: number; chunks: number }
}

export type Link = {
  fetch: Fetch
  /** Ends the outage. */
  restore: () => void
  /** Resolves when the link next takes hold of a request, so the sender can carry on meanwhile. */
  nextHold: () => Promise<void>
  /** Server answers to copies the cell never sent itself. */
  copies: ChunkReceipt[]
}

type Held = { seq: number; afterCloseOnly: boolean; release: () => Promise<void> }

type Call = { kind: 'open' | 'close' | 'other' } | { kind: 'chunk'; chunk: SampleChunk }

/** What the request is, read from the request itself: the link knows nothing about the client. */
function classify(url: string, init: RequestInit | undefined): Call {
  const path = new URL(url).pathname
  if (path === '/v1/ingest/welds') return { kind: 'open' }
  if (path.endsWith('/close')) return { kind: 'close' }
  if (path.endsWith('/chunks') && typeof init?.body === 'string') {
    return { kind: 'chunk', chunk: SampleChunk.parse(JSON.parse(init.body)) }
  }
  return { kind: 'other' }
}

/** A different reading for the same instants: what a resend from a faulty buffer looks like. */
function disagreeing(chunk: SampleChunk): SampleChunk {
  const shift = (value: number | null, by: number) =>
    value === null ? null : Number((value + by).toFixed(2))
  return {
    seq: chunk.seq,
    samples: chunk.samples.map((sample) => ({
      ...sample,
      current: shift(sample.current, 6),
      voltage: shift(sample.voltage, 0.4),
      wireFeedSpeed: shift(sample.wireFeedSpeed, 0.2),
      travelSpeed: shift(sample.travelSpeed, 0.1),
    })),
  }
}

function lost(what: string): TypeError {
  // fetch reports a network failure as a TypeError.
  return new TypeError(what)
}

export function createLink(plan: FaultPlan, send: Fetch, timeline: Timeline): Link {
  const done = new Set<string>()
  const copies: ChunkReceipt[] = []
  let held: Held[] = []
  let holdListeners: (() => void)[] = []
  let restored = false

  const once = (fault: string, applies: boolean | undefined): boolean => {
    if (!applies || done.has(fault)) return false
    done.add(fault)
    return true
  }

  const inOutage = (seq: number) => {
    const { outage } = plan
    if (restored || outage === undefined) return false
    return seq >= outage.from && seq < outage.from + outage.chunks
  }

  const sendCopy = async (url: string, init: RequestInit | undefined, chunk: SampleChunk, what: string) => {
    const response = await send(url, { ...init, body: JSON.stringify(chunk), signal: null })
    if (!response.ok) {
      timeline.note('server', `refused the ${what} of chunk ${chunk.seq} with ${response.status}`)
      return
    }
    const receipt = ChunkReceipt.parse(await response.json())
    copies.push(receipt)
    if (receipt.stored + receipt.conflicting === 0) {
      timeline.repeated(chunk.seq, receipt.repeated)
      return
    }
    timeline.note(
      'server',
      `${what} of chunk ${chunk.seq}: ${receipt.stored} stored, ${receipt.repeated} repeated, ` +
        `${receipt.conflicting} conflicting`,
    )
  }

  const hold = (url: string, init: RequestInit | undefined, seq: number, afterCloseOnly: boolean) =>
    new Promise<Response>((resolve, reject) => {
      const release = async () => {
        timeline.note('link', `delivers held chunk ${seq}`)
        // The sender's timeout measured the wait in the link, not the delivery.
        await send(url, { ...init, signal: null }).then(resolve, reject)
      }
      held.push({ seq, afterCloseOnly, release })
      holdListeners.forEach((listener) => listener())
      holdListeners = []
    })

  const releaseHeld = async (afterClose: boolean) => {
    const ready = held.filter((entry) => afterClose || !entry.afterCloseOnly).reverse()
    held = held.filter((entry) => !ready.includes(entry))
    for (const entry of ready) await entry.release()
  }

  const sendChunk = async (url: string, init: RequestInit | undefined, chunk: SampleChunk) => {
    const { seq } = chunk
    if (inOutage(seq)) {
      const { from, chunks } = plan.outage ?? { from: seq, chunks: 1 }
      if (once('outage', true)) {
        timeline.note('link', `goes down: chunks ${from}-${from + chunks - 1} will not arrive`)
      }
      throw lost('link down')
    }
    if (once(`drop ${seq}`, plan.drop?.includes(seq))) {
      timeline.note('link', `drops chunk ${seq}`)
      throw lost('request dropped')
    }
    if (once(`delay ${seq}`, plan.delayPastClose?.includes(seq))) {
      timeline.note('link', `delays chunk ${seq} until the record is closed`)
      return hold(url, init, seq, true)
    }
    if (once(`reorder ${seq}`, plan.reorder?.includes(seq))) {
      timeline.note('link', `holds chunk ${seq} back, so a later one overtakes it`)
      return hold(url, init, seq, false)
    }

    const response = await send(url, init)
    if (once(`reply ${seq}`, plan.loseReply?.chunks?.includes(seq))) {
      timeline.note('link', `loses the server's reply to chunk ${seq}`)
      throw lost('reply lost')
    }
    if (once(`duplicate ${seq}`, plan.duplicate?.includes(seq))) {
      await sendCopy(url, init, chunk, 'second copy')
    }
    if (once(`conflict ${seq}`, plan.conflict?.includes(seq))) {
      timeline.note('link', `resends chunk ${seq} with different values`)
      await sendCopy(url, init, disagreeing(chunk), 'altered resend')
    }
    await releaseHeld(false)
    return response
  }

  return {
    copies,
    restore: () => {
      restored = true
    },
    nextHold: () => new Promise<void>((resolve) => holdListeners.push(resolve)),
    fetch: async (url, init) => {
      const call = classify(url, init)
      if (call.kind === 'chunk') return sendChunk(url, init, call.chunk)
      const response = await send(url, init)
      if (call.kind === 'other') return response
      if (once(`reply ${call.kind}`, plan.loseReply?.[call.kind])) {
        timeline.note('link', `loses the server's reply to ${call.kind}`)
        throw lost('reply lost')
      }
      if (call.kind === 'close') await releaseHeld(true)
      return response
    },
  }
}
