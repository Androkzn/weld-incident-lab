import type pg from 'pg'

/**
 * The two reads the schema is designed around. Kept here so the plan tests and any measurement ask
 * the database the same question.
 */

/** One keyset page of the review queue (AC1.1, AC1.3). */
export const QUEUE_PAGE_SQL = `SELECT id FROM weld
WHERE tenant_id = $1 AND closed_at IS NOT NULL
  AND (urgency, longest_excursion_ms, started_at, id) < ($2, $3, $4, $5)
ORDER BY urgency DESC, longest_excursion_ms DESC, started_at DESC, id DESC
LIMIT 50`

/** The raw samples of one weld. recorded_on is what lets the planner skip every other month. */
export const WELD_SAMPLES_SQL = `SELECT t_ms, variant, current_a, voltage_v, wire_feed_mpm, travel_mm_s, state
FROM weld_sample
WHERE tenant_id = $1 AND recorded_on = $2 AND weld_id = $3
ORDER BY t_ms, variant`

export type PlanNode = {
  'Node Type': string
  'Relation Name'?: string
  'Index Name'?: string
  Plans?: PlanNode[]
}

/** Every node of the plan the server would use, parents first. */
export async function planNodes(client: pg.ClientBase, sql: string, values: unknown[]): Promise<PlanNode[]> {
  const result = await client.query<{ 'QUERY PLAN': { Plan: PlanNode }[] }>(
    `EXPLAIN (FORMAT JSON) ${sql}`,
    values,
  )
  const root = result.rows[0]?.['QUERY PLAN'][0]?.Plan
  if (!root) throw new Error('EXPLAIN returned no plan')
  const flatten = (node: PlanNode): PlanNode[] => [node, ...(node.Plans ?? []).flatMap(flatten)]
  return flatten(root)
}
