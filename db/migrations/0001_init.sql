-- Weld Review schema, version 1.
-- Conventions: every tenant-scoped table carries tenant_id and a row-level security policy.
-- Two application roles, so that the service people use cannot alter evidence:
--   weld_app     reads everything, writes decisions and audit events
--   weld_ingest  writes records and results, cannot touch decisions
-- Both set app.tenant_id per transaction.
-- Procedures' windows, evaluations, results, decisions and audit events are append-only.

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['weld_app', 'weld_ingest'] LOOP
    BEGIN
      EXECUTE format('CREATE ROLE %I NOLOGIN', r);
    EXCEPTION
      -- Roles are shared by the whole cluster: another database may have created it, or be doing so.
      WHEN duplicate_object OR unique_violation THEN NULL;
    END;
  END LOOP;
END $$;

-- Tenant of the current transaction. NULL when unset, so every policy fails closed.
CREATE FUNCTION app_tenant_id() RETURNS int
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT nullif(current_setting('app.tenant_id', true), '')::int $$;

CREATE FUNCTION forbid_change() RETURNS trigger
  LANGUAGE plpgsql
  AS $$ BEGIN
    RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'integrity_constraint_violation';
  END $$;

CREATE TABLE tenant (
  id   int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  -- IANA name. A shop's day starts at its own midnight, not at 00:00 UTC.
  time_zone text NOT NULL DEFAULT 'UTC'
);

-- What each kind of equipment can evidence. Assumptions are data so they can be corrected in one place.
CREATE TABLE source_class (
  code               text PRIMARY KEY CHECK (code IN ('adaptive_robot', 'pipe_cobot', 'sensor_package')),
  label              text NOT NULL,
  parameters         text[] NOT NULL,
  has_state_timeline boolean NOT NULL,
  has_video          boolean NOT NULL,
  assumption_note    text NOT NULL
);

CREATE TABLE cell (
  id           int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id    int NOT NULL REFERENCES tenant,
  name         text NOT NULL,
  site         text NOT NULL,
  source_class text NOT NULL REFERENCES source_class,
  UNIQUE (tenant_id, name),
  UNIQUE (tenant_id, id)
);

CREATE TABLE wps (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id   int NOT NULL REFERENCES tenant,
  code        text NOT NULL,
  revision    int NOT NULL CHECK (revision > 0),
  process     text NOT NULL,
  description text NOT NULL DEFAULT '',
  UNIQUE (tenant_id, code, revision),
  UNIQUE (tenant_id, id)
);

CREATE TABLE wps_window (
  wps_id    int NOT NULL,
  tenant_id int NOT NULL,
  state     text NOT NULL CHECK (state IN ('steady', 'tack', 'gap')),
  parameter text NOT NULL CHECK (parameter IN ('current', 'voltage', 'wire_feed_speed', 'travel_speed')),
  min_value real NOT NULL,
  max_value real NOT NULL,
  CHECK (min_value < max_value),
  PRIMARY KEY (wps_id, state, parameter),
  FOREIGN KEY (tenant_id, wps_id) REFERENCES wps (tenant_id, id)
);

CREATE TABLE weld (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  uid                uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  tenant_id          int NOT NULL REFERENCES tenant,
  cell_id            int NOT NULL,
  wps_id             int,
  weld_no            text NOT NULL,
  job                text NOT NULL,
  part               text NOT NULL,
  joint              text NOT NULL,
  pass               smallint NOT NULL CHECK (pass > 0),
  operator           text,
  software_version   text NOT NULL,
  started_at         timestamptz NOT NULL,
  -- NULL until the record is closed.
  duration_ms        int CHECK (duration_ms > 0),
  closed_at          timestamptz,
  sample_interval_ms smallint NOT NULL CHECK (sample_interval_ms > 0),
  -- UTC date of started_at; partition key of the raw samples.
  recorded_on        date NOT NULL GENERATED ALWAYS AS ((started_at AT TIME ZONE 'UTC')::date) STORED,
  raw_available      boolean NOT NULL DEFAULT true,
  video_key          text,
  -- Weld time = clip time + offset. NULL means it was never measured.
  video_offset_ms    int,
  last_ingested_at   timestamptz NOT NULL DEFAULT now(),

  -- Summary of the latest evaluation. Derived; the source of truth is weld_evaluation.
  evaluation_no      int NOT NULL DEFAULT 0,
  check_status       text NOT NULL DEFAULT 'not_verifiable'
                     CHECK (check_status IN ('out_of_window', 'not_verifiable', 'in_window')),
  -- Lets the queue use one descending index.
  urgency            smallint NOT NULL GENERATED ALWAYS AS (
                       CASE check_status WHEN 'out_of_window' THEN 2 WHEN 'not_verifiable' THEN 1 ELSE 0 END
                     ) STORED,
  check_scope        text NOT NULL DEFAULT 'full' CHECK (check_scope IN ('full', 'partial')),
  longest_excursion_ms int NOT NULL DEFAULT 0,
  revised_after_late_data boolean NOT NULL DEFAULT false,

  -- Latest decision and the evaluation it was made on. Derived; the source of truth is review.
  review_decision    text CHECK (review_decision IN ('inspect', 'accept', 'needs_data')),
  review_evaluation_no int,
  -- A decision covers the evaluation the reviewer saw. A newer evaluation reopens the weld (AC4.5).
  needs_review       boolean NOT NULL GENERATED ALWAYS AS (review_evaluation_no IS DISTINCT FROM evaluation_no) STORED,

  CHECK ((closed_at IS NULL) OR (duration_ms IS NOT NULL AND evaluation_no > 0)),
  CHECK ((review_decision IS NULL) = (review_evaluation_no IS NULL)),
  -- Composite keys, so a weld cannot point at another tenant's cell or procedure.
  FOREIGN KEY (tenant_id, cell_id) REFERENCES cell (tenant_id, id),
  FOREIGN KEY (tenant_id, wps_id) REFERENCES wps (tenant_id, id),
  UNIQUE (tenant_id, weld_no)
);

-- Queue order (AC1.1): urgency, longest excursion, newest. All descending, so a row-value keyset
-- works. Open records are not in the queue. The second index is the default view: what still needs a
-- decision, without stepping over everything already decided.
CREATE INDEX weld_queue ON weld
  (tenant_id, urgency DESC, longest_excursion_ms DESC, started_at DESC, id DESC) WHERE closed_at IS NOT NULL;
CREATE INDEX weld_queue_open ON weld
  (tenant_id, urgency DESC, longest_excursion_ms DESC, started_at DESC, id DESC)
  WHERE closed_at IS NOT NULL AND needs_review;
CREATE INDEX weld_queue_by_cell ON weld
  (tenant_id, cell_id, urgency DESC, longest_excursion_ms DESC, started_at DESC, id DESC) WHERE closed_at IS NOT NULL;
CREATE INDEX weld_queue_by_wps ON weld
  (tenant_id, wps_id, urgency DESC, longest_excursion_ms DESC, started_at DESC, id DESC) WHERE closed_at IS NOT NULL;
CREATE INDEX weld_by_time ON weld (tenant_id, started_at DESC);
CREATE INDEX weld_by_job ON weld (tenant_id, job);

-- Raw telemetry. No foreign key to weld: partitions are bulk-loaded and dropped for retention.
CREATE TABLE weld_sample (
  tenant_id     int NOT NULL,
  recorded_on   date NOT NULL,
  weld_id       bigint NOT NULL,
  t_ms          int NOT NULL,
  -- Numbers differing readings received for the same instant; 0 is the first. An identical resend
  -- is not stored. Ingestion stays idempotent and a conflict stays visible to any re-evaluation.
  variant       smallint NOT NULL DEFAULT 0 CHECK (variant >= 0),
  current_a     real,
  voltage_v     real,
  wire_feed_mpm real,
  travel_mm_s   real,
  -- 0 steady, 1 tack, 2 gap. NULL when the source reports no state timeline.
  state         smallint CHECK (state BETWEEN 0 AND 2),
  PRIMARY KEY (recorded_on, weld_id, t_ms, variant)
) PARTITION BY RANGE (recorded_on);

-- Runs as the owner, so ingestion can open a new month without the right to create tables.
CREATE FUNCTION ensure_sample_partition(month date) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
  AS $$
  DECLARE
    first_day date := date_trunc('month', month)::date;
    next_month date := (date_trunc('month', month) + interval '1 month')::date;
  BEGIN
    IF to_regclass('public.weld_sample_' || to_char(first_day, 'YYYY_MM')) IS NOT NULL THEN
      RETURN;
    END IF;
    EXECUTE format(
      'CREATE TABLE IF NOT EXISTS public.%I PARTITION OF public.weld_sample FOR VALUES FROM (%L) TO (%L)',
      'weld_sample_' || to_char(first_day, 'YYYY_MM'), first_day, next_month
    );
  END $$;

CREATE TABLE weld_state_span (
  tenant_id int NOT NULL REFERENCES tenant,
  weld_id   bigint NOT NULL REFERENCES weld,
  state     text NOT NULL CHECK (state IN ('steady', 'tack', 'gap')),
  start_ms  int NOT NULL,
  end_ms    int NOT NULL,
  CHECK (start_ms < end_ms),
  PRIMARY KEY (weld_id, start_ms)
);

-- One row per evaluation, with everything needed to reproduce it: the rule, the limits as they were
-- and a digest of the samples it read. A re-evaluation adds a row (D12).
CREATE TABLE weld_evaluation (
  tenant_id            int NOT NULL REFERENCES tenant,
  weld_id              bigint NOT NULL REFERENCES weld,
  evaluation_no        int NOT NULL CHECK (evaluation_no > 0),
  rule_version         text NOT NULL,
  thresholds           jsonb NOT NULL,
  windows              jsonb NOT NULL,
  check_status         text NOT NULL CHECK (check_status IN ('out_of_window', 'not_verifiable', 'in_window')),
  check_scope          text NOT NULL CHECK (check_scope IN ('full', 'partial')),
  longest_excursion_ms int NOT NULL,
  samples_sha256       text NOT NULL,
  computed_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (weld_id, evaluation_no)
);

-- One row per parameter per evaluation.
CREATE TABLE weld_check (
  id                   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id            int NOT NULL REFERENCES tenant,
  weld_id              bigint NOT NULL,
  evaluation_no        int NOT NULL,
  parameter            text NOT NULL CHECK (parameter IN ('current', 'voltage', 'wire_feed_speed', 'travel_speed')),
  status               text NOT NULL CHECK (status IN ('out_of_window', 'not_verifiable', 'in_window', 'not_in_scope')),
  reason               text CHECK (reason IN (
                         'sampling_too_slow', 'samples_after_end', 'no_window_defined',
                         'conflicting_samples', 'telemetry_gap', 'insufficient_coverage')),
  coverage_pct         real,
  outside_pct          real,
  ticks_expected       int NOT NULL DEFAULT 0,
  ticks_valid          int NOT NULL DEFAULT 0,
  conflict_count       int NOT NULL DEFAULT 0,
  longest_gap_ms       int NOT NULL DEFAULT 0,
  excursion_count      int NOT NULL DEFAULT 0,
  longest_excursion_ms int NOT NULL DEFAULT 0,
  worst_deviation_pct  real,
  CHECK ((status = 'not_verifiable') = (reason IS NOT NULL)),
  FOREIGN KEY (weld_id, evaluation_no) REFERENCES weld_evaluation,
  UNIQUE (weld_id, evaluation_no, parameter)
);

CREATE TABLE weld_excursion (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id     int NOT NULL REFERENCES tenant,
  weld_id       bigint NOT NULL,
  evaluation_no int NOT NULL,
  parameter     text NOT NULL CHECK (parameter IN ('current', 'voltage', 'wire_feed_speed', 'travel_speed')),
  state         text NOT NULL CHECK (state IN ('steady', 'tack', 'gap')),
  start_ms      int NOT NULL,
  end_ms        int NOT NULL,
  direction     text NOT NULL CHECK (direction IN ('above', 'below')),
  extreme_value real NOT NULL,
  limit_value   real NOT NULL,
  FOREIGN KEY (weld_id, evaluation_no) REFERENCES weld_evaluation
);
CREATE INDEX weld_excursion_by_weld ON weld_excursion (weld_id, evaluation_no);

-- Where the record cannot rule an excursion out. Times are the first and last tick.
CREATE TABLE weld_unverified_span (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id     int NOT NULL REFERENCES tenant,
  weld_id       bigint NOT NULL,
  evaluation_no int NOT NULL,
  parameter     text NOT NULL CHECK (parameter IN ('current', 'voltage', 'wire_feed_speed', 'travel_speed')),
  start_ms      int NOT NULL,
  end_ms        int NOT NULL,
  reason        text NOT NULL CHECK (reason IN ('no_window_defined', 'conflicting_samples', 'telemetry_gap')),
  CHECK (start_ms <= end_ms),
  FOREIGN KEY (weld_id, evaluation_no) REFERENCES weld_evaluation
);
CREATE INDEX weld_unverified_span_by_weld ON weld_unverified_span (weld_id, evaluation_no);

CREATE TABLE review (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id       int NOT NULL REFERENCES tenant,
  weld_id         bigint NOT NULL REFERENCES weld,
  revision        int NOT NULL CHECK (revision > 0),
  -- The evaluation the reviewer was looking at.
  evaluation_no   int NOT NULL,
  decision        text NOT NULL CHECK (decision IN ('inspect', 'accept', 'needs_data')),
  note            text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  -- Name shown to people, and the token subject it belongs to.
  reviewer        text NOT NULL,
  reviewer_id     text NOT NULL,
  idempotency_key text NOT NULL,
  body_hash       text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (weld_id, evaluation_no) REFERENCES weld_evaluation,
  UNIQUE (weld_id, revision),
  UNIQUE (tenant_id, idempotency_key)
);

CREATE TABLE audit_event (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id int NOT NULL REFERENCES tenant,
  -- Name shown to people, and the token subject it belongs to.
  actor     text NOT NULL,
  actor_id  text NOT NULL,
  role      text NOT NULL,
  action    text NOT NULL,
  weld_id   bigint REFERENCES weld,
  detail    jsonb NOT NULL DEFAULT '{}',
  at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_event_by_weld ON audit_event (weld_id, at);

-- Append-only tables.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wps_window', 'weld_evaluation', 'weld_check', 'weld_excursion',
                           'weld_unverified_span', 'review', 'audit_event'] LOOP
    EXECUTE format('CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION forbid_change()', t);
    EXECUTE format('CREATE TRIGGER append_only_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION forbid_change()', t);
  END LOOP;
END $$;

-- Row-level security: one policy per tenant-scoped table.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cell', 'wps', 'wps_window', 'weld', 'weld_sample', 'weld_state_span',
                           'weld_evaluation', 'weld_check', 'weld_excursion', 'weld_unverified_span',
                           'review', 'audit_event'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id())', t
    );
  END LOOP;
END $$;

-- AC6.2: review and audit_event are the two tables the application may write. The tenant_isolation
-- policy checks their tenant_id, but not their weld_id, and a foreign key check ignores row-level
-- security. Without this, tenant A could attach a row of its own to a weld of tenant B, and by taking
-- (weld_id, revision) block that weld's next decision.
--
-- Restrictive policies are ANDed with tenant_isolation. The cost is one primary-key lookup per insert.
CREATE POLICY weld_of_same_tenant ON review AS RESTRICTIVE FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM weld w WHERE w.id = review.weld_id AND w.tenant_id = review.tenant_id));

-- Sign-in events have no weld (AC6.4).
CREATE POLICY weld_of_same_tenant ON audit_event AS RESTRICTIVE FOR INSERT
  WITH CHECK (
    audit_event.weld_id IS NULL
    OR EXISTS (SELECT 1 FROM weld w WHERE w.id = audit_event.weld_id AND w.tenant_id = audit_event.tenant_id)
  );

-- Least privilege.
GRANT USAGE ON SCHEMA public TO weld_app, weld_ingest;
GRANT SELECT ON tenant, source_class, cell, wps, wps_window, weld, weld_sample, weld_state_span,
                weld_evaluation, weld_check, weld_excursion, weld_unverified_span, review, audit_event TO weld_app;
GRANT INSERT ON review, audit_event TO weld_app;
-- On a weld the review service may only change the derived decision summary.
GRANT UPDATE (review_decision, review_evaluation_no) ON weld TO weld_app;

GRANT SELECT ON tenant, source_class, cell, wps, wps_window, weld, weld_sample, weld_state_span, weld_evaluation
  TO weld_ingest;
GRANT INSERT ON weld, weld_sample, weld_state_span, weld_evaluation, weld_check, weld_excursion,
                weld_unverified_span, audit_event TO weld_ingest;
GRANT UPDATE (duration_ms, closed_at, last_ingested_at, evaluation_no, check_status, check_scope,
              longest_excursion_ms, revised_after_late_data) ON weld TO weld_ingest;
REVOKE EXECUTE ON FUNCTION ensure_sample_partition(date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ensure_sample_partition(date) TO weld_ingest;
