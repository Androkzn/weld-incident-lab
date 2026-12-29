import { EvidencePackage, type SignedEvidencePackage } from '@weld/contracts'
import type pg from 'pg'
import type { Tokens } from '../auth/tokens.ts'
import { recordAudit, weldAuditTrail } from './audit.ts'
import { weldDetail, type ReadContext } from './detail.ts'
import { readSamples, samplesDigest, type SampleLocation } from './samples.ts'

/** AC5.2. */
export const EVIDENCE_STATEMENT =
  'Supporting process evidence for one weld ID, built from synthetic data. It is not a code-compliant ' +
  'weld record, not an inspection result and not a judgement of weld quality. "In window" means only ' +
  'that no excursion was found in the parameters this source measures.'

/** AC5.1: whether the samples still held are the ones the evaluation read. */
async function samplesStillMatch(
  client: pg.PoolClient,
  location: SampleLocation,
  digest: string,
): Promise<boolean> {
  return samplesDigest(await readSamples(client, location)) === digest
}

/** Must run in an `export` transaction, so that the document is one snapshot of the record. */
export async function evidencePackage(
  client: pg.PoolClient,
  input: { tenantId: number; uid: string; context: ReadContext },
): Promise<EvidencePackage> {
  const { tenantId, uid, context } = input
  const { location, detail } = await weldDetail(client, uid, context)
  // Recorded before the trail is read, so the document shows its own export (spec AC6.4).
  await recordAudit(client, {
    tenantId,
    actor: context.viewer,
    action: 'evidence_exported',
    weldId: location.weldId,
  })
  // Parsed here, so that what gets signed is exactly what the response carries.
  return EvidencePackage.parse({
    schemaVersion: '1',
    statement: EVIDENCE_STATEMENT,
    generatedAt: new Date().toISOString(),
    generatedBy: context.viewer.name,
    weld: detail,
    rawSamplesMatchDigest: detail.rawAvailable
      ? await samplesStillMatch(client, location, detail.evaluation.samplesSha256)
      : null,
    auditTrail: await weldAuditTrail(client, location.weldId),
  })
}

/** AC5.3: verifiable long after the export, with the published key. */
export async function signPackage(tokens: Tokens, document: EvidencePackage): Promise<SignedEvidencePackage> {
  return { document, jws: await tokens.signDocument(JSON.stringify(document)) }
}
