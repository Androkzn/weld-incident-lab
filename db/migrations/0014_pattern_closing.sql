-- A cause that was found and fixed (AC17.1). It closes the pattern for the welds seen so far: the next ones
-- are compared on their own, so a fault that comes back is named again. Append-only, like every decision.
CREATE TABLE pattern_closing (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id       int NOT NULL REFERENCES tenant,
  status          text NOT NULL CHECK (status IN ('out_of_window', 'not_verifiable')),
  dimension       text NOT NULL CHECK (dimension IN ('cell', 'software', 'procedure')),
  -- The id of the cell or procedure, or the software version.
  value           text NOT NULL,
  -- Start of the newest weld that counted when it was closed.
  seen_until      timestamptz NOT NULL,
  note            text NOT NULL CHECK (char_length(note) BETWEEN 1 AND 500),
  -- Name shown to people, and the token subject it belongs to.
  closed_by       text NOT NULL,
  closed_by_id    text NOT NULL,
  idempotency_key text NOT NULL,
  body_hash       text NOT NULL,
  closed_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, idempotency_key)
);

CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON pattern_closing
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER append_only_truncate BEFORE TRUNCATE ON pattern_closing
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();

ALTER TABLE pattern_closing ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pattern_closing
  USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());

-- The ingestion service has no business here (AC6.5).
GRANT SELECT, INSERT ON pattern_closing TO weld_app;
