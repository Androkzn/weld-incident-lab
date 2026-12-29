-- Queue order (AC1.1): severity instead of the longest excursion. A slight drift of three seconds used to
-- stand above a deep drop of half a second, and a weld flagged only by its share outside (D8a) stood last,
-- because it has no excursion.
-- Severity (D8b) is the time outside the window multiplied by the furthest reading in window widths.
ALTER TABLE weld ADD COLUMN severity int NOT NULL DEFAULT 0 CHECK (severity >= 0);
GRANT UPDATE (severity) ON weld TO weld_ingest;

-- Dropped first, so that the update below does not maintain them.
DROP INDEX weld_queue, weld_queue_open, weld_queue_by_cell, weld_queue_by_wps,
           weld_queue_reviewed, weld_queue_unlinked, weld_queue_video;

-- Stored records get it from their stored results, because raw samples may have expired. A check without a
-- depth (D8a, or a window without width) counts as one window width: rather too high than overlooked.
UPDATE weld w
   SET severity = s.severity
  FROM (SELECT c.weld_id, c.evaluation_no,
               max(round(round(c.outside_pct::float8 * c.ticks_valid / 100) * x.sample_interval_ms
                         * coalesce(c.worst_deviation_pct::float8, 100) / 100))::int AS severity
          FROM weld_check c
          JOIN weld x ON x.id = c.weld_id AND x.evaluation_no = c.evaluation_no
         WHERE c.status = 'out_of_window'
         GROUP BY c.weld_id, c.evaluation_no) s
 WHERE w.id = s.weld_id AND w.evaluation_no = s.evaluation_no;

-- The same indexes as in 0001 and 0011, in the new order.
CREATE INDEX weld_queue ON weld
  (tenant_id, urgency DESC, severity DESC, started_at DESC, id DESC) WHERE closed_at IS NOT NULL;
CREATE INDEX weld_queue_open ON weld
  (tenant_id, urgency DESC, severity DESC, started_at DESC, id DESC)
  WHERE closed_at IS NOT NULL AND needs_review;
CREATE INDEX weld_queue_by_cell ON weld
  (tenant_id, cell_id, urgency DESC, severity DESC, started_at DESC, id DESC) WHERE closed_at IS NOT NULL;
CREATE INDEX weld_queue_by_wps ON weld
  (tenant_id, wps_id, urgency DESC, severity DESC, started_at DESC, id DESC) WHERE closed_at IS NOT NULL;
CREATE INDEX weld_queue_reviewed ON weld
  (tenant_id, urgency DESC, severity DESC, started_at DESC, id DESC)
  WHERE closed_at IS NOT NULL AND NOT needs_review;
CREATE INDEX weld_queue_unlinked ON weld
  (tenant_id, urgency DESC, severity DESC, started_at DESC, id DESC)
  WHERE closed_at IS NOT NULL AND wps_id IS NULL;
CREATE INDEX weld_queue_video ON weld
  (tenant_id, urgency DESC, severity DESC, started_at DESC, id DESC)
  WHERE closed_at IS NOT NULL AND video_key IS NOT NULL;
