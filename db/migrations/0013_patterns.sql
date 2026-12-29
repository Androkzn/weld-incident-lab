-- Patterns (D13) count the welds of a period by cell, procedure and software version. The index of the
-- overview gets the columns this needs, so that welds in window are counted without the table.
DROP INDEX weld_overview;
CREATE INDEX weld_overview ON weld (tenant_id, cell_id)
  INCLUDE (wps_id, urgency, needs_review, check_scope, started_at, software_version)
  WHERE closed_at IS NOT NULL;

-- A pattern opens the queue filtered by its version, in queue order. It also lists the versions there are.
CREATE INDEX weld_queue_by_software ON weld
  (tenant_id, software_version, urgency DESC, severity DESC, started_at DESC, id DESC)
  WHERE closed_at IS NOT NULL;
