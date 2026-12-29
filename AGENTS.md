# Working rules for this repository

These rules apply to every contributor, human or AI assistant.

## What this is

Weld Review is an independent project: a review queue that tells a quality engineer which automated welds to look at, why, and what could not be checked from the record. `docs/spec.md` is the source of truth for scope, definitions (D1-D12) and acceptance criteria (ACx.y). Read the parts that concern your work before writing code.

## Layout and ownership

| Path | Contents |
|---|---|
| `packages/contracts` | API contract: zod schemas and types shared by server and client. Frozen. |
| `packages/core` | Domain rules as pure functions. Signatures in `src/index.ts` are frozen. |
| `tools/synth` | Deterministic synthetic data generator. |
| `tools/sim` | Cell simulator: sends records to the running API and injects link faults. |
| `db` | SQL migrations, migration runner, seed, database tests, query measurements. |
| `apps/api` | REST API: Fastify, PostgreSQL, JWT. |
| `apps/web` | Dashboard: Vite, React, Redux Toolkit. |
| `infra` | AWS deployment: template, build and deploy scripts. |
| `docs` | Specification, decisions, security and performance notes. |

Inside `apps/web/src`: `ui/` and `styles/` hold the shared vocabulary, formatting, status badge and design tokens; `features/welcome/`, `features/overview/`, `features/review-queue/` and `features/weld-detail/` hold the views; everything else (app shell, routing, session, API layer, pages, mocks) belongs to the shell.

Frozen means: do not change it. If a frozen file is wrong or incomplete for your task, keep working around it and say exactly what is needed in your final report. Frozen files:

- `packages/contracts/src/index.ts`, `docs/spec.md`, `tsconfig.base.json`, every `package.json` dependency list
- exported names and types of `packages/core/src/index.ts`, `tools/synth/src/index.ts` and `db/seed.ts` (their owners fill in the bodies)
- `db/migrations/0001_init.sql`, `db/migrate.ts`
- `apps/web/src/features/*/contract.ts`, `apps/web/src/ui/**`, `apps/web/src/styles/tokens.css`, `apps/web/src/styles/base.css`, `apps/web/tests/setup.ts`

Stay inside the paths assigned to you. Several people work here at the same time, so a file outside your paths may change under you and your edit to it would collide with theirs. Code you depend on may still be a stub that throws `not implemented` while its owner works on it: build against its types, test your own part with fakes, and do not implement someone else's stub.

## Hard rules

- Do not run `git commit`, `git push`, `git stash`, `git checkout` or any command that rewrites the working tree. Leave changes uncommitted.
- Do not run `npm install`, `npm uninstall` or `npx` with a package that is not already installed. The dependencies are in place. If you need another one, report it.
- Do not stop, remove or recreate the Docker database container. It is shared. Use only the database names and the application login name assigned to you, and never touch `weld_dev`.
- Do not run a formatter or a lint fixer over files outside your paths. Checking is fine; rewriting other people's files while they edit them is not.
- A type or lint error in a file outside your paths is not yours to fix. Mention it in your report.
- Do not leave a server or watcher running when you finish. Use only the port assigned to you.
- No deployment, no cloud calls, no web requests. Publishing is up to the owner of the repository.
- Disk space is limited on this machine (check with `df`). Do not download browsers, images or datasets. Do not create a database larger than 500 MB. Check `df -h /System/Volumes/Data` before any bulk load and stop if less than 3 GB is free.
- All data is synthetic. A footer line on every page and the evidence package say so; the names of shops and procedures do not. No names, logos or products of welding equipment vendors in code, data or UI. The product never says a weld is good or bad (spec D11).
- No secrets in files. Development credentials live in `.env.example` and are marked as such.

## Code standards

- TypeScript strict. No `any`, no non-null assertions, no `@ts-ignore`. Validate anything that crosses a process boundary with the contract schemas.
- Write for the next reader. One statement per line, descriptive names, small functions. Comment the reason for a decision, not what the line does. Reference the spec ID where a rule comes from, for example `// D8: a run shorter than minExcursionMs is not an excursion`.
- Prettier formatting: 2 spaces, single quotes, no semicolons, 110 columns, trailing commas.
- Relative imports carry the file extension (`./contract.ts`, `./Chart.tsx`). Workspace packages are imported by name (`@weld/contracts`).
- Web styling: CSS Modules next to the component, values only from `apps/web/src/styles/tokens.css`. No UI library, no inline colour or pixel literals where a token exists. Domain words come from `apps/web/src/ui/vocabulary.ts`, statuses are shown with `StatusBadge`, numbers and times with `apps/web/src/ui/format.ts`.
- SQL is parameterised, always. Never build SQL by concatenating input.
- Installed versions are recent majors (TypeScript 6, Vite 8, Vitest 5, ESLint 10, zod 4, Fastify 5, msw 3, React Router 7). Their APIs may differ from what you remember. Read the package's own README or type definitions in `node_modules` before using an API you are not sure about.

## Tests

- Vitest. Test files live in `tests/` inside each workspace (`*.test.ts` or `*.test.tsx`). Browser tests use Playwright and live in `apps/web/tests/e2e/` (`*.spec.ts`).
- Every acceptance criterion you implement has at least one test whose name starts with its ID: `it('AC2.4 a gap long enough to hide an excursion is not verifiable', ...)`.
- Test the definition, not the implementation: build the input from the spec, state the expected result, then make it pass.
- Database tests run against the real PostgreSQL on `127.0.0.1:5433` (owner `weld_owner` / `dev_only_owner`), each suite in its own database that it creates and drops.

## Commands

```sh
npm run typecheck -w <workspace>   # tsc, no emit
npm test -w <workspace>            # vitest run
npm run db:migrate                 # applies migrations to DATABASE_URL from .env
```

## Final report

End with at most 20 lines: what you built (paths), how you verified it (commands and their actual results), any deviation from the spec or contract, and open problems. Say plainly what is not done or not tested.
