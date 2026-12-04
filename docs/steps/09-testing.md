# Step 9 — Testing and code quality

## Checks
| Command | What it checks |
|---|---|
| `npm run lint` | ESLint (TypeScript + Vue rules). Backend and shared also get **type-aware** rules: no unhandled promises, no misused promises, no awaiting non-promises |
| `npm run format:check` / `npm run format` | Prettier (single quotes, 120 columns, trailing commas) |
| `npm run typecheck` | TypeScript for all workspaces (`vue-tsc` for the frontend) |
| `npm test` | All tests (fast, offline, free) |
| `npm run coverage` | All tests with coverage reports (`apps/*/coverage`, `packages/shared/coverage`) and minimums |
| `RUN_LIVE_TESTS=1 …` | Opt-in tests against the real Hermes and the real judge API (cost a few cents) |

## The test suite (157 tests + 2 opt-in live tests)
| Layer | What is covered |
|---|---|
| Shared schemas (12) | Scorer definitions: defaults, invalid regex, unsafe file paths, unknown types; slugs; create-config and create-task bodies |
| Scoring (≈40) | Every scorer type incl. symlink escape, command timeout and secret-free environment, judge request shape, prompt-injection guard, threshold, scorer errors recorded |
| Statistics (≈20) | Textbook Wilson values, exact permutation p-values, reproducible bootstrap, report verdicts and exclusions |
| Runner end-to-end (9) | Real NestJS app + SQLite, **fake Hermes**: success, tool calls, wrong answer, garbage output, provider error, crash, timeout, cancel, filtered environment, one key per profile, sequence scope, pre-flight, one run at a time, profile sweep, one-time package install, live event stream, an agent reaching the task files (integrity check) |
| Runner units | Lanes, pool, event parsing, profile config, Hermes provider names (`openai` → `openai-api`, custom endpoint as a named provider), integrity check, cancel before start |
| Catalog (≈20) | Sync create/update/archive, invalid files, API validation; creating configs and tasks from the app (D58); **every sample task fails when the agent does nothing and passes with its reference solution** |
| Providers (≈8) | Model lists per provider, availability, keys never returned, judge refuses unavailable providers |
| Frontend (18) | Formatting helpers; both charts' accessible descriptions and geometry; the three forms (new configuration, new task, judge picker) rendered, filled in and submitted, checking the exact request body; the round trip from New experiment to New configuration and back |
| Scripts (6) | Setup check: `.env` parsing, Node version rule, port detection (including a loopback-only listener), blocking vs warning |
| Live, opt-in (2) | Real judge grades a right and a wrong answer; real Hermes runs two trials in parallel |

## Coverage (measured)
| Package | Statements | Branches | Functions | Lines | Enforced minimum |
|---|---|---|---|---|---|
| backend | 89.2% | 80.6% | 92.8% | 92.0% | 85 / 75 / 90 / 88 |
| shared | 100% | 100% | 100% | 100% | 95 / 95 / 80 / 95 |
| frontend | 37.8% | 40.2% | 27.9% | 40.1% | none |

The frontend number is still low: the forms, helpers and charts have tests; the experiment,
run and trial pages have none. Their behaviour is exercised manually and through the backend
tests of every endpoint they call. Listed as a known limit.

## Continuous integration
`.github/workflows/ci.yml` runs on every push to `main` and every pull request:
`npm ci` → lint → format check → type-check → tests with coverage → build. No secrets, no
paid API calls (live tests are opt-in and never run in CI).

## Problems found and fixed
- ESLint found two issues: an initial value that was never used (`run-scheduler.service.ts`),
  and a config file missing from a tsconfig. Both fixed.
- Prettier could not parse a TypeScript cast inside a Vue template expression (`RunPage.vue`);
  the cast moved into the script as a typed `counts` value — easier to read as well.
- Formatting was applied in its own commit (no logic changes) so the history stays readable.
  The catalog (tasks, fixtures, configs, experiments, skills), migrations and Markdown docs are
  excluded from formatting and kept exactly as written.

## Problems found by CI
- **Slow runners:** the runner end-to-end tests hit Vitest's 5-second default timeout on
  GitHub's machines. They now have a 60-second limit, and every test cancels its run in
  `afterEach`, so one slow test cannot leave a run going into the next.
- **A real bug, a cancel race:** a cancel that arrived while a trial's workspace was being
  prepared was lost, because the abort listener was added after the signal had already fired.
  The executor now checks `signal.aborted` before starting Hermes and again right after adding
  the listener. A unit test covers both moments.
- **Coverage floor (Step 10a):** new shared code (`slugify`, the create schemas) dropped the
  shared package below its floor before it reached CI; tests were added.

## Interview notes
- **Why a fake Hermes:** the hardest paths (crash, hang, garbage output, cancel) cannot be
  triggered reliably with a real model; the fake makes them deterministic, fast and free.
- **Why test the tasks themselves:** a wrong expected answer would silently punish correct
  agents in every experiment.
- **Why coverage floors, not targets:** they stop coverage from silently dropping without
  encouraging tests written only for the number.
