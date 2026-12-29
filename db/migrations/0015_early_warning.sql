-- How far each signal in window stayed from its limits (D14), in percent of the window width. It serves the
-- early warning only and decides nothing about a weld. A table of its own, so that stored results stay as
-- they are: append-only like them, one row per signal in window of an evaluation.
CREATE TABLE weld_margin (
  tenant_id     int NOT NULL REFERENCES tenant,
  weld_id       bigint NOT NULL,
  evaluation_no int NOT NULL,
  parameter     text NOT NULL CHECK (parameter IN ('current', 'voltage', 'wire_feed_speed', 'travel_speed')),
  above_pct     real NOT NULL,
  below_pct     real NOT NULL,
  PRIMARY KEY (weld_id, evaluation_no, parameter),
  FOREIGN KEY (weld_id, evaluation_no) REFERENCES weld_evaluation
);

CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON weld_margin
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER append_only_truncate BEFORE TRUNCATE ON weld_margin
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();

ALTER TABLE weld_margin ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON weld_margin
  USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());

GRANT SELECT ON weld_margin TO weld_app;
GRANT SELECT, INSERT ON weld_margin TO weld_ingest;
