# Cell simulator

Plays a robot cell on a bad shop-floor network: it sends synthetic weld records to a running API through
the ingestion contract and injects link faults into the real HTTP calls. All data is synthetic.

## Run

With the API running and its database seeded:

```sh
npm run simulate -- --list
npm run simulate -- --scenario outage
npm run simulate -- --scenario all --speed 0
```

Options: `--api` (default `http://127.0.0.1:3001`), `--tenant northline`, `--cell R-01`, `--speed 10`
(times real time, 0 is as fast as possible), `--seed 1` (which chunks the link picks), `--weld-no`.

Each run prints a timeline, the weld page (`/welds/<uid>`) and expected against actual outcome.
Exit code: 0 as expected, 1 an outcome differs, 2 the run could not be made.

## Scenarios

The replayed weld has a 2.2 s current dip below its window (`clock-drift` uses a calm 48 s pass).

| Scenario | Shop-floor condition | What the product shows | Criterion |
|---|---|---|---|
| `clean` | Good link | Out of window, one evaluation | AC2.1 |
| `duplicate` | Sender repeats chunks | Same result, nothing stored twice | AC7.1 |
| `reordered` | Chunks overtake each other | Same result | AC7.1 |
| `outage` | Uplink drops during the dip | Not verifiable, then revised to out of window | AC2.4, AC7.2 |
| `conflict` | A faulty buffer resends other values | Not verifiable: conflicting samples | AC2.5, AC7.1 |
| `lost-reply` | Acknowledgements are lost | Retries change nothing | AC7.1 |
| `clock-drift` | Sample clock 0.1 % fast | In window, no conflict | AC2.12 |
| `reopened` | Accepted before the late data arrived | Decision outdated, weld back in the queue | AC4.5, AC3.6 |

## The client

Retries network errors, 429 (honouring `Retry-After`) and 5xx with exponential backoff and jitter.
Chunks it still cannot send wait in a bounded buffer (the oldest is discarded when full). It reports
the weld first and sends the backlog after closing it, so a long outage shows as a hole that fills in.
