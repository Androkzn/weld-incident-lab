import {
  Finding,
  NotVerifiableReason,
  Parameter,
  type EditPlaybook,
  type FlaggedStatus,
  type Playbook,
  type PlaybookEntry,
} from '@weld/contracts'
import type pg from 'pg'
import type { Principal } from '../auth/tokens.ts'
import { DEMO_SUBJECT_PREFIX } from '../domain/notes.ts'
import { invalidRequest } from '../errors.ts'
import { recordAudit } from './audit.ts'
import type { ReadContext } from './detail.ts'

/** Author of the text a shop starts with. */
const STANDARD_AUTHOR = 'standard'

type RevisionRow = Omit<PlaybookEntry, 'edited'> & {
  id: string
  edited_by: string | null
  edited_by_id: string
  edited_at: Date
}

const COLUMNS = 'id, dimension, status, finding, look, steps, example, edited_by, edited_by_id, edited_at'

const FINDINGS_OF: Record<FlaggedStatus, readonly Finding[]> = {
  out_of_window: Parameter.options,
  not_verifiable: NotVerifiableReason.options,
}

const toEntry = (row: RevisionRow): PlaybookEntry => ({
  dimension: row.dimension,
  status: row.status,
  finding: row.finding,
  look: row.look,
  steps: row.steps,
  example: row.example,
  edited:
    row.edited_by_id === STANDARD_AUTHOR || row.edited_by === null
      ? null
      : { by: row.edited_by, at: row.edited_at.toISOString() },
})

/**
 * The latest revision of each entry (D15), the general one before those for single findings. On the public
 * site an edit counts for the visitor who made it alone (AC19.3), so the revision before it stays in force
 * for the others.
 */
export async function playbook(client: pg.PoolClient, context: ReadContext): Promise<Playbook> {
  const result = await client.query<RevisionRow>(
    `SELECT * FROM (
       SELECT DISTINCT ON (dimension, status, finding) ${COLUMNS}
         FROM playbook_revision
        WHERE NOT ($1 AND starts_with(edited_by_id, $2) AND edited_by_id <> $3)
        ORDER BY dimension, status, finding, id DESC) AS latest
      ORDER BY array_position(ARRAY['cell', 'software', 'procedure', 'wire'], dimension),
               array_position(ARRAY['out_of_window', 'not_verifiable'], status),
               finding IS NOT NULL, array_position($4::text[], finding)`,
    [context.hideDemoNotes, DEMO_SUBJECT_PREFIX, context.viewer.sub, Finding.options],
  )
  return { entries: result.rows.map(toEntry) }
}

/** Adds a revision; the ones before stay (AC19.2). Must run in a `write` transaction. */
export async function editPlaybook(
  client: pg.PoolClient,
  { tenantId, principal, body }: { tenantId: number; principal: Principal; body: EditPlaybook },
): Promise<PlaybookEntry> {
  const { dimension, status, finding, look, steps, example } = body
  if (finding !== null && !FINDINGS_OF[status].includes(finding)) {
    throw invalidRequest('This finding does not belong to this status.')
  }
  const inserted = await client.query<RevisionRow>(
    `INSERT INTO playbook_revision (tenant_id, dimension, status, finding, look, steps, example, edited_by,
                                    edited_by_id, edited_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, clock_timestamp())
     RETURNING ${COLUMNS}`,
    [tenantId, dimension, status, finding, look, steps, example, principal.name, principal.sub],
  )
  const [row] = inserted.rows
  if (!row) throw new Error('The playbook revision was not stored')
  await recordAudit(client, {
    tenantId,
    actor: principal,
    action: 'playbook_edited',
    detail: { revisionId: row.id, dimension, status, finding },
  })
  return toEntry(row)
}
