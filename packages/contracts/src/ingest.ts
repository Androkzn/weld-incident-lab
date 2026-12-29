import { z } from 'zod'
import { CheckStatus, StateSpan, WeldState } from './index.ts'

/**
 * Ingestion contract: how a cell delivers a weld record (spec R7).
 *
 * A cell opens a record, sends its samples in chunks and closes it. The link from a shop floor is
 * unreliable, so every call can be repeated safely and chunks may arrive in any order, including
 * after the record was closed.
 */

const IsoDateTime = z.iso.datetime({ offset: true })

/** Longest record accepted: one hour. */
const MAX_DURATION_MS = 3_600_000

export const IngestSample = z.object({
  tMs: z.number().int().min(0).max(MAX_DURATION_MS),
  current: z.number().nullable(),
  voltage: z.number().nullable(),
  wireFeedSpeed: z.number().nullable(),
  travelSpeed: z.number().nullable(),
  /** Null when the source reports no state timeline. */
  state: WeldState.nullable(),
})
export type IngestSample = z.infer<typeof IngestSample>

/** Sign-in of a cell on the demo deployment. A cell token can only ingest; it cannot read. */
export const DemoCellSessionRequest = z.object({
  tenant: z.string().min(1).max(64),
  cell: z.string().min(1).max(64),
})
export type DemoCellSessionRequest = z.infer<typeof DemoCellSessionRequest>

export const CellSession = z.object({
  accessToken: z.string(),
  expiresAt: IsoDateTime,
})
export type CellSession = z.infer<typeof CellSession>

export const OpenRecord = z.object({
  weldNo: z.string().regex(/^[A-Z0-9-]{3,32}$/),
  procedure: z.object({ code: z.string().min(1).max(64), revision: z.number().int().positive() }).nullable(),
  job: z.string().min(1).max(64),
  part: z.string().min(1).max(64),
  joint: z.string().min(1).max(64),
  pass: z.number().int().min(1).max(99),
  operator: z.string().min(1).max(64).nullable(),
  softwareVersion: z.string().min(1).max(32),
  /** Batch number of the welding wire. A sender that does not know it may leave it out. */
  wireBatch: z.string().min(1).max(32).nullable().default(null),
  startedAt: IsoDateTime,
  sampleIntervalMs: z.number().int().min(10).max(1000),
  video: z.object({ key: z.string().min(1).max(128), offsetMs: z.number().int().nullable() }).nullable(),
})
export type OpenRecord = z.infer<typeof OpenRecord>

export const RecordRef = z.object({
  uid: z.uuid(),
  /** False when this weld number was already open or closed: the call was a repeat. */
  created: z.boolean(),
})
export type RecordRef = z.infer<typeof RecordRef>

export const SampleChunk = z.object({
  /** The sender's own numbering, echoed in logs. The server does not depend on it or on arrival order. */
  seq: z.number().int().min(0),
  samples: z.array(IngestSample).min(1).max(500),
})
export type SampleChunk = z.infer<typeof SampleChunk>

export const ChunkReceipt = z.object({
  /** Readings stored for the first time. */
  stored: z.number().int(),
  /** Readings identical to ones already held: dropped, so a resend changes nothing (AC7.1). */
  repeated: z.number().int(),
  /** Readings that differ from ones already held for the same instant: stored beside them. */
  conflicting: z.number().int(),
  /** True when the record was already closed and this chunk caused a new evaluation (AC7.2). */
  reevaluated: z.boolean(),
})
export type ChunkReceipt = z.infer<typeof ChunkReceipt>

export const CloseRecord = z.object({
  durationMs: z.number().int().positive().max(MAX_DURATION_MS),
  /** Null when the source reports no state timeline. */
  stateSpans: z.array(StateSpan).max(2000).nullable(),
})
export type CloseRecord = z.infer<typeof CloseRecord>

export const RecordStatus = z.object({
  uid: z.uuid(),
  status: CheckStatus,
  evaluationNo: z.number().int(),
  revisedAfterLateData: z.boolean(),
})
export type RecordStatus = z.infer<typeof RecordStatus>

export const INGEST_ROUTES = {
  cellSession: '/v1/auth/demo-cell-session',
  open: '/v1/ingest/welds',
  chunks: '/v1/ingest/welds/:uid/chunks',
  close: '/v1/ingest/welds/:uid/close',
} as const
