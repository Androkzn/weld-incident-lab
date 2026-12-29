# Security

What protects this system, mapped to the OWASP Top 10 (2025), and what is missing. It holds synthetic data only. The last column is what I would do before a real customer's records went in.

| Risk | Done | Not done |
|---|---|---|
| **A01 Broken access control** | Every route except health, published keys, API documentation, demo sign-in and the counts on the first page needs a token. Roles are checked on the server. Tenants are separated by row-level security, and the service refuses to serve tenant data as a database role that could bypass it. Another tenant's weld answers 404, not 403. A cell token can write to its own cell and nowhere else. | Clips are served from a public path; real ones need signed URLs. |
| **A02 Security misconfiguration** | Security headers, a content security policy, a CORS allow-list with no wildcard. Configuration is validated at start and errors name the variable, never its value. The database has no public address, the bucket is private, and the API refuses requests that did not come through the CDN. | API documentation is public, on purpose for a demo. Styles allow `unsafe-inline`. |
| **A03 Software supply chain failures** | Lock file, `npm ci`, and an audit of the production dependencies that fails CI on high severity. Dependabot proposes updates every week. The CI token can only read, and checkouts do not keep credentials. | GitHub Actions are pinned to major versions, not commits. No bill of materials. |
| **A04 Cryptographic failures** | HTTPS only, with HSTS. Database storage is encrypted and its certificate is verified. Tokens and evidence packages are signed with ES256; only public key members are published. | One key signs both tokens and packages. Rotation needs a second published key, so that old packages stay verifiable. |
| **A05 Injection** | Every value is validated against the contract and sent to SQL as a parameter. React escapes output, and nothing inserts raw HTML. | |
| **A06 Insecure design** | Evidence and judgement are written by two different database roles. Evidence is append-only. A decision names the evaluation it was made on and is refused if that is out of date. A missing answer is shown as missing. | No limit on the number of samples or conflicting copies one record can hold. No formal threat model. |
| **A07 Authentication failures** | Signature, expiry, issuer and audience are checked, and only asymmetric algorithms are accepted. Sign-in is rate-limited. The API can verify tokens from an external identity provider, which switches demo sign-in off. | **The public site has no real sign-in: anyone with the URL can pick a role.** There is no login flow for an external provider in the web app. Tokens last an hour in the deployed system, eight by default, and cannot be revoked. The browser keeps the token in session storage, where a script injection could read it. |
| **A08 Software or data integrity failures** | Triggers reject changes to decisions, results, playbook revisions and audit events. Each evaluation stores a digest of its samples, and the exported package says whether they still match. | The database owner can still disable the triggers, as the nightly demo reset does. Proof against the owner needs a copy in storage nobody can rewrite. |
| **A09 Logging and alerting failures** | Structured logs with a request ID that the caller also receives. Sign-in, decisions, closed causes, playbook edits and exports write an audit event. Tokens and the CDN secret are removed from logs. | No alerts. Refused requests are in the log, not in the audit trail. |
| **A10 Mishandling of exceptional conditions** | One error handler. Unknown errors answer 500 with no detail, and the cause goes to the log. Writes are transactions, and retries carry an idempotency key. | |

## The public site

- Visitors see the same synthetic data, and what visitors decide, close or edit is removed every night.
- A note or a playbook edit by one visitor is hidden from the others, so the site cannot be used to publish text.
- Production does not issue cell tokens to visitors (`DEMO_INGEST` is off), so nobody can add records through the public URL.
- The live test writes to the real database, but a visitor chooses only which of seven checks runs: the server makes up the data, and its transaction always ends in a rollback.
- Rate limits are counted per function instance. The gateway limit is the only shared one, and a single visitor could use it up.

## Reporting a problem

Open a GitHub issue. There is no real data here, so nothing needs to stay private.
