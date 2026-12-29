import { isDeepStrictEqual } from 'node:util'
import type pg from 'pg'
import type { EditPlaybook } from '@weld/contracts'
import { PLAYBOOKS, type ReferenceData } from '@weld/synth'
import type { ReferenceIds } from './reference.ts'

const STANDARD = 'standard'
const DEMO_PREFIX = 'demo:'

type Text = Pick<EditPlaybook, 'look' | 'steps' | 'example'>
type Stored = { standard: Text | null; editedByShop: boolean }

async function storedEntry(client: pg.ClientBase, tenantId: number, entry: EditPlaybook): Promise<Stored> {
  const result = await client.query<Text & { edited_by_id: string }>(
    `SELECT look, steps, example, edited_by_id FROM playbook_revision
      WHERE tenant_id = $1 AND dimension = $2 AND status = $3 AND finding IS NOT DISTINCT FROM $4
        AND NOT starts_with(edited_by_id, $5)
      ORDER BY id DESC`,
    [tenantId, entry.dimension, entry.status, entry.finding, DEMO_PREFIX],
  )
  const standard = result.rows.find((row) => row.edited_by_id === STANDARD)
  return {
    standard: standard ? { look: standard.look, steps: standard.steps, example: standard.example } : null,
    editedByShop: result.rows.some((row) => row.edited_by_id !== STANDARD),
  }
}

/**
 * Gives every shop the standard text it starts with (D15). A changed text arrives as a new revision, unless
 * the shop has edited that entry: the latest revision counts, so it would take the place of the shop's own.
 */
export async function upsertPlaybooks(
  client: pg.ClientBase,
  { tenants }: ReferenceData,
  ids: ReferenceIds,
): Promise<void> {
  for (const { slug } of tenants) {
    const tenantId = ids.tenant(slug)
    for (const entry of PLAYBOOKS[slug] ?? []) {
      const { look, steps, example } = entry
      const { standard, editedByShop } = await storedEntry(client, tenantId, entry)
      if (editedByShop || isDeepStrictEqual(standard, { look, steps, example })) continue
      await client.query(
        `INSERT INTO playbook_revision (tenant_id, dimension, status, finding, look, steps, example, edited_by_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [tenantId, entry.dimension, entry.status, entry.finding, look, steps, example, STANDARD],
      )
    }
  }
}
