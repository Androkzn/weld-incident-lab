-- What the early warning (D14) reads: one row per day, cell and signal. Before, each request read the margins of
-- every weld ever stored and sorted those of four weeks. Derived from weld_margin, so it can always be built again.
-- A day is one of the shop's own time zone: after a change of tenant.time_zone the days have to be built again.
CREATE TABLE weld_margin_day (
  tenant_id  int NOT NULL REFERENCES tenant,
  day        date NOT NULL,
  cell_id    int NOT NULL REFERENCES cell,
  parameter  text NOT NULL CHECK (parameter IN ('current', 'voltage', 'wire_feed_speed', 'travel_speed')),
  -- Welds with a margin for this signal, and welds of the cell that day with a margin for any signal.
  welds      int NOT NULL,
  cell_welds int NOT NULL,
  -- What nine in ten of its welds had at least, to the upper and to the lower limit.
  above_pct  double precision NOT NULL,
  below_pct  double precision NOT NULL,
  PRIMARY KEY (tenant_id, day, cell_id, parameter)
);

ALTER TABLE weld_margin_day ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON weld_margin_day
  USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());

-- Counts the days of these welds again. The 10th percentile cannot be carried forward from the old value, and
-- late data can change any weld of a day, so a day is always counted as a whole. It is a few dozen welds.
CREATE FUNCTION refresh_margin_days(weld_ids bigint[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  changed record;
BEGIN
  FOR changed IN
    SELECT DISTINCT w.tenant_id, w.cell_id, (w.started_at AT TIME ZONE t.time_zone)::date AS day, t.time_zone
      FROM weld w JOIN tenant t ON t.id = w.tenant_id
     WHERE w.id = ANY(weld_ids)
     ORDER BY 1, 2, 3
  LOOP
    -- Two welds of one day may close at the same moment. The second waits here and then sees the first.
    PERFORM pg_advisory_xact_lock(
      hashtextextended(format('margin day %s %s %s', changed.tenant_id, changed.cell_id, changed.day), 0));
    DELETE FROM weld_margin_day d
     WHERE d.tenant_id = changed.tenant_id AND d.day = changed.day AND d.cell_id = changed.cell_id;
    INSERT INTO weld_margin_day (tenant_id, day, cell_id, parameter, welds, cell_welds, above_pct, below_pct)
    WITH measured AS (
      SELECT w.id, m.parameter, m.above_pct, m.below_pct
        FROM weld w JOIN weld_margin m ON m.weld_id = w.id AND m.evaluation_no = w.evaluation_no
       WHERE w.tenant_id = changed.tenant_id AND w.cell_id = changed.cell_id AND w.closed_at IS NOT NULL
         AND w.started_at >= changed.day::timestamp AT TIME ZONE changed.time_zone
         AND w.started_at < (changed.day + 1)::timestamp AT TIME ZONE changed.time_zone
    )
    SELECT changed.tenant_id, changed.day, changed.cell_id, parameter, count(*),
           (SELECT count(DISTINCT id) FROM measured),
           percentile_cont(0.1) WITHIN GROUP (ORDER BY above_pct),
           percentile_cont(0.1) WITHIN GROUP (ORDER BY below_pct)
      FROM measured
     GROUP BY parameter;
  END LOOP;
END $$;

GRANT SELECT ON weld_margin_day TO weld_app;
GRANT SELECT, INSERT, DELETE ON weld_margin_day TO weld_ingest;
REVOKE EXECUTE ON FUNCTION refresh_margin_days(bigint[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION refresh_margin_days(bigint[]) TO weld_ingest;

-- The days that are already stored, all in one statement.
INSERT INTO weld_margin_day (tenant_id, day, cell_id, parameter, welds, cell_welds, above_pct, below_pct)
WITH measured AS (
  SELECT w.tenant_id, (w.started_at AT TIME ZONE t.time_zone)::date AS day, w.cell_id, w.id, m.parameter,
         m.above_pct, m.below_pct
    FROM weld w
    JOIN tenant t ON t.id = w.tenant_id
    JOIN weld_margin m ON m.weld_id = w.id AND m.evaluation_no = w.evaluation_no
   WHERE w.closed_at IS NOT NULL
), cell_day AS (
  SELECT tenant_id, day, cell_id, count(DISTINCT id) AS welds FROM measured GROUP BY 1, 2, 3
)
SELECT m.tenant_id, m.day, m.cell_id, m.parameter, count(*), c.welds,
       percentile_cont(0.1) WITHIN GROUP (ORDER BY m.above_pct),
       percentile_cont(0.1) WITHIN GROUP (ORDER BY m.below_pct)
  FROM measured m JOIN cell_day c USING (tenant_id, day, cell_id)
 GROUP BY m.tenant_id, m.day, m.cell_id, m.parameter, c.welds;
