-- What a shop does about a kind of pattern (D15). Data and not code, because every shop has its own. Editing
-- adds a revision, the latest one counts. The standard text a shop starts with is loaded with its cells.
CREATE TABLE playbook_revision (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id    int NOT NULL REFERENCES tenant,
  dimension    text NOT NULL CHECK (dimension IN ('cell', 'software', 'procedure')),
  status       text NOT NULL CHECK (status IN ('out_of_window', 'not_verifiable')),
  -- A signal or a reason. NULL for the general entry.
  finding      text,
  look         text CHECK (char_length(look) BETWEEN 1 AND 300),
  steps        text[] NOT NULL CHECK (cardinality(steps) BETWEEN 1 AND 6),
  example      text CHECK (char_length(example) BETWEEN 1 AND 300),
  -- Name shown to people, and the token subject it belongs to. NULL and 'standard' for the standard text.
  edited_by    text,
  edited_by_id text NOT NULL,
  edited_at    timestamptz NOT NULL DEFAULT now(),
  CHECK ((look IS NULL) = (finding IS NOT NULL) AND (example IS NULL) = (finding IS NOT NULL)),
  CHECK ((edited_by IS NULL) = (edited_by_id = 'standard'))
);
CREATE INDEX playbook_revision_latest
  ON playbook_revision (tenant_id, dimension, status, finding, id DESC);

CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON playbook_revision
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER append_only_truncate BEFORE TRUNCATE ON playbook_revision
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();

ALTER TABLE playbook_revision ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON playbook_revision
  USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());

GRANT SELECT, INSERT ON playbook_revision TO weld_app;
