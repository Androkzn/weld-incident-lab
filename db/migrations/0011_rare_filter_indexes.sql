-- Three filters of the queue match few welds: reviewed, not linked to a procedure, has video (AC1.3). A scan
-- in queue order passes over every weld that does not match, so the time grew with the number of welds: a
-- page that matches nothing took 18 ms with 134,000 welds of a tenant and 309 ms with 1.3 million. With
-- these indexes it takes 1 to 3 ms at both sizes. Measurements: docs/scaling.md.
-- They hold only the welds that match, so they stay small and most new records do not touch them.
-- Building them blocks writes to weld, not reads: 60 ms for 210,000 welds on the development machine.
CREATE INDEX weld_queue_reviewed ON weld
  (tenant_id, urgency DESC, longest_excursion_ms DESC, started_at DESC, id DESC)
  WHERE closed_at IS NOT NULL AND NOT needs_review;
CREATE INDEX weld_queue_unlinked ON weld
  (tenant_id, urgency DESC, longest_excursion_ms DESC, started_at DESC, id DESC)
  WHERE closed_at IS NOT NULL AND wps_id IS NULL;
CREATE INDEX weld_queue_video ON weld
  (tenant_id, urgency DESC, longest_excursion_ms DESC, started_at DESC, id DESC)
  WHERE closed_at IS NOT NULL AND video_key IS NOT NULL;
