# Performance

Measurements for AC1.3 and AC8.1, taken 2026-12-29 on synthetic data. Every read went through the
application login, under row-level security, using the query functions of `apps/api` themselves.

## Result

- Every read below has a p95 under 150 ms on the `full` seed: the default view, each single queue filter, the
  combined filters tried, the totals above the queue, the overview, the weld detail and the signals.
- The slowest queue page was 34 ms at p95 (status `in_window` with `reviewed` and no video, which matches
  nothing). It has an index now and takes 6.1 ms. The slowest queue page below is one cell with 14.5 ms.
- The slowest read overall is the all-time overview, 75.2 ms. The queue page no longer asks for it: the four
  totals it shows take 15.8 ms.
- Four indexes were added for this: `0002_overview_index.sql` and three in `0011_rare_filter_indexes.sql`.

## Machine and server

- Apple M3 Pro, 12 cores, 36 GB, macOS 26.7.3.
- PostgreSQL 17.12 (`postgres:17-alpine`) in Docker 29.9.3, 12 CPUs and 7.7 GB for the VM, arm64.
- Default settings: `shared_buffers` 128 MB, `work_mem` 4 MB, `effective_cache_size` 4 GB,
  `random_page_cost` 4, `jit` on, `max_parallel_workers_per_gather` 2, `max_wal_size` 1 GB, `fsync` on.
- The machine was not idle: load average 7 to 10, and other tests ran during two fifths of the run. That makes
  the times higher, not lower. The local preview was connected to the same database, idle.

## Data (`full` profile)

| Table | Rows |
|---|---:|
| weld | 210,000 |
| weld_sample (4 monthly partitions) | 22,976,618 |
| weld_evaluation | 210,629 |
| weld_check | 842,516 |
| weld_state_span | 307,308 |
| weld_unverified_span | 29,856 |
| weld_excursion | 10,022 |
| review and audit_event, each | 17,700 |

- Database 3.27 GB. Raw samples with their primary key: 2.57 GB, about 117 bytes per reading.
- `weld_evaluation` 334 MB (it keeps the window limits of every evaluation as JSON), `weld_check` 152 MB,
  `weld` 40 MB of rows and 123 MB of indexes (of which `weld_overview` 10 MB).
- The measured tenant is the larger one: 133,596 welds, 36,614 of them with raw samples.

**Load:** 293 s for the whole profile (about 720 welds and 78,000 samples per second), peak resident
memory 446 MB against 434 MB for the `dev` profile, which is a seventh of the size. This load ran before
`weld_overview` existed and before the loader ended with `VACUUM`, so today's load takes somewhat longer.

## Reads

200 runs each after 20 warm-up runs, parameters varied between runs, one client. A run is one read
transaction as the API opens it: `BEGIN`, tenant setting, the statements, `COMMIT`. A queue page is three
statements (page, check results, latest decisions). "Rows read" counts rows that scan nodes returned or
rejected by a filter; index entries skipped by an index condition show only in "buffers" (8 kB blocks).
Both come from `EXPLAIN (ANALYZE, BUFFERS)` of 20 of the runs.

Times in milliseconds.

| Read | p50 | p95 | max | rows returned | rows read (max) | buffers (max) |
|---|---:|---:|---:|---:|---:|---:|
| Default view: flagged, unreviewed | 3.2 | 3.9 | 6.7 | 50 | 262 | 338 |
| Unfiltered, first page | 3.0 | 4.5 | 11.8 | 50 | 309 | 348 |
| Unfiltered, about 1,000 rows deep | 4.0 | 6.1 | 17.6 | 50 | 315 | 371 |
| Status out_of_window | 4.1 | 6.3 | 8.8 | 50 | 309 | 343 |
| Status not_verifiable | 3.1 | 5.0 | 7.3 | 50 | 276 | 259 |
| Status in_window | 3.2 | 4.4 | 11.6 | 50 | 261 | 231 |
| One cell | 6.3 | 14.5 | 29.7 | 50 | 318 | 373 |
| One procedure | 4.0 | 6.3 | 10.9 | 50 | 316 | 387 |
| Last 7 days | 3.1 | 4.1 | 29.6 | 50 | 295 | 299 |
| A week 2 to 10 months ago | 3.3 | 4.8 | 12.9 | 50 | 315 | 321 |
| Reviewed | 2.8 | 4.0 | 11.7 | 50 | 316 | 353 |
| Unreviewed | 2.7 | 3.5 | 13.6 | 50 | 262 | 343 |
| Scope partial | 2.9 | 3.9 | 6.1 | 50 | 542 | 618 |
| Scope full | 2.9 | 3.6 | 5.5 | 50 | 314 | 353 |
| Not linked to a procedure | 2.8 | 3.7 | 5.2 | 50 | 312 | 307 |
| Linked to a procedure | 2.9 | 3.7 | 5.2 | 50 | 309 | 348 |
| Has video | 2.1 | 2.5 | 4.0 | 7 | 50 | 47 |
| No video | 2.9 | 4.9 | 9.5 | 50 | 318 | 357 |
| Exact weld number | 2.1 | 2.5 | 4.0 | 1 | 17 | 17 |
| Exact job | 4.7 | 6.3 | 9.4 | 50 | 5586 | 5592 |
| Combined: in window + reviewed | 1.5 | 2.1 | 2.9 | 0 | 0 | 2 |
| Combined: cell + in window + reviewed + old week | 1.7 | 3.5 | 4.7 | 0 | 0 | 2 |
| Combined: default view + cell + procedure | 3.9 | 6.8 | 19.6 | 43 | 1625 | 1697 |
| Combined: in window + a week 2 to 10 months ago | 4.4 | 7.4 | 13.5 | 50 | 261 | 482 |
| Combined: in window + reviewed + no video | 1.8 | 6.1 | 12.8 | 0 | 0 | 2 |
| Combined: reviewed + the oldest week | 3.1 | 4.1 | 6.1 | 50 | 318 | 305 |
| Combined: in window + reviewed + not linked | 1.5 | 2.0 | 3.7 | 0 | 0 | 2 |
| Combined: has video + in window | 2.5 | 6.4 | 15.1 | 1 | 7 | 10 |
| Combined: job + reviewed + cell | 4.7 | 6.4 | 9.2 | 20 | 1924 | 1726 |
| Totals above the queue, all time | 9.6 | 15.8 | 21.5 | 3 | 133596 | 782 |
| Overview, last 30 days (cell, procedure, day) | 12.8 | 15.6 | 19.8 | 31 | 133613 | 781 |
| Overview, last 90 days (cell, procedure, day) | 18.2 | 19.5 | 35.3 | 91 | 133613 | 781 |
| Overview, all time (cell, procedure, day) | 65.1 | 75.2 | 98.4 | 366 | 133613 | 781 |
| Weld detail | 3.6 | 4.7 | 7.8 | 4 | 23 | 27 |
| Signals, 800 points | 2.7 | 4.0 | 5.3 | 388 | 1280 | 32 |

Not in the table, because they are newer than this run:

- Over HTTP on the same machine and data size, 60 requests: `GET /v1/playbook` p50 11 ms, p95 14 ms.
- The early warning, before and after `0018_margin_day.sql`, 40 requests each with the same answer to the byte:

  | | p50 before | p95 before | p50 after | p95 after |
  |---|---|---|---|---|
  | Local, over HTTP | 47 ms | 55 ms | 6 ms | 9 ms |
  | On AWS, through CloudFront | 249 ms | 401 ms | 92 to 96 ms | 181 to 186 ms |

  `EXPLAIN ANALYZE` showed why it was slow: every request read all 203,540 rows of `weld_margin` and sorted the
  36,000 of the last four weeks to get about 750 daily figures. Now these are stored per day, cell and signal
  (4,141 rows, 560 kB) and only the day of a weld is counted again when it closes or late data arrives. On AWS the
  request now takes about as long as the others; most of what is left is the way there and back.
- With the wire batch (`0017_wire_batch.sql`), measured the same way: `GET /v1/patterns` over 30 days p50 25 ms,
  p95 28 ms, over all time p50 251 ms, p95 261 ms. The queue filtered by one batch: p95 5 ms. Its index
  `weld_queue_by_wire` takes 19 MB, and `weld_overview`, which now holds the batch too, 24 MB. PostgreSQL's
  just-in-time compilation is off for the pattern query: over all time it took longer than the query itself.
- On AWS, through CloudFront from one client, 40 requests each, one at a time, in two runs without a failed
  request: patterns over 30 days p50 132 to 138 ms, p95 189 to 211 ms, over all time p50 900 to 946 ms, p95 1,014 to
  1,089 ms; the queue filtered by one batch p50 93 to 99 ms, p95 170 to 182 ms. These replace earlier, higher
  figures that included the pause between requests.

## What the plans show

- The queue is an ordered index scan that stops after 51 rows, so a page 1,000 rows deep costs the same as
  the first. The default view uses the partial index `weld_queue_open`; cell and procedure have their own.
- **`scope` needs no index.** It is a filter on the ordered scan of `weld_queue`, and cheap because matches are
  frequent near the top of the order.
- **Reviewed, not linked to a procedure and has video match few welds.** Each has a small partial index in the
  order of the queue. Without it a scan passes over every weld that does not match.
- **A combination that matches nothing** (`in_window` and `reviewed`: decisions are only seeded on flagged
  welds) used to walk the whole `in_window` range of the tenant, 121,000 rows. The index of reviewed welds
  answers it at once.
- **The totals above the queue** come from the index of the overview: 133,596 entries, read by three processes.
  This still grows with the number of welds, see [scaling.md](scaling.md).
- **Exact job** walks the queue index until it has 51 rows of that job (about 5,600 read). An exact weld
  number uses the two unique and job indexes.
- **Signals** of one weld read one partition by its primary key. Records last 8 to 32 s at 20 Hz, so 800
  points never needed downsampling; this does not measure the bucketed query.

The plans are shortened to the scan of `weld`, with `app_tenant_id()` for the condition on the tenant.

**Default view**

```text
Index Scan using weld_queue_open on weld w (actual time=0.037..0.165 rows=51 loops=1)
  Index Cond: ((tenant_id = app_tenant_id()) AND (urgency = ANY ('{2,1}'::smallint[])))
  Buffers: shared hit=51
Execution Time: 0.468 ms
```

**scope=partial**

```text
Index Scan using weld_queue on weld w (actual time=0.123..0.856 rows=51 loops=1)
  Index Cond: (tenant_id = app_tenant_id())
  Filter: (check_scope = 'partial'::text)
  Rows Removed by Filter: 240
  Buffers: shared hit=287
Execution Time: 1.079 ms
```

**procedureLinked=false**

```text
Index Scan using weld_queue_unlinked on weld w (actual time=0.007..0.019 rows=51 loops=1)
  Index Cond: (tenant_id = app_tenant_id())
  Buffers: shared hit=52
Execution Time: 0.125 ms
```

**in_window and reviewed (matches nothing)**

```text
Index Scan using weld_queue_reviewed on weld w (actual time=0.006..0.007 rows=0 loops=1)
  Index Cond: ((tenant_id = app_tenant_id()) AND (urgency = ANY ('{0}'::smallint[])))
  Buffers: shared hit=2
Execution Time: 0.037 ms
```

## The indexes that were added

**For the overview.** Over all time it read the whole table and sorted by cell with a 4 MB spill to disk. Its
p95 was 198 ms in the first run and 158 ms in a second one, both over budget. `weld_overview` holds every column
the query needs, ordered by cell. These figures are from an earlier run than the table above.

| Overview | p50 before | p95 before | buffers before | p50 after | p95 after | buffers after |
|---|---:|---:|---:|---:|---:|---:|
| All time | 109.9 | 157.6 | 5,128 | 65.0 | 82.2 | 810 |
| Last 90 days | 18.2 | 21.4 | 1,494 | 18.3 | 19.9 | 810 |

- Before: `Sort > Aggregate > Sort (external merge, 4040 kB) > Seq Scan on weld` (all time);
  `Bitmap Heap Scan` on `weld_by_time` (90 days).
- After: `Index Only Scan using weld_overview` for both. The index is led by cell, so a 90-day period now
  reads all the tenant's entries and filters them; the time did not change.
- An index-only scan needs the visibility map, so the loader ends with `VACUUM (ANALYZE)`. On a busy system
  autovacuum keeps it current, and recently written pages are read from the table until it has run.
- Raising `work_mem` to 16 MB alone took a single `EXPLAIN ANALYZE` from 124 ms to 85 ms; the index took it to
  71 ms. The setting was left at its default.

**For three filters that match few welds.** p95 in ms, and rows read:

| Filter | p95 before | p95 after | rows before | rows after |
|---|---:|---:|---:|---:|
| Not linked to a procedure | 8.5 | 3.7 | 6,625 | 312 |
| Has video | 17.2 | 2.5 | 210,046 | 50 |
| In window and reviewed, no match | 31.8 | 2.1 | 121,029 | 0 |

- The indexes hold only the welds that match: 0.8 MB together, against 18 MB for `weld_queue`.
- Building them took 56 ms on this data. A deployment blocks writes to `weld` for that time, not reads.

## On AWS

The same data on the deployed system (`db.t4g.micro`, 1 GB of memory, 2 shared CPUs), measured 2026-12-29 from one
client, before the last three indexes and the totals of the queue page were deployed. These times are complete
HTTPS requests: network, CDN, gateway, function, authentication and database. 25 requests each, warm.

| Request | p50 | p95 | max |
|---|---:|---:|---:|
| Health check (no data) | 80 | 179 | 201 |
| Queue, default view | 108 | 158 | 183 |
| Queue, unfiltered | 101 | 179 | 181 |
| Overview, all time | 268 | 310 | 345 |

The network is most of a queue request. The first request after a load is slower: the data does not fit in
the memory of this database, and a filter that passes over thousands of rows took 2.2 s from a cold cache.

Loading all 210,000 welds took 16 minutes there, against 5 on the development machine.

## Limits of these figures

- One client, one request at a time. Many users at once, ingestion and ten times as many welds are in
  [scaling.md](scaling.md).
- Times exclude HTTP, authentication, serialisation and the network.
- The data fits comfortably in memory on this machine and the caches were warm. Cold reads were only seen on AWS, not measured.
- Run-to-run noise is large on a busy machine. The table is the least disturbed of five runs. One cell took
  14.5 ms in it and 4.5 to 5.8 ms in the other four. In the busiest run, with a load average of up to 14, the
  slowest queue page took 34.6 ms. Read the figures as "far inside the budget", not to the millisecond.
- A synthetic distribution decides how soon an ordered scan finds 51 matches. Real data with other shares of
  flagged, reviewed or unlinked welds would move the filtered reads.
- One row per sample suits up to about a hundred cells (spec section 7). [scaling.md](scaling.md) says what
  comes after.

## Repeating it

```sh
npm run seed -w @weld/db -- --profile full --database-url <owner URL of a migrated weld_full>
npm run measure   # one reader, then many readers over HTTP; needs no other load
```

Both parts use the application login and the database `weld_full`, which the local preview reads too.
