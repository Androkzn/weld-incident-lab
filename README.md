# Weld Review

[![CI](https://github.com/Androkzn/weld-incident-lab/actions/workflows/ci.yml/badge.svg)](https://github.com/Androkzn/weld-incident-lab/actions/workflows/ci.yml)

**Weld Review checks every robot weld record against its welding procedure and lists the welds a person should look at, with the reason and the exact second.** It is made for quality engineers whose robot cells record thousands of welds a week, more than anyone can inspect. If data is missing, it says so and does not assume the weld was fine.

## [Open it live: https://weld-review.andreitekhtelev.dev][live]

[![First page of Weld Review: a weld-pool clip above the welding current, which drops below its limit, the amount of data, and three roles to step into](docs/images/first-page.jpg)][live]

**[Run the live test](https://weld-review.andreitekhtelev.dev/#live-test).** Choose a load, and your browser runs 14 checks against the live system. The queue must answer within 0.5&nbsp;s every time. Test welds go through the real ingestion and are rolled back: lost readings must be recovered, contradictory ones not trusted. A changed signed record and a forged sign-in must be caught.

[![The live test after a run: 14 of 14 checks passed, with review latency, parallel requests and data recovery](docs/images/live-test.jpg)](https://weld-review.andreitekhtelev.dev/#live-test)

**23 million** sensor samples · **210,000** weld records · **17,136** need a person (8.2&nbsp;%) · **0.1&nbsp;s** typical queue response

Pick a role and you are in. Each role opens with a tour of about 30 seconds through that person's work, and you can skip it. This is the system itself, running on AWS as it would at a customer: a real API and a real PostgreSQL database with all 210,000 welds. Only the weld records are generated.

## Three answers, not two

- **Out of window**: a signal left the limits of the welding procedure (WPS) for 0.2&nbsp;s or longer, or in more than 5&nbsp;% of its readings.
- **Not verifiable**: readings are missing or contradict each other, so nobody can say.
- **In window**: nothing was found in what this equipment measures. That does not mean the weld is good.

The first two are flagged. The queue puts the most serious on top, and a person decides: inspect the weld, accept the record or ask for the missing data.

## One weld, seven situations

The same weld, recorded seven times. A useful check has to tell them apart. Each link opens it live: pick a role, and the weld is there. Click its chart, and the clip jumps to that moment. Short on time? Open the first two.

| Open&nbsp;it&nbsp;live | What happens | What the product answers |
|---|---|---|
| [W-990001] | The current is too low for 2.2&nbsp;s | **Out of window.** On top of the queue |
| [W-990002] | The readings of that drop are lost | **Not verifiable.** The gap is shown, not guessed |
| [W-990003] | The same seconds come in two versions | **Not verifiable.** Both are kept, neither is trusted |
| [W-990004] | The camera clock is 180 ms off | **Out of window.** Clip and signals are lined up |
| [W-990005] | Nobody measured the camera clock | **Out of window.** A warning: the clip may be off |
| [W-990006] | Lost readings arrive after the decision | **Now out of window.** The decision is outdated |
| [W-990007] | Nothing leaves the limits | **In window.** Not flagged, but no proof of quality |

| W-990001: the current left its limits | W-990002: the same seconds are missing |
|:---:|:---:|
| ![Weld W-990001: the current drops to 180 A, below its limit of 210 A, marked in red between the weld-pool clip and the decision panel](docs/images/weld-out-of-window.jpg) | ![Weld W-990002: the seconds without samples are hatched on the signals and called not verifiable](docs/images/weld-not-verifiable.jpg) |
| **The queue: what to look at first, and why** | **The overview: which cell stands out** |
| ![Review queue: flagged welds with status and reason, the longest time outside the limits first](docs/images/queue.jpg) | ![Overview: a notice names the cell with about four times the out-of-window rate of the others, above the rates by day](docs/images/overview.jpg) |

## Six problems it addresses

- **More welds than anyone can inspect.** The most serious records come first, each with the reason it is there.
- **A two-second fault is easy to miss.** Each reading is compared with the limits for its moment.
- **Months later, someone asks why.** One signed file holds results, limits, rule version and decision.
- **Missing data looks like no problem.** Welds with lost or contradictory readings are listed, not passed over.
- **One system, many customers.** The database itself keeps their records apart, even if a query forgets to filter.
- **Faults are hard to reproduce.** A simulator replays seven of them and checks each outcome.

How real each one is, with public sources: [docs/challenges.md](docs/challenges.md#how-real-the-problems-are).

## Three roles, two shops

[![The tour of the quality engineer: a pointer with the engineer's picture presses Play, the clip runs in false colours, and the weld pool dims as the current drops below its limit](docs/images/tour.jpg)][live]

- **Quality engineer**: "Which welds do I inspect today?" Starts on the review queue. The tour opens the first weld, plays the moment it left its limits and leaves the decision to you.
- **Production manager**: "Which cell needs attention?" Starts on the overview. The tour compares days, cells and procedures, then opens the welds behind a number.
- **Auditor**: "Can I trust the record of this weld?" Starts on the decided welds. The tour checks who decided, which version of the rule was used and what the record cannot prove, and ends at the signed evidence.

Why two shops? Northline Fabrication builds pipe skids for data centres, Harbour Pipe Works pipe spools for ships. Their limits differ, so limits are data, not code. Their records never mix: Harbour cannot find W-990001.

## How it is built

Cells write records, people write decisions. One API serves both through two database logins, so neither side can change what the other wrote. TypeScript throughout: React, Redux Toolkit, Node.js, Fastify, PostgreSQL&nbsp;17.

```mermaid
flowchart LR
    cell["Robot cell<br/>(simulated)"] -->|weld records| ingest["API: ingestion<br/>own database login"]
    ingest -->|samples| db[("PostgreSQL<br/>on RDS")]
    ingest --> rules["Rules<br/>limits, gaps, conflicts"]
    rules -->|results| db
    person["Quality engineer,<br/>manager, auditor"] --> web["Web app and clips<br/>CloudFront, S3"]
    web <--> review["API: review<br/>own database login"]
    review <-->|decisions| db
```

| If you want to see | Look at |
|---|---|
| The rules that decide a status, as pure functions | [packages/core](packages/core/src/index.ts) |
| Clip and signals on one clock, camera offset included | [useWeldClock.ts](apps/web/src/features/weld-detail/useWeldClock.ts) |
| Late, repeated and contradictory data | [ingest/chunk.ts](apps/api/src/ingest/chunk.ts) |
| A bad network that loses, repeats and reorders real HTTP calls | [tools/sim/src/link.ts](tools/sim/src/link.ts) |
| Customers kept apart, and evidence that can only be added to | [0001_init.sql](db/migrations/0001_init.sql) |
| A queue in which any page costs the same as the first | [queries/queue.ts](apps/api/src/queries/queue.ts) |
| Charts that keep a one-sample spike when zoomed out | [queries/signals.ts](apps/api/src/queries/signals.ts) |
| The zod contract that server and browser are both checked against | [packages/contracts](packages/contracts/src/index.ts) |
| The live test, in the browser and on the server | [checks.ts](apps/web/src/live-test/checks.ts), [records.ts](apps/api/src/live-checks/records.ts) |

## The same setup at a customer

One command creates all of it in the company's own AWS account, another removes it. Both ask first.

```sh
AWS_PROFILE=<profile> AWS_REGION=<region> infra/deploy.sh
AWS_PROFILE=<profile> AWS_REGION=<region> infra/destroy.sh
```

[infra/template.yaml](infra/template.yaml) describes it: web app and clips on S3 and CloudFront, API on API Gateway and Lambda, PostgreSQL on RDS in a private network, jobs on EventBridge, passwords in Secrets Manager.

What I would change for a company, and [why](infra/README.md#what-a-production-deployment-would-change):

| | Today | At a company |
|---|---|---|
| **Data** | Generated | From real robot cells |
| **Storage** (eleven robots) | Full after 45 days | Years, on S3 |
| **10× the welds** (on a laptop) | Overview takes 0.7&nbsp;s | 0.03&nbsp;s with daily totals |
| **Late data** | The robot cell waits | A queue takes it |
| **Sign-in** | Pick a role | Company account |
| **Outage** | Down until repaired | A standby takes over |

## Run it yourself

With Node 22.13 or newer, and Docker for the local database:

```sh
git clone https://github.com/Androkzn/weld-incident-lab.git && cd weld-incident-lab
npm install && cp .env.example .env
npm run db:up && npm run db:migrate
npm run db:seed -- --profile dev        # 30,000 welds, the seven above included
npm run start -w @weld/api              # http://localhost:3001, API documentation at /docs
npm run dev -w @weld/web                # http://localhost:5173, in a second terminal
npm run simulate -- --scenario outage   # in a third: the network drops in the middle of a weld
```

## Tests and documents

850+ automated tests (Vitest, Playwright) run on every push, for the API and the database on a real PostgreSQL. [One of them](apps/web/tests/e2e/review.spec.ts) walks a browser from the queue to a recorded decision. `npm run check` runs them all on your machine. Most names start with the requirement they prove: search for `AC2.4`.

- [Specification](docs/spec.md) and [decisions](docs/decisions.md): what has to hold, what was chosen, what was rejected
- [Performance](docs/performance.md): queue queries under 35 ms on a laptop (95th percentile), and the response times on AWS
- [Scaling](docs/scaling.md): with ten times as many welds the queue list still takes 3 ms, and counting for the overview breaks first
- [Security](docs/security.md): the OWASP Top 10, done and not done
- [Observations](docs/observations.md) and a [shop-floor checklist](docs/shop-floor-checklist.md): what to build next, and what to check beside a real cell

## What it is not

This is an independent project on real infrastructure. The weld records are generated, both shops are fictional, and no equipment vendor is involved. It controls no equipment, does not analyse the video and does not judge weld quality. Its limits are [assumptions for a welding engineer to confirm](docs/spec.md#6-open-assumptions-to-confirm-with-a-welding-engineer).

Built with AI coding assistants working from the specification. [AGENTS.md](AGENTS.md) holds the rules they followed.

[live]: https://weld-review.andreitekhtelev.dev
[W-990001]: https://weld-review.andreitekhtelev.dev/find/W-990001
[W-990002]: https://weld-review.andreitekhtelev.dev/find/W-990002
[W-990003]: https://weld-review.andreitekhtelev.dev/find/W-990003
[W-990004]: https://weld-review.andreitekhtelev.dev/find/W-990004
[W-990005]: https://weld-review.andreitekhtelev.dev/find/W-990005
[W-990006]: https://weld-review.andreitekhtelev.dev/find/W-990006
[W-990007]: https://weld-review.andreitekhtelev.dev/find/W-990007
