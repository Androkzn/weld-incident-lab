# Weld Review: specification

Status: draft 2, 2026-12-29. This document is the source of truth for scope and acceptance. Code and tests follow it; when they disagree, either the code or this document gets fixed in the same change.

## 1. Purpose

A quality engineer in a fabrication shop has thousands of automated welds per week and can physically inspect a small share of them. Weld Review answers one question for that person:

> Which welds should a human look at today, why, and what could not be checked from the record?

It is an independent project on synthetic data. A footer line on every page and the evidence package say so; the names of shops and procedures do not. It is not affiliated with any equipment vendor, does not control equipment and does not judge weld quality.

## 2. Users and the decision each one makes

| Role | Decision | What the product gives |
|---|---|---|
| Quality engineer (`qa`) | Inspect, accept the record, or ask for missing data | Review queue, weld detail, decisions, evidence package |
| Production manager (`manager`) | Which cell, procedure or day needs attention | Overview with rates by cell, procedure and day; read-only queue |
| Auditor (`auditor`) | Is the record chain for this weld intact | Decided welds, read-only detail, decision history, evidence package |

## 3. Definitions

These are assumptions written down so that a welding engineer can correct them. Each one is a constant or a table row, not scattered logic.

- **D1 Weld record.** One pass of one joint made by one cell: identity (job, part, joint, pass), procedure (WPS code and revision), telemetry samples, an optional state timeline and an optional weld-pool clip.
- **D2 Checked parameters.** Current (A), voltage (V), wire feed speed (m/min), travel speed (mm/s).
- **D3 Source class.** The kind of equipment that produced the record. A source class declares which parameters it measures and whether it reports a state timeline and video. Source classes are rows in `source_class`, each with a note that states the assumption to confirm.
- **D4 State.** What the adaptive controller was doing: `steady`, `tack` (crossing a tack weld) or `gap` (bridging a wider root opening). A source without a state timeline is evaluated as `steady` throughout. When a source that does report states lost one, the state is unknown and so is the tick; it is never assumed to be steady.
- **D5 Process window.** For one WPS revision, state and parameter: an approved minimum and maximum. A deliberate parameter change in the `tack` or `gap` state is judged against that state's window, not the `steady` one.
- **D6 Evaluation interval.** From arc start plus `arcStartExcludeMs` to arc end minus `arcEndExcludeMs`, both ends included. Start and stop transients are not evaluated. The expected ticks are the multiples of the sample interval inside it.
- **D7 Tick.** Samples are assigned to the nearest multiple of the sample interval. Readings are compared per parameter. The same reading repeated counts once. Two different readings of one parameter with the same timestamp are a conflict, and the tick is discarded for that parameter. Two different states with the same timestamp discard it for every parameter. So does a state timeline that names other states than the samples for `minExcursionMs` or longer, because nothing says which of the two is right. Two timestamps can fall into one tick when the sample clock runs slightly fast; that is not a conflict, and the tick is judged by the worse reading. A tick is **valid** for a parameter when it holds a reading and no conflict; a tick with no reading or a discarded one is **unknown**.
- **D8 Excursion.** A run of consecutive valid ticks whose readings are outside the window of their state. An unknown tick or a reading inside the window ends the run. Its duration is `(ticks - 1) x interval`: the time actually observed outside. It counts when the duration is at least `minExcursionMs`. Shorter runs are ignored. A run may cross a state change or go from above to below; it is reported with the state, limit and direction of its worst reading.
- **D8a Share outside.** Valid ticks outside the window as a percentage of valid ticks. Above `maxOutsidePct` the parameter is out of window even without one long excursion, provided the outside ticks together would make one. Otherwise a signal that keeps crossing the limit and coming back would read as in window.
- **D8b Severity.** For a parameter that is out of window: the time of its valid ticks outside (`ticks x interval`), multiplied by the distance of its furthest reading outside in window widths. A reading outside a window without width counts as one width. The severity of a weld is the highest of its parameters, and zero when none is out of window. It orders the queue and nothing else: it says how far the record left its limits, not how bad the weld is. All parameters weigh the same. It is shown in three steps: high from 400, medium from 150, low below, in milliseconds at a full window width.
- **D9 Parameter status.**
  - `not_in_scope`: the source class does not measure this parameter. This is a property of the equipment, not a finding about the weld.
  - `out_of_window`: at least one excursion (D8), or too large a share outside (D8a).
  - `not_verifiable`: neither was found, and the record cannot rule one out. Reasons, in priority order:
    - `sampling_too_slow`: samples are further apart than `minExcursionMs`, so an excursion could come and go unseen.
    - `samples_after_end`: samples exist more than one interval after the declared end, so the declared duration is wrong.
    - `no_window_defined`: an evaluated tick is in a state that has no window for this parameter.
    - `conflicting_samples`: at least one conflicting tick.
    - `telemetry_gap`: a run of ticks that are unknown or outside the window, with at least one unknown tick, long enough to hold an excursion: `(ticks - 1) x interval` is `minExcursionMs` or more. A gap is reported as `unknown ticks x interval`.
    - `insufficient_coverage`: valid ticks are below `minCoveragePct` of the expected ticks, or there are no expected ticks.
  - `in_window`: none of the above.

  The reason is the first that applies. Every place that could not be verified is listed separately as an unverified span, so one reason never hides another.
- **D10 Weld status.** `out_of_window` if any parameter is; otherwise `not_verifiable` if any parameter is; otherwise `in_window`. `not_in_scope` parameters do not change the status. They set **check scope** to `partial`. A record with no parameter in scope is `not_verifiable`: nothing was checked.
- **D11 In window is not a verdict.** It means no excursion was found in the parameters this source measures. The product never says a weld is good.
- **D12 Rule version.** Every evaluation stores what is needed to reproduce it from its samples and state timeline: rule version, thresholds, the window limits as they were, and a digest of the samples it read. A new rule version adds results; it never rewrites earlier ones.
- **D13 Pattern.** Something flagged welds have in common: a cell, a software version, a procedure or a batch of welding wire (the factor) with one or more findings, which are parameters outside their window or reasons why a weld is not verifiable. A pattern is a lead, not a proven cause.
  - The rate of a finding among the welds of the factor is compared with the rate among all other welds of the period. The factor stands out when both sides hold at least 50 welds, at least 10 welds of the factor have the finding, its rate is at least twice that of the others, and the difference is at least 4 standard errors. A few hundred comparisons are made at once, so a lower bar would name chance.
  - The factor that stands out most is named first. Its welds are then set aside and the rest is compared again. Otherwise a version that also runs on a troubled cell would be named for what the cell does. What is named must also stand out among all welds, because that is how it is shown.
  - Two signals often move together. A further finding joins a pattern only if the factor stands out on it among the welds without the findings already named.
  - When a version or a wire batch runs on one cell only, the two cannot be told apart. The cell is named, because a person can go there.
  - Welds without a linked procedure cannot be checked at all. "No procedure" is never named as a pattern.
  - Patterns are listed in order of priority. As in the queue, welds out of window come before welds that could not be verified: the first are known to have left their limits, the second may be in window. Then the pattern with the most welds beyond the rate of the others comes first.
  - The wire batch comes with the record. A source that does not know it leaves it out, and "no batch" is never named. Batches are compared for welds out of window only: wire can change how a weld turns out, not whether its readings arrive.
- **D14 Margin and early warning.** The margin of a signal to a limit is how much further the whole signal could have moved before the weld had been out of window by D8: it is measured at the level held for `minExcursionMs`, in percent of the window width, and only for a signal in window. The margin of a day is what nine in ten of its welds had at least; a day counts with 10 welds or more. A warning is given for one signal of one cell at one limit when a straight line through the last 14 days (at least 10 of them counting) falls by 8 points or more, by 5 standard errors or more, the last 7 days still fall, and the margin would be used up within 30 days. The time left is a range: at the pace of the last 7 and of the last 14 days. It is a trend carried on, not a promise, and it is counted, not learned.
- **D15 Playbook.** What a shop does about a kind of pattern, as data of that shop: a general entry for each dimension (cell, software version, procedure, wire batch) and status with where to look first, steps and an example note, and entries for single findings, whose steps come before the general ones. Every shop starts with a standard text and edits its own. An edit adds a revision; the latest counts.

Default thresholds (rule `2026.1`): `arcStartExcludeMs` 500, `arcEndExcludeMs` 300, `minExcursionMs` 200, `minCoveragePct` 95, `maxOutsidePct` 5.

## 4. Requirements and acceptance criteria

Every criterion has at least one automated test whose name starts with its ID. The exception is AC9.1, which describes the CI workflow itself.

### R0 Overview
- **AC0.1** Shows the share of welds out of window and not verifiable by cell, by procedure and by day, as a rate with its counts, for the last 7, 30 or 90 days or all time. Beyond 92 days the chart shows weeks and says so.
- **AC0.2** The period ends at the newest record, not at the viewer's clock, and says so. Days are calendar days in the shop's time zone.
- **AC0.3** Every figure links to the queue filtered to exactly the welds it counts.

### R1 Review queue
- **AC1.1** Default order: `out_of_window`, then `not_verifiable`, then `in_window`; inside a status by severity (D8b, highest first), then start time (newest first).
- **AC1.2** Filters: status, cell, WPS or no linked WPS, software version, wire batch, finding, check scope, time range, review state, has video, exact weld or job number. Filters are kept in the URL.
- **AC1.3** Keyset pagination. A page of 50 from the full seed returns in under 150 ms at p95 on the reference machine; the same holds for the default view and for each single filter. Measurements are recorded in `docs/performance.md`.
- **AC1.5** The queue opens on what needs work: flagged welds without a decision on their current evaluation. Records still being received are not listed.
- **AC1.4** Each row states why it is listed: the flagged parameters or the not-verifiable reason. Status is never shown by colour alone.
- **AC1.6** Above the list stand the number of welds in each status and the number awaiting review, for the chosen period and equal to those of the overview. They come from a request of their own: the list does not wait for them, and stays when they cannot be loaded.
- **AC1.7** A short deep excursion stands above a long slight one of lower severity, and a weld flagged only by its share outside (D8a) has its place by severity too. The row says how long the longest excursion was and how far the furthest reading was past its limit.

- **AC1.8** A weld out of window shows its severity (D8b) as high, medium or low, in the queue and on its page, in words and not by colour alone. A weld that is only not verifiable shows none.

### R2 Process-window check
- **AC2.1** A run outside the window lasting `minExcursionMs` or more gives `out_of_window`; a shorter run does not.
- **AC2.2** Samples inside the start and end exclusions never create an excursion.
- **AC2.3** A sample in state `tack` or `gap` is compared with that state's window.
- **AC2.4** Missing ticks spanning `minExcursionMs` or more give `not_verifiable (telemetry_gap)` when no excursion was found.
- **AC2.5** A conflicting tick gives `not_verifiable (conflicting_samples)` when no excursion was found.
- **AC2.6** A state and parameter without a window give `not_verifiable (no_window_defined)`.
- **AC2.7** An excursion found in a record with gaps or conflicts still gives `out_of_window`.
- **AC2.8** A parameter the source class does not measure is `not_in_scope`, leaves the weld status unchanged and sets check scope to `partial`.
- **AC2.9** Results carry the rule version and thresholds. Re-evaluation appends a new evaluation and keeps the previous one.
- **AC2.10** Out-of-window readings joined by unknown ticks into a run of `minExcursionMs` or more give `not_verifiable (telemetry_gap)` when no excursion was found. Lost samples next to a deviation are never read as in window.
- **AC2.11** Short deviations whose share exceeds `maxOutsidePct` give `out_of_window` (D8a).
- **AC2.12** A sample clock that runs slightly fast is not a conflict (D7).
- **AC2.13** A state lost by a source that reports states makes the tick unknown, not steady (D4).
- **AC2.14** Samples further apart than `minExcursionMs`, or more than one interval after the declared end, give `not_verifiable` with that reason.
- **AC2.15** Every unverified span is reported with its parameter, position and reason.
- **AC2.16** Where the samples and the state timeline name different states for `minExcursionMs` or longer, the whole stretch is a conflict for every parameter (D7). A shorter disagreement changes nothing.

### R3 Weld detail
- **AC3.1** One clock. Seeking the clip moves the signal cursor and the reverse, within one frame (33 ms).
- **AC3.2** Downsampling keeps peaks: a one-sample spike is visible at every zoom level.
- **AC3.7** Zooming into part of a weld loads that part at full detail.
- **AC3.8** Unverified spans are drawn on the signal they concern.
- **AC3.3** Signals show the window of the active state as a band, and each excursion as a marker that seeks to it.
- **AC3.4** An evidence checklist lists each item as present, estimated, absent or expired, with the reason. What the source can report but did not send is absent.
- **AC3.5** A camera offset beyond 100 ms shows a warning on the player. An unknown offset is stated as unknown.
- **AC3.9** The clip can be shown in false colours. The page says that they follow brightness and are not a measured temperature.
- **AC3.6** The detail lists every evaluation of the record with its rule version and status, so a result revised after late data shows what it replaced.

### R4 Review decisions
- **AC4.1** `qa` can record `inspect`, `accept` or `needs_data` with a note of up to 500 characters. `manager` and `auditor` get 403.
- **AC4.2** A new decision adds a revision. Earlier revisions stay visible.
- **AC4.3** Repeating a request with the same idempotency key and body returns the original result. The same key with a different body returns 409.
- **AC4.5** A decision covers the evaluation the reviewer saw. Submitting against an older evaluation returns 409. A newer evaluation puts the weld back into the queue and marks the earlier decision as outdated.
- **AC4.4** The database rejects UPDATE, DELETE and TRUNCATE on decisions, evaluations, check results, excursions, unverified spans, window limits and audit events.

### R5 Evidence package
- **AC5.1** `qa` and `auditor` can export one weld as a JSON document with a schema version, the record, check results with rule version and thresholds, decision history, audit events and the SHA-256 digest of the raw samples taken at evaluation time. While the samples are kept, the package says whether they still match.
- **AC5.2** The package states what it is: supporting process evidence for a weld ID, not a code-compliant weld record.
- **AC5.3** The digest does not depend on the order or repetition of samples. The package is signed (ES256) and can be verified with the published keys.

### R6 Access control and tenancy
- **AC6.1** Every endpoint except health, published keys, API documentation, sign-in and the counts on the first page requires a valid token: signature, expiry, issuer and audience are checked.
- **AC6.2** Tenant isolation is enforced by row-level security in the database. A token for tenant A reading a weld of tenant B by its exact ID gets 404.
- **AC6.3** The role matrix in section 2 is enforced on the server.
- **AC6.5** The review service cannot write records or results, and the ingestion service cannot write decisions. The database enforces both.
- **AC6.4** Sign-in, decisions and exports write an audit event.

### R7 Ingestion
- **AC7.1** Sending the same chunk twice changes nothing. Chunks may arrive out of order. A different reading for an instant already received is stored beside the first one, so the conflict stays in the record and any later evaluation sees it.
- **AC7.2** A chunk arriving after the record was closed triggers re-evaluation and marks the weld as revised.
- **AC7.3** A cell token can ingest for its own cell and nothing else. A production deployment does not issue demo cell tokens unless configured to.
- **AC7.4** A state timeline whose spans overlap or lie outside the record is refused, and the record stays open.

### R8 Data at scale
- **AC8.1** The full seed holds at least 200,000 weld records and 20,000,000 raw samples. Raw samples are partitioned by month.
- **AC8.2** Raw retention is a partition drop. A weld whose raw samples expired keeps its check results and shows raw telemetry as `expired`.
- **AC8.3** A request that gets no database connection within three seconds is answered with 503 `overloaded` and `Retry-After`, not as a fault of the server. The page says that the service is busy and offers to try again. A request that the gateway turned away is repeated by the page itself, at most twice; an answer of the API is not.

### R9 Quality gates
- **AC9.1** CI runs formatting, lint, type check, unit tests, integration tests on a real PostgreSQL, end-to-end tests, build and a dependency audit.

### R10 Security baseline
- **AC10.1** All input is validated against the shared contract. SQL is parameterised. Errors never expose stack traces.
- **AC10.2** Rate limiting, security headers and a CORS allow-list are on. No secret is committed. `docs/security.md` maps the OWASP Top 10 to what is done and what is not.

### R11 Observability
- **AC11.1** Structured logs carry a request ID that is also returned in error responses. `/healthz` reports database reachability.
- **AC11.2** The queue shows when data was last ingested.

### R12 Usability
- **AC12.1** Table, filters and player work from the keyboard. Layout holds at 1280 px and 390 px widths.
- **AC12.2** The queue and the overview say in a sentence or two each what a window is and what the statuses mean.

### R13 First page
- **AC13.1** The first page needs no session. It says what the product is for, shows how much data the system holds, and lets a visitor choose either shop and enter in any of the three roles with one click. It still works when the counts cannot be read.
- **AC13.2** The moving example can be paused, and stands still for a visitor who asked for less motion.
- **AC13.3** Role and shop can be changed from the header. Either change opens the page the role starts on (AC13.6). Nothing loaded for the last role or shop stays on screen.
- **AC13.4** `/find/<weld number>` opens the weld with this number. If there is not exactly one, it opens the queue filtered by the number.
- **AC13.5** A figure about the world outside the product links to its public source. A figure about the project has its measurement in the repository.
- **AC13.6** Each role starts on its own tab in the header: the quality engineer on the review queue, the production manager on the overview, the auditor on the decided welds. The current tab is marked.

### R14 Live test
- **AC14.1** `POST /v1/live-checks/:name` proves one promise with the real code and the real database, and answers with one sentence of measured numbers, also when the promise does not hold. There are seven: a drop of the current is found (AC2.1), data sent twice changes nothing (AC7.1), lost data is never in window (AC2.4), late data leads to a new evaluation (AC7.2), contradictory data is not believed (AC2.5), a decision sent twice is recorded once (AC4.3), and a decision on a replaced evaluation is refused (AC4.5).
- **AC14.2** No row of a check stays in the database, whether it held, did not hold or broke off.
- **AC14.3** A check needs a token and uses the shop of that token. It has a rate limit of its own, and exists only while demo sign-in is on.
- **AC14.4** Every answer of the API carries `Server-Timing` with the time from the request to the answer, so that a page can tell it from the time of the network.
- **AC14.5** One button on the first page starts 14 checks against the running system, one after another. Three cards show the main results: how fast a weld opens, how the queue answers many users at once, and whether data lost in an outage is recovered. The full list below them can be opened: each check with its requirement, its state as an icon and a word, and what was measured. Before the first run there are no figures.
- **AC14.6** Speed is measured in the visitor's browser, with the way there and back: twelve requests to the queue within 0.5 s each, five reads of a weld with its signals within 0.5 s each, and requests from several users at the same moment within 1 s each. The visitor chooses 1, 5 or 10 users for a run, and every user has a session of their own. The page names the AWS limits such a run can meet. A request that is turned away with 429 or 503 is sent again up to three times, and the waiting counts. Only the requests that wake the system up do not count, and the page says so.
- **AC14.7** Evidence holds only if the browser finds the signature valid and refuses a copy with one character changed. Access holds only if another shop gets 404 for the exact ID, a manager gets 403 for a complete decision, and a changed token gets 401.
- **AC14.8** A check that does not hold says why in a plain sentence, and the others go on. An answer that breaks the shared contract does not hold. The summary counts only what held.
- **AC14.9** The test signs in by itself and keeps these sessions in memory. The visitor's session is neither used nor changed. Starting it twice runs it once, and leaving the page ends it.

### R15 Guided tours
- **AC15.1** Choosing a role on the first page or in the header opens the page of that role (AC13.6) and starts its tour. It starts by itself each time until the visitor presses "Skip tour", for each role on its own and in that browser tab; the header starts it again at any time. A visitor who asked for a weld or a page gets that page and no tour.
- **AC15.2** The tour works through the role's own task on the live pages. It presses the real controls, one stop after the other, and says at each what the person does.
- **AC15.3** The visitor can skip the tour at any moment. A press on the page or Escape ends it too, and the press does what it always does. The visitor continues where the tour was.
- **AC15.4** A tour records no decision and downloads no file. It leaves both to the visitor.
- **AC15.5** For a visitor who asked for less motion nothing moves by itself: the tour waits for "Next".

### R16 Patterns
- **AC16.1** The rule of D13 names a factor that stands out, and names nothing when none does or when there are too few welds to compare.
- **AC16.2** A factor is not named for what another one causes, and a signal that only moves together with another one is not named as a finding of its own.
- **AC16.3** The link of a pattern opens the queue filtered to exactly the welds it counts: status, factor, findings and period.
- **AC16.4** Patterns are the first thing on the start page of the quality engineer, for the last 30 days up to the newest record, and on the overview, for its period. The page says so when nothing stands out or when the comparison is not available. The list of welds does not wait for them. When the period changes, the comparison before stays until the new one is there.
- **AC16.5** Each pattern says where to look first and what to do next. For a period with dates it also says how many such welds a week the past rate would give, beside the number at the rate of the other welds. This is the past rate carried on, not a forecast.
- **AC16.6** The first page says how the product gets from many flagged welds to a few things to check, and what each role gains from it.
- **AC16.7** The generated data holds a case planted on purpose: during the last quarter of the period the robots of Northline, at two sites, also run software version 4.3.0, and most of their wire feed deviations happen on it. The rule finds the version by name. The documents say that it is planted.
- **AC16.8** A second case planted on purpose: one batch of wire, used on several cells of Northline at two sites, carries most of their current deviations. No cell stands out by itself. The rule finds the batch by name, beside the patterns that were there before. The documents say that it is planted.
- **AC16.10** Right below its rate, each pattern shows its priority (its place in the order of D13) and its severity (D8b): the step of the flagged weld in the middle and how many are high. For missing data the severity is unknown. Each has a button that says how it is counted, with the figures of this pattern.
- **AC16.9** The detail page shows the wire batch of a weld, or that it was not recorded. A record that arrives without one is accepted.

### R17 Fixed causes
- **AC17.1** `qa` can close a pattern with a note of up to 500 characters: its cause is fixed. It leaves the list for the welds seen so far. It decides nothing about those welds, and the page says so. `manager` and `auditor` get 403. Repeating the request with the same key records it once (AC4.3).
- **AC17.2** Welds after a closing are compared on their own. If the pattern stands out among them, it is back and shows what was done before.
- **AC17.3** Fixed causes stay listed with who closed them, when, the note and what came in since: below the patterns, and above the decided welds for the auditor. A closing cannot be changed or removed, and writes an audit event. On the public site each visitor sees only their own, in every role, until the nightly reset.

### R18 Early warning
- **AC18.1** The rule of D14 names a signal whose margin shrinks steadily while its welds are in window, and names nothing when margins are level, only scatter, have stopped falling, or when there are too few welds.
- **AC18.2** The overview shows each warning with cell, signal, limit, the margin two weeks ago and now, the range of days left, the daily margins as a chart with the line carried on to the limit, and what to check. It says that all these welds are in window, and that the date is a trend and not a promise. It says so when no signal is moving, and how many were looked at.
- **AC18.3** A warning opens the queue filtered to that cell and the last 14 days. It flags no weld and changes no status.
- **AC18.4** The generated data holds a case planted on purpose: in the last 21 days the current of cell C-01 sinks towards its lower limit while every weld stays in window. The rule finds it and names nothing else, in either shop. The documents say that it is planted.

### R19 Playbook
- **AC19.1** The texts "where to look first" and "what to do next" on a pattern or a warning come from the playbook of the shop (D15), chosen by dimension, status and findings. `{name}` and `{signals}` are filled in.
- **AC19.2** Every role can read the playbook. `qa` edits it; `manager` and `auditor` get 403. An edit adds a revision and writes an audit event. The two shops start with texts that differ.
- **AC19.3** On the public site each visitor sees only their own edits until the nightly reset.
- **AC19.4** A pattern or warning shows what the shop did before about the same kind of trouble: the notes of earlier closings, two at most.
- **AC19.5** The page says from how many welds, cells, versions, procedures and wire batches the patterns were counted, and that they were counted for this request.

## 5. Out of scope

- Detecting anything in the video. Events and states arrive with the record.
- Heat input. It needs travel speed and, for waveform-controlled processes, energy sampled far faster than this record.
- Comparing arc-on time across source classes.
- WPS, PQR and welder qualification management.
- Real-time alerting. Checks run when a record closes.
- Proving a cause. Patterns say where to look (D13).
- Shifts. Days are supported; shift calendars are not.

## 6. Open assumptions to confirm with a welding engineer

1. Each adaptive state has its own approved window (D5).
2. 200 ms is a meaningful minimum excursion at 20 Hz (D8). The rule looks at duration, not size: a 150 ms loss of arc is not an excursion. Arc loss probably deserves its own rule.
3. Start and stop exclusions of 500 and 300 ms (D6).
4. Which parameters each source class measures (D3).
5. A conflicting tick should make the parameter not verifiable (D9).
6. The controller reaches its new parameters faster than `minExcursionMs` after a state change. A slower ramp would be flagged and needs a settling exclusion.
7. Root, fill and cap passes normally have different windows. Here a window belongs to a WPS revision and state only.
8. 5 % is a sensible limit for the share outside (D8a).
9. Time outside times distance outside is a useful order for the queue (D8b), and a window width of current matters as much as one of voltage or speed. The steps of high and medium severity are starting values: on the generated data about a quarter of the welds is high and a quarter low.
10. The next steps shown with a pattern (AC16.5) are general checks, such as contact tip, wire feed and ground connection. The right order for a real cell is for its engineers to say.

## 7. Known limits

- One row per sample suits 20 Hz parameters and tens of cells. At about a hundred cells raw samples belong in object storage, one compressed object per weld, with results and a preview in PostgreSQL. The queue never reads raw samples and would not change.
- "Inspect" has no recorded outcome, so how often a flag was confirmed cannot be measured. That is the first thing to add with a real shop.
- Append-only tables conflict with a request to erase a person's name. Reviewer and operator names would need to become references.
- Days are counted by the database and shown by the browser, each with its own time zone table. British Columbia stopped changing its clocks in 2026, so a browser or server with an older table is an hour off there in winter. Sending the bounds of each day from the server would remove the difference.
- Clips are served from a public path. Real clips need signed URLs.
