-- GET /v1/filters reports the tenant's newest ingestion time (spec AC11.2) on every dashboard load.
-- Without an index max(last_ingested_at) reads every weld of the tenant: 28.8 ms for a tenant with
-- 75,000 welds (EXPLAIN ANALYZE as the application login). With it, one index entry: see apps/api/README.md.
CREATE INDEX weld_by_ingestion ON weld (tenant_id, last_ingested_at DESC);
