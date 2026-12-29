-- The batch of welding wire a weld was made with. One bad batch shows on several cells at once, so patterns
-- (D13) compare it too. Null when the source did not record it.
ALTER TABLE weld ADD COLUMN wire_batch text CHECK (char_length(wire_batch) BETWEEN 1 AND 32);

ALTER TABLE pattern_closing DROP CONSTRAINT pattern_closing_dimension_check;
ALTER TABLE pattern_closing ADD CONSTRAINT pattern_closing_dimension_check
  CHECK (dimension IN ('cell', 'software', 'procedure', 'wire'));

ALTER TABLE playbook_revision DROP CONSTRAINT playbook_revision_dimension_check;
ALTER TABLE playbook_revision ADD CONSTRAINT playbook_revision_dimension_check
  CHECK (dimension IN ('cell', 'software', 'procedure', 'wire'));

-- As in 0013: welds in window are counted from this index, without the table.
DROP INDEX weld_overview;
CREATE INDEX weld_overview ON weld (tenant_id, cell_id)
  INCLUDE (wps_id, urgency, needs_review, check_scope, started_at, software_version, wire_batch)
  WHERE closed_at IS NOT NULL;

-- A pattern opens the queue filtered by its batch, in queue order. It also lists the batches there are.
CREATE INDEX weld_queue_by_wire ON weld
  (tenant_id, wire_batch, urgency DESC, severity DESC, started_at DESC, id DESC)
  WHERE closed_at IS NOT NULL AND wire_batch IS NOT NULL;
