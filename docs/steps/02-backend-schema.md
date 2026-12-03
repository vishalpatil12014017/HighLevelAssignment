# Step 2 — Backend skeleton and database schema

## What was built
- `apps/backend`: NestJS 12 app (ES modules) with
  - `ConfigModule` — reads `.env`, validates it with zod, stops at startup on bad values;
  - `PrismaModule` — one shared database client (Prisma 7 + SQLite driver adapter);
  - `GET /api/health` — returns 200 when the API and database respond, 503 otherwise.
- `prisma/schema.prisma` and the first migration (`prisma/migrations/…_init`).
  The database file is `.data/evals.db` (git-ignored).
- Tests with Vitest: config validation (unit) and the health endpoint (end-to-end,
  against a throwaway database).

## Layout
```
apps/backend/
  prisma/schema.prisma, prisma/migrations/   database schema + migrations
  prisma.config.ts                           Prisma CLI settings (schema, migrations, DB path)
  src/main.ts                                starts the app, /api prefix
  src/app.module.ts                          wires the modules together
  src/config/                                .env loading + validation
  src/prisma/                                database client as a NestJS service
  src/health/                                health endpoint
  src/generated/prisma/                      generated client (not committed)
  test/                                      Vitest tests
```

## How to run
```bash
npm install                                  # also generates the Prisma client
npm run db:migrate -w @evals/backend         # create / update .data/evals.db
npm run dev -w @evals/backend                # http://localhost:3000/api/health
npm test -w @evals/backend
```
npm 11 blocks dependency install scripts unless allowed; `allowScripts` in the root
`package.json` allows only the four this project needs.

## The schema
| Table | Purpose | Notable design |
|---|---|---|
| TaskSuite | Named group of tasks | Imported from YAML; `sourceHash` detects changes |
| Task | Prompt, workspace files, scorers | `scorers`/`fixtures` are JSON validated with zod; unique per suite |
| AgentConfig | Provider, model, toolsets, skills, memory | Imported from YAML |
| Experiment | Suite + configs (A, B, …) + trials per task | Judge model fixed per experiment |
| ExperimentConfig | Which configs an experiment compares | Labels A/B are unique per experiment |
| Run | One execution of an experiment | `snapshot` freezes tasks and configs as run |
| Trial | One task × config × repetition | Unique (run, task, config, repetition); tokens split into input/output/cache |
| TrialEvent | Every Hermes event, in order | Feeds the run inspector |
| Score | One scorer's verdict | `reason` explains pass/fail |

Rules that protect results:
- Tasks and configs are **archived, never deleted**; foreign keys use `Restrict`, so the
  database refuses to delete anything a trial still refers to.
- Each run stores a **snapshot**, so editing a task later cannot change old results.
- Statuses are plain strings checked in code, which keeps the schema portable.

## Problems hit and fixes
1. **Install order:** the backend's `postinstall` (`prisma generate`) ran before the Prisma
   CLI was installed. Fix: install with `--ignore-scripts`, then rebuild native modules and
   generate.
2. **npm 11 install-script approval:** approved `better-sqlite3`, `@prisma/engines`,
   `prisma`, `@swc/core`; denied `fsevents` (ships a prebuilt binary).
3. **Prisma's `latest` tag is an 8.0 release candidate:** pinned 7.10.1 exactly.
4. **Audit warning** in `effect` via the Prisma CLI — see D21.

## Verification
Type-check clean · 4/4 tests pass · build OK · `GET /api/health` → 200,
unknown route → 404.

## Interview notes
- **Why snapshot + archive:** an eval result is only evidence if you can still see exactly
  what was run. Old runs stay explainable after tasks or configs change.
- **Why fail fast on config:** a wrong port or DB path stops startup with a readable
  message instead of failing later in a confusing place.
- **Why the health check queries the DB:** "process is up" is not "service works".
- **Why ESM + Vitest:** NestJS 12 ships only as ES modules; Vitest runs them natively and
  will also test the Vue app.
