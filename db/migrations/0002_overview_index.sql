-- The overview (AC0.1) counts every listed weld of a tenant. Over all time that was a sequential scan of
-- the table followed by a sort by cell that spilled to disk: p95 198 ms for 134,000 welds. This index
-- holds every column the query reads, already ordered by cell, so the table is not touched and that sort
-- is not needed. Measurements and plans: docs/performance.md.
CREATE INDEX weld_overview ON weld (tenant_id, cell_id)
  INCLUDE (wps_id, urgency, needs_review, check_scope, started_at)
  WHERE closed_at IS NOT NULL;
