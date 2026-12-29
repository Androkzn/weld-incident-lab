import type pg from 'pg'
import type { ReferenceData } from '@weld/synth'

/** Database ids of the reference rows, looked up by the natural keys the generator uses. */
export type ReferenceIds = {
  tenant: (slug: string) => number
  cell: (tenant: string, name: string) => number
  procedure: (tenant: string, code: string, revision: number) => number
}

const key = (...parts: (string | number)[]): string => JSON.stringify(parts)

function lookup(ids: Map<string, number>, kind: string, naturalKey: string): number {
  const id = ids.get(naturalKey)
  if (id === undefined) throw new Error(`Unknown ${kind} in the generated data: ${naturalKey}`)
  return id
}

async function returnedId(client: pg.ClientBase, sql: string, values: unknown[]): Promise<number> {
  const result = await client.query<{ id: number }>(sql, values)
  const row = result.rows[0]
  if (!row) throw new Error('An upsert returned no id')
  return row.id
}

type Procedure = ReferenceData['procedures'][number]

/** One limit as text, at the 32-bit precision the database keeps. */
function limit(window: Procedure['windows'][number]): string {
  return key(window.state, window.parameter, Math.fround(window.min), Math.fround(window.max))
}

/**
 * Window limits are append-only: results already stored were reached with them (D12). Loading
 * different limits for the same revision is therefore an error, not an update.
 */
async function insertWindows(
  client: pg.ClientBase,
  tenantId: number,
  wpsId: number,
  procedure: Procedure,
): Promise<void> {
  for (const window of procedure.windows) {
    await client.query(
      `INSERT INTO wps_window (wps_id, tenant_id, state, parameter, min_value, max_value)
       VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (wps_id, state, parameter) DO NOTHING`,
      [wpsId, tenantId, window.state, window.parameter, window.min, window.max],
    )
  }
  const stored = await client.query<Procedure['windows'][number]>(
    `SELECT state, parameter, min_value AS min, max_value AS max FROM wps_window WHERE wps_id = $1`,
    [wpsId],
  )
  const existing = stored.rows.map(limit).sort()
  const wanted = procedure.windows.map(limit).sort()
  if (JSON.stringify(existing) !== JSON.stringify(wanted)) {
    throw new Error(
      `${procedure.tenant} ${procedure.code} revision ${procedure.revision} already has different window ` +
        'limits. Limits are never changed in place: publish a new revision.',
    )
  }
}

/** Inserts or refreshes every reference row. Safe to repeat: rows are matched by natural key. */
export async function upsertReference(
  client: pg.ClientBase,
  reference: ReferenceData,
): Promise<ReferenceIds> {
  const tenants = new Map<string, number>()
  const cells = new Map<string, number>()
  const procedures = new Map<string, number>()
  const tenantId = (slug: string) => lookup(tenants, 'tenant', key(slug))

  for (const row of reference.sourceClasses) {
    await client.query(
      `INSERT INTO source_class (code, label, parameters, has_state_timeline, has_video, assumption_note)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (code) DO UPDATE SET label = EXCLUDED.label, parameters = EXCLUDED.parameters,
         has_state_timeline = EXCLUDED.has_state_timeline, has_video = EXCLUDED.has_video,
         assumption_note = EXCLUDED.assumption_note`,
      [row.code, row.label, row.parameters, row.hasStateTimeline, row.hasVideo, row.assumptionNote],
    )
  }
  for (const row of reference.tenants) {
    const id = await returnedId(
      client,
      `INSERT INTO tenant (slug, name, time_zone) VALUES ($1, $2, $3)
       ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name, time_zone = EXCLUDED.time_zone RETURNING id`,
      [row.slug, row.name, row.timeZone],
    )
    tenants.set(key(row.slug), id)
  }
  for (const row of reference.cells) {
    const id = await returnedId(
      client,
      `INSERT INTO cell (tenant_id, name, site, source_class) VALUES ($1, $2, $3, $4)
       ON CONFLICT (tenant_id, name) DO UPDATE SET site = EXCLUDED.site, source_class = EXCLUDED.source_class
       RETURNING id`,
      [tenantId(row.tenant), row.name, row.site, row.sourceClass],
    )
    cells.set(key(row.tenant, row.name), id)
  }
  for (const row of reference.procedures) {
    const tenant = tenantId(row.tenant)
    const id = await returnedId(
      client,
      `INSERT INTO wps (tenant_id, code, revision, process, description) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (tenant_id, code, revision) DO UPDATE SET process = EXCLUDED.process,
         description = EXCLUDED.description
       RETURNING id`,
      [tenant, row.code, row.revision, row.process, row.description],
    )
    procedures.set(key(row.tenant, row.code, row.revision), id)
    await insertWindows(client, tenant, id, row)
  }

  return {
    tenant: tenantId,
    cell: (tenant, name) => lookup(cells, 'cell', key(tenant, name)),
    procedure: (tenant, code, revision) => lookup(procedures, 'procedure', key(tenant, code, revision)),
  }
}
