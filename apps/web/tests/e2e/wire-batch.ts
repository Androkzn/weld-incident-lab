import type pg from 'pg'

/*
 * The small profile has 300 welds, too few for any pattern (D13 asks for 50 welds and 10 flagged ones on a
 * side). So this suite adds a wire batch that stands out. It goes to the second shop, because the tests of
 * the first one expect a queue without patterns.
 */
export const WIRE = { shop: 'harbour', batch: 'WB-9001', flagged: 12, welds: 60 } as const

/** Closed welds one minute apart, spread evenly over all cells. The first `flagged` have a current deviation. */
const ADD_WELDS = `
  WITH place AS (
    SELECT c.tenant_id, c.id AS cell_id, row_number() OVER (ORDER BY c.id) - 1 AS position,
           count(*) OVER () AS cells,
           (SELECT min(p.id) FROM wps p WHERE p.tenant_id = c.tenant_id) AS wps_id,
           (SELECT max(w.started_at) FROM weld w WHERE w.tenant_id = c.tenant_id) AS newest
      FROM cell c JOIN tenant t ON t.id = c.tenant_id WHERE t.slug = $1),
  added AS (
    INSERT INTO weld (tenant_id, cell_id, wps_id, weld_no, job, part, joint, pass, software_version, wire_batch,
                      started_at, duration_ms, closed_at, sample_interval_ms, check_status, check_scope,
                      longest_excursion_ms, severity, evaluation_no)
    SELECT p.tenant_id, p.cell_id, p.wps_id, $2 || i, 'J-1', 'SP-1', 'W1', 1, '1.0.0', $3,
           p.newest - i * interval '1 minute', 10000, now(), 50,
           CASE WHEN i <= $4 THEN 'out_of_window' ELSE 'in_window' END, 'partial', 0, 0, 1
      FROM generate_series(1, $5::int) i JOIN place p ON p.position = i % p.cells
    RETURNING id, tenant_id, check_status),
  evaluated AS (
    INSERT INTO weld_evaluation (tenant_id, weld_id, evaluation_no, rule_version, thresholds, windows,
                                 check_status, check_scope, longest_excursion_ms, samples_sha256)
    SELECT tenant_id, id, 1, 'e2e', '{}', '[]', check_status, 'partial', 0, 'x' FROM added
    RETURNING tenant_id, weld_id, check_status)
  INSERT INTO weld_check (tenant_id, weld_id, evaluation_no, parameter, status)
  SELECT tenant_id, weld_id, 1, 'current', check_status FROM evaluated`

/** The batch, and as many welds on the same cells for which no batch was recorded. */
export async function addWireBatch(owner: pg.ClientBase): Promise<void> {
  await owner.query(ADD_WELDS, [WIRE.shop, 'W-97', WIRE.batch, WIRE.flagged, WIRE.welds])
  await owner.query(ADD_WELDS, [WIRE.shop, 'W-98', null, 0, WIRE.welds])
}
