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

## The test suite (99 tests + 2 opt-in live tests)
| Layer | What is covered |
|---|---|
| Shared schemas (7) | Scorer definitions: defaults, invalid regex, unsafe file paths, unknown types |
| Scoring (≈40) | Every scorer type incl. symlink escape, command timeout and secret-free environment, judge request shape, prompt-injection guard, threshold, scorer errors recorded |
| Statistics (≈20) | Textbook Wilson values, exact permutation p-values, reproducible bootstrap, report verdicts and exclusions |
| Runner end-to-end (8) | Real NestJS app + SQLite, **fake Hermes**: success, tool calls, wrong answer, garbage output, provider error, crash, timeout, cancel, filtered environment, one key per profile, sequence scope, pre-flight, one run at a time, profile sweep, one-time package install, live event stream |
| Catalog (≈9) | Sync create/update/archive, invalid files, API validation; **every sample task fails when the agent does nothing and passes with its reference solution** |
| Frontend (7) | Formatting helpers; both charts' accessible descriptions and geometry |
| Scripts (5) | Setup check: `.env` parsing, Node version rule, port detection, blocking vs warning |
| Live, opt-in (2) | Real judge grades a right and a wrong answer; real Hermes runs two trials in parallel |

## Coverage (measured)
| Package | Statements | Branches | Functions | Lines | Enforced minimum |
|---|---|---|---|---|---|
| backend | 88.0% | 78.3% | 92.5% | 91.4% | 85 / 75 / 90 / 88 |
| shared | 97.6% | 100% | 83.3% | 100% | 95 / 95 / 80 / 95 |
| frontend | 7.8% | 9.4% | 3.9% | 8.4% | none |

The frontend number is honestly low: only the helpers and charts have tests, the pages have
none. Their behaviour is exercised manually and through the backend tests of every endpoint
they call. Listed as a known limit.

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

## Interview notes
- **Why a fake Hermes:** the hardest paths (crash, hang, garbage output, cancel) cannot be
  triggered reliably with a real model; the fake makes them deterministic, fast and free.
- **Why test the tasks themselves:** a wrong expected answer would silently punish correct
  agents in every experiment.
- **Why coverage floors, not targets:** they stop coverage from silently dropping without
  encouraging tests written only for the number.
