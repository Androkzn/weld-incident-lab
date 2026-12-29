# Shop-floor conditions this system reproduces

Records from a shop floor are never clean. The simulator creates the following conditions on purpose, so that the product has to deal with them. The first table holds conditions that follow from physics, networks or shared software; any system of this kind meets them. The second lists what I cannot know from outside.

## Reproduced and tested

| Condition on the floor | How it is produced | What the product does | Criterion |
|---|---|---|---|
| The uplink drops during a weld | `npm run simulate -- --scenario outage` | "Not verifiable", with the missing stretch drawn on the signal | AC2.4, AC2.15 |
| The missing data arrives after the record closed | same scenario, second half | A second evaluation is added, the first one stays, and the weld is marked as revised | AC7.2, AC3.6 |
| It arrives after someone already decided | `--scenario reopened` | The weld returns to the queue and the decision is marked as outdated | AC4.5 |
| The network repeats or reorders chunks | `--scenario duplicate`, `reordered` | Nothing changes | AC7.1 |
| A resend disagrees with the first copy | `--scenario conflict` | Both readings are kept and the stretch is not verifiable | AC2.5, AC7.1 |
| The sample clock runs 0.1 % fast | `--scenario clock-drift` | No false conflict | AC2.12 |
| Camera and controller clocks disagree | showcase welds W-990004 and W-990005 | The offset is applied and shown; an unmeasured one is stated as unknown | AC3.5 |
| The controller changes parameters on purpose at a tack or gap | generated welds with a state timeline | Each state is compared with its own window | AC2.3, AC2.13 |
| A source does not measure everything | cells of class "external sensor package" | "Not measured", kept apart from both a finding and an all-clear | AC2.8 |
| A signal keeps crossing the limit for moments | rule tests | The share of time outside counts too | AC2.11 |
| The rules change next year | rule version, limits and sample digest stored with every evaluation | Old results stay, each with the rules and limits it used | AC2.9, AC5.3 |
| Millions of samples | 200,000+ welds and 20 million+ samples, see [performance.md](performance.md) | Queue pages stay fast; old raw data is dropped by partition and results stay | AC1.3, AC8.1, AC8.2 |
| Several customers in one database | two tenants | Isolation is enforced by the database, not by remembering a filter | AC6.2 |
| Different robots fail in the same way, because of something they share | planted in the generated data: software version 4.3.0 on three robots at two sites | The version is named with its cells, where to look first and what to do next | AC16.2, AC16.7 |
| Several cells deviate at once because of the wire they share | planted in the generated data: the number of wire batch WB-7741 is linked to current deviations on several cells at two sites; no reading was changed | The batch is named with its cells. A record without a batch is accepted and shown as "Not recorded" | AC16.8, AC16.9 |
| A signal moves towards its limit for weeks without crossing it | planted in the generated data: the current of cell C-01 during the last 21 days | An early warning names the cell and the signal, with a range of days. It flags no weld | AC18.1, AC18.4 |
| Another team has not delivered yet | the dashboard runs on a mock API (`npm run dev:mock -w @weld/web`) checked against the same contract as the server | Work continues, and drift between the two sides fails a test | contract tests |

## How real the problems are

The first page names six problems. For five of them there is a public source; each links to its source there. This is what the sources say, and what they do not.

| Problem | What the source says | What it does not say |
|---|---|---|
| More welds than anyone can inspect | Of 47 investigated incidents to which weld quality contributed, 26 % had insufficient percentage coverage of inspection as a cause ([HSE, RR1215, 2024](https://www.hse.gov.uk/Research/assets/docs/rr1215.pdf), page 6) | How this looks for robot cells. The incidents come from many sectors and 15 years |
| A two-second fault is easy to miss | In the same report, 21 % had incorrect application or awareness of welding parameters as a cause | How often a robot leaves its limits, and for how long. I found no public figure |
| Months later, someone asks why | Quality records are kept for at least 5 years ([CWB, audit preparation checklist](https://www.cwbgroup.org/document/1380), based on CSA W47.1) | Whether sensor data belongs to those records |
| Missing data looks like no problem | The simplest delivery mode of MQTT sends a message "zero or more times" ([AWS IoT](https://docs.aws.amazon.com/iot/latest/developerguide/mqtt.html)) | How often a shop loses data. That it goes unnoticed is my assumption |
| Many flags, one cause | Nothing: the cases on the page are planted in the generated data | How often flags share a cause in a real shop. That is the first thing to try on real records |
| A fixed fault comes back | Clause 10.2 of ISO 9001 is about nonconformity and corrective action, in the 2015 and in the 2026 edition ([Advisera](https://advisera.com/articles/iso-9001-2015-vs-9001-2026-main-differences/)) | How often a fault returns |

## Not known from outside

These would change the design, so they are the first things I would ask.

1. Where do limits per state come from? If a controller switches parameters when it meets a tack or a gap, how does a post-weld check tell an intended switch from drift?
2. Which team owns ingestion, and what does a record look like when it reaches the cloud?
3. How often do records arrive late or incomplete in practice, and who notices today?
4. What share of flagged welds turns out to need repair? Without that number nobody knows whether a threshold is right.
5. How long must raw telemetry and video be kept, for whom, and in which country?
6. Which part of a release is hardest to test before it reaches a customer?
7. How much does a signal wander from day to day in a cell with nothing wrong, and how does it move before a part is replaced? The thresholds of the early warning depend on both.
8. Is the wire batch known for each weld, and who records a spool change? Without it a pattern cannot name the wire.
