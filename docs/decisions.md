# Decisions

The choices that shape the system, what was considered instead, and where each one stops being right.

## 1. Three outcomes instead of two
A check answers "out of window", "not verifiable" or "in window". Two outcomes would force lost data into one of the other two: either a false alarm or, worse, a false all-clear. A parameter the source does not measure is a fourth word, "not measured", because it is a property of the equipment and flagging it on every weld would teach people to ignore flags.

*Cost:* more to explain. *Rejected:* a single quality score. It would claim a judgement the data cannot support.

## 2. PostgreSQL for everything, including raw samples
Records, results and decisions are relational and need constraints, transactions and ad hoc questions. Raw samples sit next to them, partitioned by month, so retention is dropping a partition.

*Stops being right* at about a hundred cells: 20 Hz over four arc-hours a day is 288,000 rows per cell and day. Then raw samples move to object storage, one compressed object per weld, with a preview in the database. The queue never reads raw samples, so it would not change. *Rejected for now:* a time-series database. A second store to operate, for a volume this one handles.

## 3. Tenant isolation in the database
Every tenant table has a row-level security policy and the application connects as a role that cannot bypass it. A forgotten `WHERE` returns nothing instead of another customer's welds. The service refuses to serve tenant data as a role that is exempt.

*Limit:* it does not protect against SQL injection by itself, since the application sets the tenant. Parameterised queries and input validation cover that. A customer who needs a database of their own gets a separate deployment of the same schema.

## 4. Two services' worth of privileges
People's requests run as a role that can write decisions and audit events and nothing else. Ingestion runs as a role that can write records and results but not decisions. Evidence and judgement cannot overwrite each other, whatever the bug.

## 5. Evidence is append-only
Evaluations, results, decisions, audit events and window limits reject `UPDATE`, `DELETE` and `TRUNCATE` through triggers. A correction is a new row. An evaluation stores the rule version, thresholds, limits and a digest of its samples, so the current one can be repeated as long as the samples are kept. Once late data has replaced it, an older one can still be explained, but not repeated: nothing marks which samples it had.

*Cost:* erasing a person's name on request needs a design of its own (see the known limits in the specification).

## 6. One contract for server, client and mock
The API is described once, as schemas. The server validates requests and responses with them, the client parses every response with them and the mock API is checked against them. The OpenAPI document is generated.

*Rejected:* types generated from the server. They describe the compiler's view and check nothing at run time.

## 7. Keyset paging
The queue is ordered by urgency, severity and time, and pages continue from the last row instead of counting an offset. Page 500 costs the same as page 1, and a weld arriving meanwhile does not shift rows between pages.

*Limit:* no jumping to page 37. A reviewer works from the top.

## 8. Downsampling keeps the extremes
Charts receive the lowest and highest reading of each bucket, computed in SQL. Averages would hide the one-sample spike someone is looking for. Zooming in asks again at full detail.

## 9. Views that do not fetch
Pages load data; views receive it through a typed boundary. The two could be built at the same time, views are tested without a server, and a page can change where data comes from without touching what is on screen.

## 10. Checks run after the weld
The product decides what a person should look at next, not whether to stop the arc. Stopping belongs on the controller, where a lost network cannot delay it.

## 11. A record that contradicts itself is not verifiable
A cell reports its state twice: with every sample, and as a timeline when the record is closed. Where the two name different states for 200 ms or longer, the whole stretch is a conflict; a shorter disagreement changes nothing. Trusting one of the two could invent an excursion or hide one, and nobody would learn that there was a choice. The tolerance is the shortest excursion that counts, and leaves room for clocks that drift.

*Measured* on 668 generated welds that cross tacks and are in window, after making every sample claim `steady`: without this rule 661 came out as out of window and 7 as in window, with it all 668 as not verifiable. *Rejected:* judging each sample by itself, with 200 ms allowed between it and its state in the timeline. That tolerates the same drift, but the edges of a contradiction are still compared with the wrong window: only 476 of the 668 came out as not verifiable.

## 12. The queue is ordered by severity, not by length
Inside a status the queue used to put the longest excursion first. A slight drift of three seconds then stood above a deep drop of half a second, and a weld flagged only by many short deviations stood last. Severity is the time outside multiplied by the furthest distance outside, in window widths, so that amperes and volts compare. It can be computed from stored results, so records whose raw samples have expired have it too.

*Limit:* all parameters weigh the same, and the furthest reading stands for the whole time outside. Which deviation does the most harm is a question for a welding engineer. Inspection outcomes would answer it with data. *Rejected:* weights per parameter. I would have had to invent them.

## 13. Patterns are counted, not learned
Nobody reviews thousands of flagged welds one by one, and they often share a cause. The product compares how often a finding occurs with each cell, software version and procedure, and names what stands out (D13). The same welds always give the same patterns, every figure can be checked by hand, and each one opens the welds behind it.

*Limit:* what happens together need not be cause and effect, so the page calls it a lead. Only recorded facts can be named: a bad batch of wire stays invisible until the batch is in the record. Two causes that always occur together cannot be told apart. The patterns in the demo are built into the generated data, so finding them shows that the rule works and nothing about real shops. *Rejected:* a trained model. There are no inspection outcomes to train it on, and it could not say in one sentence why it names a cell. Clustering: it groups welds that look alike and leaves the question of what they share to the reader.

## 14. A fixed cause is closed as a group, and watched
Without a way to close it, a pattern would stand at the top until its welds leave the period, and people stop reading a list that never changes. Closing sets the welds seen so far aside and compares the next ones on their own, so a fault that returns is named again. This follows corrective action as quality systems know it: act on the cause, then check that it worked.

*Limit:* the welds already flagged stay in the queue, because a repair does not check them. A returning fault needs ten flagged welds before it is named (D13). *Rejected:* hiding a pattern for a number of days. It would also hide a repair that did not work.
