# Weld Review API

REST API over the Weld Review database: the review service people use, and the ingestion service cells
send records to. Independent project on synthetic data.

Request and response shapes are the schemas of `@weld/contracts` (and `@weld/contracts/ingest`); the
OpenAPI document generated from them is served at `/docs`.

## Run

```sh
npm run db:up && npm run db:migrate   # from the repository root, with .env copied from .env.example
npm run dev -w @weld/api              # http://127.0.0.1:3001
npm test -w @weld/api                 # creates and drops the database weld_api_test
```

`src/app.ts` builds the application, `src/server.ts` listens, `src/lambda.ts` exports the AWS Lambda
`handler`.

## Environment

| Variable | Default | Meaning |
|---|---|---|
| `APP_DATABASE_URL` | required | Login that is a member of `weld_app`. Serves everything people do. |
| `INGEST_DATABASE_URL` | required | Login that is a member of `weld_ingest`. Serves cells. |
| `PORT`, `HOST` | `3001`, `127.0.0.1` | Listen address of `server.ts`. |
| `JWT_ISSUER` | `weld-review-demo` | Expected and issued `iss`. |
| `JWT_AUDIENCE` | `weld-review-api` | `aud` of people's tokens. Cell tokens use `<audience>/ingest`. |
| `JWT_PRIVATE_JWK` | ephemeral | ES256 private key as JSON: signs demo tokens and evidence packages. Required when `NODE_ENV=production`. |
| `JWT_JWKS_URL` | unset | Verify tokens against an external identity provider (ES256 or RS256). Turns demo sign-in off. |
| `TOKEN_TTL_MINUTES` | `480` | Lifetime of demo tokens. |
| `DEMO_SIGN_IN` | `true` | When `false`, the demo routes answer 404 and every review note is shown. |
| `DEMO_INGEST` | `true`, `false` in production | Lets anyone with the URL open a demo cell session and send records. Has no effect when demo sign-in is off. |
| `CORS_ORIGINS` | empty | Comma list of allowed origins. No wildcard. |
| `TRUST_PROXY` | `0` | Number of proxies in front (`true` is 1), so rate limits see the visitor. CDN plus API gateway: `2`. |
| `ORIGIN_SECRET` | unset | When set (16 characters or more), a request without the same `x-origin-secret` header gets 403, `/healthz` included. |
| `MEDIA_BASE_URL` | `/media` | Prefix of clip URLs. |
| `LOG_LEVEL` | `info` | Logs are JSON lines with `requestId`. |
| `DB_POOL_MAX` | `5` | Connections per pool; there are two pools. |

Neither database login may own the tables or bypass row-level security; the API refuses to serve with
such a login. An external identity provider must issue `sub`, `name`, `role` (`qa`, `manager`,
`auditor`) and `tenant` (slug) for people, and `sub`, `tenant`, `cell` (cell name) for cells.

## Endpoints

| Endpoint | qa | manager | auditor | cell |
|---|---|---|---|---|
| `GET /healthz`, `/.well-known/jwks.json`, `/docs` | public | public | public | public |
| `GET /v1/auth/demo-options`, `POST /v1/auth/demo-session` | public | public | public | public |
| `POST /v1/auth/demo-cell-session` | public | public | public | public |
| `GET /v1/demo-dataset`: how much data the system holds, kept for 10 minutes | public | public | public | public |
| `GET /v1/me`, `/v1/filters`, `/v1/summary`, `/v1/totals` | 200 | 200 | 200 | 401 |
| `GET /v1/patterns`, `/v1/early-warnings`, `/v1/playbook` | 200 | 200 | 200 | 401 |
| `POST /v1/patterns/closings` | 201, 200 on replay | 403 | 403 | 401 |
| `POST /v1/playbook`: adds a revision | 201 | 403 | 403 | 401 |
| `GET /v1/welds`, `/v1/welds/:uid`, `/v1/welds/:uid/signals` | 200 | 200 | 200 | 401 |
| `POST /v1/welds/:uid/reviews` | 201, 200 on replay | 403 | 403 | 401 |
| `GET /v1/welds/:uid/evidence-package` | 200 | 403 | 200 | 401 |
| `POST /v1/live-checks/:name`: proves one promise of the specification and rolls back | 200 | 200 | 200 | 401 |
| `POST /v1/ingest/welds`, `.../:uid/chunks`, `.../:uid/close` | 401 | 401 | 401 | 200 |

A weld of another tenant, or of another cell for a cell token, answers 404. Errors have the shape
`{ error: { code, message, requestId } }`. Conflicts (409): `idempotency_conflict`, `stale_evaluation`,
`record_conflict`. Bodies are limited to 16 KB, chunks and close to 256 KB (413). When no database
connection becomes free within three seconds the answer is 503 `overloaded` with `Retry-After: 2`.

## Behaviour worth knowing

- A record is listed, counted and readable only once it is closed.
- "Unreviewed" means no decision on the current evaluation. A newer evaluation marks the decision
  `outdated` and returns the weld to the queue.
- `from` and `to` are both inclusive, on the start time. `byDay` uses calendar days of the tenant's zone.
- `reviews` and `evaluationHistory` are oldest first; the last entry is in force.
- A replayed review (same key, same reviewer, same body) answers 200 with the stored review, even when a
  newer evaluation exists by then.
- While demo sign-in is on, a note written by another demo visitor is replaced by a fixed sentence,
  also inside evidence packages.
- Signals: when the requested range has no more instants than `points`, each instant is one point and
  `bucketMs` is null; conflicting readings of an instant appear as its `min` and `max`.
- Ingestion: opening is idempotent by weld number; `startedAt` must lie within the last 400 days (a
  bound on the partitions a cell can create). An identical reading is dropped, a different one for the
  same instant is stored as the next variant. Chunks of one weld are serialised by a row lock. A chunk
  that adds something to a closed record appends an evaluation. A record whose raw data expired accepts
  no more chunks.
- Rate limits are per process and per client address, per minute: 600 in general, 60 for the demo
  sign-in, 60 for the live checks, 20 for the sign-in of a cell, 1200 per ingestion route. On Lambda a
  limit at the edge is still needed.
- `/v1/filters` uses the index of `db/migrations/0010_api_indexes.sql`: for a tenant with 75,000 welds
  `max(last_ingested_at)` took 28.8 ms without it and 0.13 ms with it (measured on schema version 1).

## Evidence package

`GET .../evidence-package` returns `{ document, jws }`. `jws` is a compact JWS (ES256, `typ`
`weld-evidence+json`) whose payload is `document`; verify it with the keys at `/.well-known/jwks.json`.
It has no issuer, audience or expiry, so it is never accepted as an access token. Replacing
`JWT_PRIVATE_JWK` makes earlier packages unverifiable unless the old public key is kept: key rotation
with several published keys is not implemented.

## Samples digest

`weld.evaluation.samplesSha256` is the SHA-256 of `canonicalSamples()` of `@weld/core` over the readings
the evaluation read: one line `tMs,current,voltage,wireFeedSpeed,travelSpeed,state` per distinct
reading, ordered by time, 32-bit precision, `state` as a word, an empty field for null. It does not
depend on the order or repetition of arrival. `rawSamplesMatchDigest` recomputes it from the rows still
held, and is null once they expired.
