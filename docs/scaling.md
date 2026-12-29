# Scaling

Does this architecture hold for this many records, and what happens at ten and a hundred times as many?
Measured 2026-12-29 on synthetic data. Every figure is marked as measured, calculated or assumed.

## Short answer

- **Yes for today's data. For ten times as many welds, yes after one more change.** The queue list and the record
  of one weld take 3 to 4 ms with 2.1 million welds, about the same as with 210,000 (measured). They read a few
  rows through an index and stop.
- **That change is counting.** The overview reads every weld of a customer, which takes 0.7 s at ten times the
  welds. Daily totals bring it to 24 ms (both measured; the daily totals are not in the product yet).
- **The queue page no longer waits for that count.** It used to ask for the whole overview each time it opened,
  and was the first thing to break. Now it asks only for the four totals it shows. One API process serves 211
  queue pages a second instead of 66 (measured).
- **Raw readings decide the storage, not welds.** 23 million readings sound like many. Eleven robots welding
  four hours a day produce them in a week (calculated). One row per reading is right up to about a hundred
  cells. Then readings belong in object storage, at a twentieth of the size.
- **The system on AWS is small on purpose.** It reaches the limits of its CPU and of ten functions at
  a time long before the design does.

## What breaks first, by size

| Size | What holds | What breaks first | What to change |
|---|---|---|---|
| **Now:** 11 cells, 210,000 welds, 23 million readings (measured) | Every read under 150 ms for one user. With 50 clients that never pause, at p95: queue list 61 ms, weld page 127 ms, queue page 286 ms | The 5 database connections of an API process, at 211 queue pages a second | Done: the queue page has totals of its own, and three rare filters have indexes. Next: more API processes |
| **10 times:** 110 cells, 2.1 million welds (measured), 3.7 GB of new readings a day (calculated) | Queue list, weld record and filters do not change. The four totals above the queue take 46 ms instead of 9 | The overview: 0.7 s for one user. With 50 clients it holds every connection, and others are asked to try again (calculated) | Daily totals per cell and procedure. Readings to object storage: 0.2 GB a day |
| **100 times:** 1,100 cells, 21 million welds (calculated) | The queue list, the rules, the contract, the separation of customers | Readings: 37 GB a day as rows. Ingestion: 1,100 requests a second while every arc is on, all that one API process can take | Longer chunks, a queue in front of the rules, a connection proxy, a larger database with a read replica |

These are additions behind the API. The contract, the rules and their versions, the append-only evidence and
row-level security stay as they are. The tenant is set inside each transaction, which a connection proxy needs.

## Where the system on AWS stops

Calculated, except for the bursts below the table.

| Limit | Value | Reached at |
|---|---|---|
| Functions | 10 at a time, for the whole account | 4 people who open the queue page at the same moment, with 3 requests each. Or 65 requests a second at 150 ms each (assumed): 20 queue pages, or 65 robots that send a chunk every second |
| Database CPU | 2 shared CPUs with a [baseline of 10 %](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/burstable-credits-baseline-concepts.html) each | About 5,500 queue pages an hour on average, 15 a second in a burst |
| Gateway | 100 requests a second, 200 in a burst | 33 queue pages a second. The functions stop before that |
| Connections | 4 per function, 40 in total, of at most 112 | 28 functions at a time |
| Disk | 20 GB | 45 days of readings from eleven robots |

A queue page costs this database up to 130 ms of work, 80 of them for the four totals. With the whole overview it
was up to 240. This comes from the single requests in [performance.md](performance.md) and the times below.

Measured on 2026-12-29 with warm functions: in three bursts of 16 queue requests at once, 0 to 3 of the 16 were
refused with 503, because ten functions were busy. The page repeats such a request by itself, and the slowest
answer took 0.27 s. The only other load on AWS was the live test, about 90 requests in two or three seconds.

## Measurements

One Apple M3 Pro with 12 cores. PostgreSQL 17 in Docker with default settings, the API and the load generator
shared it. Caches were warm. Other work kept the load average between 3 and 7. The larger database had ten times
the cells over the same year, with the same shares of results, and no raw readings: the queue and the
overview never read them.

**One reader**, p50 / p95 in ms, 100 runs each, both sizes in the same run:

| Read | 210,000 welds | 2.1 million | 2.1 million with the change |
|---|---:|---:|---:|
| Queue list, default view | 3.2 / 4.6 | 2.8 / 3.3 | |
| Record of one weld | 2.9 / 3.5 | 3.6 / 4.4 | |
| Four totals above the queue | 9.2 / 11 | 46 / 55 | |
| In window and reviewed (no match) | 18 / 20 | 309 / 319 | 1.4 / 1.6 (index) |
| Not linked to a procedure | 5.5 / 6.9 | 79 / 83 | 2.9 / 4.0 (index) |
| Has video | 12 / 13 | 68 / 71 | 2.8 / 3.6 (index) |
| Overview, 30 days | 12 / 12 | 114 / 123 | 4.8 / 5.9 (daily totals) |
| Overview, all time | 64 / 74 | 676 / 736 | 24 / 27 (daily totals) |

The indexes are in the product and took 8 MB at the larger size. The four totals had 59 runs, with an earlier form
of the query that reads the same index. The daily totals were a trial on the larger database: 132,000 rows, which
grow with cells, procedures and days, not with welds, and they matched the overview. Every new result or decision
has to update them; counting one day of one customer again takes 5 ms.

**Many readers** over HTTP, 210,000 welds, one API process with 5 connections, no pause between pages, p95 in ms:

| Page | 1 client | 10 clients | 50 clients | Pages a second at 50 | What is full |
|---|---:|---:|---:|---:|---|
| Queue list | 7 | 13 | 61 | 1,046 | The API process |
| Weld page | 5 | 25 | 127 | 477 | The API process |
| **Queue page: list, totals, filter lists** | 12 | 54 | 286 | 211 | The 5 connections |
| Before: with the whole overview | 72 | 179 | 782 | 66 | The 5 connections |
| Before, with 2.1 million welds | 709 | 1,481 | 99 of 159 failed | 5 | The 5 connections |

The new queue page was measured later than the other rows, and tests ran beside it for about half of the time. The
queue list, which did not change, reached 712 pages a second in that run instead of 1,046, so 211 is rather too
low. In a second run with more tests beside it the queue page reached 141.

Nothing failed at 210,000 welds. A request that gets no connection within 3 seconds is answered with 503 and
`Retry-After`, and the page says that the service is busy. It used to be a server error. If a person opens a page
every 20 seconds (assumed), 211 a second is about 4,200 people.

**Ingestion** into the larger database, one API process: 23,000 readings a second in chunks of one second, as
many as 1,160 robots with the arc on (calculated). Chunks of 24 seconds reach 102,000. While eight cells wrote
without a pause, readers got 28 % fewer queue lists and p95 rose from 13 to 17 ms. Nothing failed.

**Storage:** 117 bytes per reading as a row, 5.5 in one compressed object per weld, 3.5 kB of results per weld.
At 20 Hz and four arc hours a day (assumed) a cell produces 288,000 readings: 34 MB as rows, 1.6 MB as objects.

`npm run measure` repeats the figures for one reader and for many on the local database. The larger one was a
temporary copy.

## Not measured

- More load on AWS than that, several API processes side by side, and the new queue page under load at ten
  times the welds.
- 230 million raw readings. A weld reads its own by primary key, so I expect no change.
- The early warning with ten times the welds. It reads one stored row per day, cell and signal of the last four
  weeks, so I expect it to grow with the number of cells and not with the welds or the years. It adds up to four
  small rows per result, which the 3.5 kB above do not include.
- Cold caches, hours of continuous writing, and real sensor noise, which compresses less well.
