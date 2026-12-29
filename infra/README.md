# Deployment

AWS deployment of Weld Review: one command up, one command down. The data is synthetic.

## Architecture

```
                         HTTPS, *.cloudfront.net or an own domain
  browser ─────────────► CloudFront ── security response headers
                           │
         default, /media/* │                    │ /v1/*  /healthz  /.well-known/*  /docs*
         (SPA rewrite on   │                    │ (no caching, all methods, Host not forwarded)
          the default)     ▼                    ▼
                    S3 bucket (private,   API Gateway HTTP API (throttled: 100/s, burst 200)
                    origin access              │
                    control)                   ▼            EventBridge, every 5 min
                                   ┌─ VPC: 2 private subnets, 2 zones, no route out ─────────┐
  deploy.sh ── lambda invoke ────► │  ops Lambda (15 min, 3008 MB)    API Lambda (1024 MB) ◄─┼── keep warm
                                   │        │ owner login                  │ app + ingest     │
                                   │        └────────► RDS PostgreSQL 17 ◄─┘  (TLS, 5432)     │
                                   └──────────────────────────────────────────────────────────┘
  Secrets Manager ── resolved by CloudFormation into the functions' environment at deploy time
```

## Deploy and destroy

Needs AWS CLI v2, Node 22.13 or newer, `curl`, and `npm install` already done at the repository root. SAM CLI is
not needed: `aws cloudformation package` and `deploy` handle the template, so an old SAM CLI that does not
know `nodejs22.x` cannot get in the way.

```sh
AWS_PROFILE=<profile> AWS_REGION=<region> infra/deploy.sh
AWS_PROFILE=<profile> AWS_REGION=<region> infra/destroy.sh
```

Both refuse to run without an explicit profile and region (or with access keys in the environment), show
the account and caller, and wait for you to type the account id.

`deploy.sh` creates the secrets once, downloads the RDS certificate bundle, builds, deploys the stack,
uploads the web build with the clip, invalidates the cache, migrates, seeds in slices and prints the URL.
It is safe to run again.

| Variable | Default | Meaning |
|---|---|---|
| `STAGE` | `demo` | Environment name; a second name gives a second, separate stack |
| `DB_INSTANCE_CLASS` | `db.t4g.micro` | Database size |
| `KEEP_WARM` | `true` | The 5 minute warm-up call |
| `DEMO_SIGN_IN` | `true` | Anyone with the URL can sign in as a demo role; `false` leaves no way to sign in |
| `SEED_PROFILE` | `full` | `ci` (300 welds), `dev` (30,000), `full` (210,000 welds, AC8.1) |
| `SEED_SLICE` | `5000` | Records per invocation; lower it if a slice nears 15 minutes |
| `SEED` | `2026` | Generator seed |
| `SITE_DOMAIN` | none | Own address of the site, such as `weld-review.example.com`. Its DNS record points to the stack output `DistributionDomain`. Left out, the stack keeps the address it has |
| `CERTIFICATE_ARN` | none | Issued ACM certificate for `SITE_DOMAIN`, from `us-east-1`. Required with `SITE_DOMAIN` |

**Interrupted seed.** Run `deploy.sh` again with the same variables. Progress and the reference instant are
kept in `infra/.cache/`, and records already loaded are skipped. If that file is lost while the database
holds a partial load, destroy and deploy again. A database that already holds at least the profile's number
of welds is not seeded. Each batch is one transaction and a weld that exists is skipped with its children,
so a repeated slice never duplicates. After a timeout, wait a few minutes first: the database can hold the
dead connection's locks until it notices.

**Changed names and texts.** The migrate step runs on every deployment. It also brings the names of shops, the
sites of cells, the descriptions of procedures and the standard playbook texts (spec D15) up to date, so a
loaded database needs no new seed for them. A playbook entry that a shop has edited keeps the shop's text.

**Changed records.** When the database is already loaded, `deploy.sh` then runs `{"action":"relabel"}`. It
brings the records to what the generator gives today, without loading them again:

- the planted software version (spec D13)
- the wire batch of every weld (AC16.8), where it is missing or differs
- the margins of welds that keep their raw samples (D14), where they are missing
- the readings of the planted wear on cell C-01 (AC18.4), with the digest of each evaluation
- one fixed cause for cell C-01, with its audit event

No result and no decision changes. A record that has had another evaluation since the load is left alone. The
action needs the `SEED` and `SEED_PROFILE` the database was loaded with, and `deploy.sh` prints what changed.
It can run on a live site: readings are replaced in transactions of at most 250 welds. Each one switches the
append-only guard of two tables off for its last moments, and gives up when it waits longer than 10 seconds
for a lock. A run that stopped half way is continued by the next one. On a laptop, with the `full` profile, the
first run took 50 seconds and a run with nothing to do 19. That was before the wire batches, for which every
record is generated again and not only the newest: an estimated 30 seconds more. They are written 1,000 welds at a
time, and a decision made meanwhile waited a quarter of a second at most. On AWS it has not been measured yet.

**An update of a running system.** The new API is live a moment before the migrations run. When a migration
adds a column the API reads, as 0012 does with `severity`, the queue answers with an error until it is done.
The same holds for the early warning and the playbook until 0015 and 0016 have run, for the wire batch until 0017 has, and for the early warning again until 0018 has.
Migrations 0012, 0013 and 0017 also rebuild the indexes of the queue, which blocks reads of the welds meanwhile. To
go back, deploy the commit from before. The added columns can stay: the old API does not read them. But the
indexes in the old queue order are gone, so its queue gives the right order and is slower than it was.

## Seed size and time (expectations from before the first deployment)

The `full` profile is 210,000 welds and about 23 million raw samples (the newest 100 days keep them). The time
it took on AWS is in [docs/performance.md](../docs/performance.md).

| Question | Expectation | Basis |
|---|---|---|
| Time | 20 to 40 minutes in 42 slices | `dev` (30,000 welds, 2 million samples) loads in 20 s on a laptop; the function and database are assumed 5 to 10 times slower |
| Longest slice | 3 to 7 minutes of the 15 allowed | The newest records carry the samples: up to about 2 million in one slice of 5,000 |
| Function memory | well within 3008 MB | The loader streams and holds one batch (500 welds or 200,000 samples) |
| Storage | about 4 to 5 GB of the 20 GB | About 110 bytes per sample with its key (2.5 GB), the other tables and indexes under 1 GB, plus write-ahead log |
| CPU credits | used up, without slowing down | RDS `t4g` classes run in unlimited mode, so extra CPU is billed (about 0.08 USD per vCPU hour), not throttled |
| Disk throughput | enough | The instance can burst above its baseline for about 30 minutes a day; a longer load slows down but continues |

If a slice comes close to 15 minutes, set `SEED_SLICE=2000` and run again.

## Demo reset

With demo sign-in on, a schedule calls the operations function at 09:00 UTC every day with
`{"action":"reset-demo"}`. It removes the decisions, fixed causes, playbook edits and audit events of demo
visitors; seeded ones stay.

## Only one way in

CloudFront adds an `x-origin-secret` header that the API requires, so calls to the API's own `execute-api`
address get 403. The API Gateway stage allows 100 requests per second with bursts of 200, for all visitors
together. The keep-warm event carries the same header.

**Failed first deployment.** A stack left in `ROLLBACK_COMPLETE` cannot be updated: run `destroy.sh`, then
deploy again.

**What destroy removes.** The stack (database included, no final snapshot), the bucket contents, the secret,
this stage's deployment artifacts, and the artifact bucket if it is then empty. Deleting the network
interfaces of functions in a VPC can take a while; if the stack deletion times out, run it again.

## Monthly cost

Estimates from list prices in a US region as remembered when this was written, not looked up. **Confirm with
the AWS Pricing Calculator for your region before relying on them.** Assumptions: one stage, 730 hours, a
demo with under 100,000 requests and under 10 GB of transfer a month, under 1 GB of logs, no free tier
beyond the always-free CloudFront and Lambda allowances.

| Item | Assumption | USD per month |
|---|---|---|
| RDS `db.t4g.micro`, single zone | about 0.016 per hour | 12 |
| RDS storage, 20 GB gp3 | about 0.115 per GB | 2.3 |
| RDS backups | 1 day, within the free amount (up to the database size) | 0 |
| Secrets Manager | 1 secret | 0.4 |
| Lambda | requests plus 8,640 warm-up calls, inside the free allowance | 0 |
| API Gateway HTTP API | about 1.00 per million requests | under 0.2 |
| CloudFront and functions | inside the free allowance | 0 |
| S3 | a few MB of web build, clip and artifacts | under 0.1 |
| CloudWatch Logs | about 0.50 per GB ingested, 14 days kept | under 0.5 |
| NAT gateway, interface endpoints, public IPv4 | none | 0 |
| **Total** | | **about 15 to 16** |

One-off: the full seed uses under an hour of a 3008 MB function (under 0.2 USD) and may spend surplus CPU
credits on the burstable database (under 0.2 USD). Stopping costs means `destroy.sh`.

## Why these choices

| Choice | Reason |
|---|---|
| One CloudFront distribution | One origin for the web app and the API, HTTPS without owning a domain |
| Rewrite function, not custom error responses | Error responses apply to the whole distribution and would turn the API's 404 (AC6.2) into a page |
| Lambda and HTTP API | Nothing to run or patch; almost free when idle |
| RDS in private subnets | The data model needs PostgreSQL (row-level security, partitions); nothing on the internet can reach it |
| No NAT gateway or endpoints | The functions call only the database; NAT alone would cost more than the rest together |
| Secrets as dynamic references | Follows from having no route to Secrets Manager; no value is in the repository or the template |
| Three database logins | The API reads and decides as `weld_app` and ingests as `weld_ingest`, both under row-level security; only the operations function holds the owner password |
| Operations function | Migrations and the seed run next to the database, with no bastion or public access |
| HTTP API as plain resources | Avoids a dependency cycle: API, function, CORS origin, distribution, API |

## Known limits of this setup

- The origin secret is visible to anyone allowed to read the distribution, the schedule or the function
  configuration.
- The application's rate limit counts per function instance. The API Gateway throttle is the only shared
  ceiling, and one visitor can use all of it.
- The visitor address for that limit assumes two proxies (`TRUST_PROXY=2`). Checked on the first deployment:
  `remoteAddress` in the API log was the visitor's own.
- Resolved secrets are readable by anyone allowed to read the function configuration. Changing a secret does
  nothing until the functions and database are updated by a deployment.
- No reserved concurrency (new accounts often cannot reserve any), so a burst could use up the database's
  connections. Each instance holds at most 2 per pool (application and ingestion).
- A new AWS account runs at most 10 Lambda functions at once. The gateway refuses requests beyond that with
  503, and the page repeats them. The quota can be raised without charge (Lambda, concurrent executions).

## What a production deployment would change

The first page shows this as one map with a switch and six short lines. These are the reasons. Every part of
today's stack stays. Figures are from [docs/scaling.md](../docs/scaling.md).

**The six limits**

- **Data.** Today the welds are generated, and a simulator sends more through the real API. No real machine is
  connected, and the welding limits are assumptions. A company starts with one real cell: a gateway beside it reads
  the export of its controller, keeps the data while the network is down and sends it in numbered blocks. The
  welding engineer confirms the limits.
- **Storage.** Eleven robots that weld four hours a day would fill today's 20 GB in about 45 days. The gateway
  puts its blocks on S3, in a private bucket, where a reading takes a twentieth of the space. The database keeps
  the readings of the last weeks, and the results, the decisions and a small chart of every weld. A larger disk
  alone helps up to about a hundred cells. The functions need a gateway endpoint for S3, because the network has
  no route out.
- **Ten times the welds.** The overview counts every weld each time it opens: 0.07 s now, 0.7 s with ten times as
  many. Totals per day, cell and procedure, updated with every result and decision, bring it to 0.03 s.
- **Late data.** The API checks a weld again with every late packet, while the cell waits for the answer. After a
  long outage that is thousands of checks. At a company every block on S3 puts a message in a queue (SQS). A
  worker function with the same rules reads the queue and checks each weld once, when all its blocks are in.
- **Sign-in.** One click picks a role, so a decision does not prove who made it. A company has an identity
  provider. The API accepts its keys through `JWT_JWKS_URL`, which also needs a network path for the function; the
  web app still needs the login flow, and demo sign-in is switched off. Each cell gets a certificate of its own,
  which can be withdrawn without touching the others.
- **Outage.** Today there is one database in one data centre, with one day of backups. If it fails, no weld opens
  until it is repaired. A company adds a standby in a second data centre (Multi-AZ), longer backups with a restore
  that has been tried, deletion protection, and data that stays when the stack is deleted.

**Behind the map**

- **Past results.** Every result keeps its limits, its rule version and a fingerprint of its samples. Once late
  samples arrive, nobody can tell which of them an older result used. With the numbers of its blocks kept beside
  each result, any past result can be calculated again.
- **Weld video.** Seven welds share one generated clip, served from `/media/*` to anyone. A real clip shows a
  customer's work. The gateway uploads one clip per weld to a private prefix, and people open it through a signed
  CloudFront link that expires.
- **Alarms.** Today nothing raises one. A person on duty hears about errors, slow answers, waiting messages and a
  full database; tracing shows where the time goes.
- **Edge.** AWS WAF with managed rules and rate limits, access logs, and the `execute-api` address disabled
  instead of guarded by a shared header.
- **Connections.** RDS Proxy between the functions and the database.
- **Secrets.** Rotation, and reading secrets at run time through an endpoint instead of the environment.
- **Delivery.** Deployment from CI with a role assumed through OIDC, no long-lived keys, a change set reviewed
  before it runs.

**Order of work.** After the first real cell come past results, so that a reviewer can trust them; then the
totals, which slow down first; then the queue, so that no cell has to wait.
