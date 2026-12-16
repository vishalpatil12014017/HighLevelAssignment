# Decisions

Each entry records what we chose, why, and what we rejected.

## D1. Model provider: any provider Hermes supports
- **What:** each agent configuration names its provider (e.g. `anthropic`, `openrouter`,
  `openai`, or a custom OpenAI-compatible URL) and model. API keys live in `.env`; the runner
  copies only the key that configuration's provider needs into the trial's isolated home.
- **Why:** teams hold keys for different vendors, and the provider is itself something worth
  comparing. Hermes already abstracts providers, so supporting all of them costs little.
  Giving each trial only the one key it needs limits exposure.
- **Current runs:** the spike and experiments use Anthropic (key available); OpenRouter was
  the first choice but the account had no credits (HTTP 402 during the spike).
- **Rejected:** a single fixed provider (vendor lock-in; can't compare across vendors).

## D2. One command: `npm run dev`
- **Why:** fastest feedback loop while building; no Docker dependency for anyone running it.
- **Trade-off:** whoever runs it must install Node, Python and Hermes. A setup check script
  will verify prerequisites and print clear fixes.
- **Rejected:** Docker Compose (more reproducible, but heavier to build and debug).

## D3. Database: SQLite
- **Why:** zero setup, a single file, fits "runs locally with one command".
  Eval data volume is small (thousands of trials, not millions).
- **Trade-off:** single writer; fine for one local user, not for a shared team server.
  Prisma makes switching to PostgreSQL a config change.
- **Rejected:** PostgreSQL (needs a running server).

## D4. ORM: Prisma 7 (SQLite via the better-sqlite3 driver adapter)
- **Why:** typed client, readable schema file, built-in migrations and seeding.
- Prisma 7 needs a driver adapter and `prisma.config.ts`; the generated client is
  regenerated on install and not committed.
- **Rejected:** TypeORM (more boilerplate, weaker type safety), Drizzle (fine, less common with NestJS).

## D5. Repo: npm workspaces monorepo
- **Why:** backend and frontend share TypeScript types from `packages/shared`,
  so the API contract can't silently drift. Plain npm, nothing extra to install.
- **Rejected:** pnpm (an extra tool to install), two separate folders (no shared types).

## D6. Frontend UI: Tailwind + shadcn-vue
- **Why:** clean modern look; components live in the repo so we can change them freely.
- **Rejected:** Naive UI / PrimeVue (heavier, harder to customise), plain Tailwind (slower to build).

## D7. Hermes integration: CLI per trial, one Hermes profile per trial
- **What:** each trial runs `hermes chat -q … --format stream-json` with
  `HERMES_HOME=<eval-root>/profiles/<trial-id>` and its own workspace as working directory.
- **Why:** tests the agent exactly as users run it; the JSONL events carry tool calls,
  results and tokens. Profiles share the eval root's runtime (~7 MB each instead of
  1.1 GB) while keeping config, key, skills, memory and sessions separate per trial.
  Verified in the Step 1 spike.
- **Rejected:** a Python bridge around `AIAgent` (undocumented constructor, extra service);
  a fresh `HERMES_HOME` per trial (1.1 GB each); one shared home (memory and sessions would
  leak between trials).

## D8. Scoring: four scorer types
- **Exact/regex:** cheap, deterministic — for tasks with one right answer.
- **LLM-as-judge:** for open-ended answers where exact match is too strict. The judge model
  is fixed across all configs so it doesn't bias the comparison.
- **Tool-call checks:** the question is often *how* the agent worked, not just the answer
  (e.g. "did it actually search, or guess?").
- **File/command checks:** the most objective signal for coding/file tasks — run the tests.
- A task can combine scorers; pass = all required scorers pass.

## D9. Statistics: paired bootstrap CI + paired permutation test (revised in Step 5)
- **Why:** agents are non-deterministic, so one run per task proves nothing. Both configs run
  the *same* tasks, so a paired analysis removes task-difficulty noise. The bootstrap CI shows
  the size of the difference; the paired test shows whether it could be chance.
- **Unit:** the task (repetitions averaged per task), paired by task between configs.
- **Test:** sign-flip permutation test on per-task differences — exact for up to 16 tasks.
  It replaced the planned McNemar / sign test: McNemar needs one yes/no per pair, which does not
  fit 3 repetitions per task, and a sign test ignores effect sizes.
- **Verdict:** from the 95% CI (entirely above 0 = better, below 0 = worse, otherwise no
  significant difference). Fixed seed, so reports are reproducible.
- **Rejected:** plain pass rates (no measure of confidence).

## D10. Experiments: three comparisons
- Model A vs model B, skill on vs off, memory on vs off — one for each kind of change named
  in the problem statement.
- **Trade-off:** three times the run cost; kept small via a ~12-task suite and N = 3.

## D11. Sample task set: ~12 mixed tasks
- Reasoning, file manipulation, small coding with tests, tool use — every scorer type is
  exercised, cost stays low.

## D12. The runner owns the Hermes gateway lifecycle
- `hermes chat` goes through one background gateway per eval root. The runner starts it
  before an experiment and stops it (`hermes gateway stop`) when the experiment ends.
- **Why:** a gateway started before new profiles existed refused them until restarted, and
  an idle gateway otherwise lingers about 10 minutes after the last trial. Stopping it
  explicitly makes each experiment start and end in a known state.

## D13. Trial workspaces live outside the repository
- Each trial's working directory is created under the system temp folder, not in the repo.
- **Why:** the agent's file and terminal tools run with the user's permissions. In the spike
  the agent searched the repository it happened to sit in. Keeping workspaces elsewhere
  (and giving each trial only its own key) limits what it can reach.
- **Decided in Step 4:** no OS sandbox for now. Mitigations: workspace outside the repo, filtered
  environment, one API key per trial. A container sandbox (e.g. a Docker terminal backend) is
  future work, listed in LIMITS.md.

## D14. Cost is computed from token counts
- Hermes reports tokens but no price. The platform keeps a per-model price table and
  computes cost as uncached input + cache writes + cache reads + output, each at its rate.
- **Why:** `tokens.input` already includes cached tokens; pricing them all as plain input
  would overstate cost about 10× for cached prompts.
- Stored per trial as a floating-point USD estimate — an estimate, not billing.

## D15. NestJS 12 (ES modules) + Vitest
- **Why:** NestJS 12 ships only as ES modules; Jest's ES-module support is still
  experimental. Vitest runs ES modules natively and is also the Vue test runner, so the
  repo has one test tool. `unplugin-swc` keeps the decorator metadata NestJS needs.
- **Rejected:** Jest in ESM mode (experimental flags), NestJS 11 + Jest (older major).

## D16. YAML files are the source of truth for tasks and configs
- `tasks/` and `configs/` YAML files are imported into SQLite; `sourceHash` detects changes.
- **Why:** reviewable in pull requests, versioned with the code, reproducible.
  The database copy is what runs, trials and the UI refer to.
- **Rejected:** editing only in the UI (nothing in git), both ways (more work for now).
- **Later (D58):** the web app can now add configs and tasks, but it does so by writing YAML
  files, so the files stay the source of truth.

## D17. Runs keep a snapshot; tasks and configs are archived, not deleted
- **Why:** results must stay explainable after definitions change. `Restrict` foreign keys
  make the database itself refuse to delete anything a trial refers to.

## D18. Version pins
- Prisma **7.10.1 exactly**: npm's `latest` tag points at an 8.0 release candidate.
- TypeScript **~6.0**: the NestJS toolchain is built on 6.0; 7.0 is too new for it.
- Node **^22.18 or ≥24.11**: required by Prisma 7.

## D19. Install-script allow-list
- npm 11 blocks dependency install scripts by default. Allowed only: `better-sqlite3`
  (native SQLite driver), `@prisma/engines`, `prisma`, `@swc/core`. Denied: `fsevents`.
- **Why:** install scripts run arbitrary code at install time; allowing only what is needed
  limits supply-chain risk.

## D20. zod for all validation
- Environment, YAML files and API input are validated with zod; types come from the same
  schemas. Shared schemas will live in `packages/shared` so the frontend uses them too.
- **Rejected:** class-validator (backend-only, separate types for the frontend).

## D21. Known audit finding: `effect` ReDoS via the Prisma CLI (accepted)
- `npm audit` reports a high-severity ReDoS in `effect` ≤3.22.0, pulled in only by the
  Prisma CLI (`prisma` → `@prisma/config`) to read our own `prisma.config.ts`.
- **Accepted because:** it is a development tool, it only parses a trusted file from this
  repo, and it is not part of the running application (`@prisma/client` is not affected).
  npm's suggested fix downgrades Prisma to 6.12, which is worse.
- **Follow-up:** recheck when Prisma releases an update; listed in LIMITS.md.

## D22. Trial verdict: all required scorers must pass
- Pass = every required scorer passed; score = mean of all scorer values (0–1).
- **Why:** simple to explain and audit; optional scorers add signal without failing a trial.
- **Rejected:** weighted thresholds (harder to explain, weights are arbitrary).

## D23. LLM judge design
- Default `claude-sonnet-5-5`: stronger than the agent models compared, and a different model
  from Haiku to reduce self-preference bias. Overridable per experiment.
- Direct HTTP (fetch) to the Anthropic Messages API, plus an OpenAI-compatible client for
  other providers. Reply constrained by structured outputs and validated with zod.
- Platform decides pass/fail from the score; agent output is treated as data (injection guard).
- Effort `medium`. Refusal fallback enabled; the grading model is recorded per score.
- **Not fully deterministic:** current models reject `temperature`, so repeated grading of the
  same answer can vary slightly. Listed in LIMITS.md.

## D24. Command scorers run isolated
- In the trial workspace, with a minimal environment (no API keys), a timeout that kills the
  whole process group, and output capped at 4 KB. Commands come only from task YAML in the repo.
- **Why:** check commands run code the agent may have written.

## D25. `packages/shared` is compiled
- Built to `dist/` on `npm install` (postinstall); the root build builds it first.
  Backend tests map it to source for speed.
- **Why:** the built backend runs plain JavaScript; importing raw TypeScript from a package
  would need extra runtime tooling.

## D26. Scorer failures are recorded, not thrown
- A crashing scorer becomes a failed score with `details.scorerError: true`.
- **Why:** one broken scorer must not lose the whole trial; statistics (Step 5) can separate
  scorer errors from agent failures.

## D27. Live API tests are opt-in
- Tests that call real APIs run only with `RUN_LIVE_TESTS=1`. **Why:** normal test runs stay
  free and offline; live tests verify the real API contract when needed.

## D28. A separate eval root for Hermes
- `~/.agent-evals/hermes-root` (outside the repository, D55) holds Hermes' runtime and one
  profile per trial; `~/.hermes` is untouched.
  Its config is locked down (no login borrowing, telemetry off, no update checks); a permanent
  `warm` profile keeps the gateway in multi-profile mode.
- Provider packages (e.g. the Anthropic SDK) are installed once before any trial.
- **Why:** reproducible runs, no interference with the user's own Hermes, no install races.

## D29. One run at a time; trials in parallel inside a run
- `RUNNER_CONCURRENCY` (default 3) trials run in parallel; a second run is refused (409).
- Trials are interleaved by repetition, task and config, so a cancelled run still compares fairly.
- **Why:** all trials share one Hermes gateway that the runner starts and stops (D12).

## D30. Profile scope is chosen per experiment
- `trial` (default) = fresh profile per trial; `sequence` = one profile per config × repetition,
  tasks in suite order, so memory carries over between tasks.
- **Why:** with fresh profiles memory can only help inside one task, so a memory experiment would
  show nothing. Both arms of an experiment use the same scope, so memory is the only difference.

## D31. How Hermes is started
- `--query-file` for the prompt (no shell interpretation), a filtered environment, its own process
  group (a timeout or cancel kills everything it started), and the provider key only in the
  profile's `.env`.
- **Why:** Hermes reads API keys from its environment too; without filtering, a trial could use a
  key it was not given.

## D32. Trial statuses
- `passed`/`failed` from the scorers; `error` for a crash or non-zero exit; `timeout`; `cancelled`.
  Scorers still run on `error` trials so the inspector shows what did work.
- **Why:** "the agent got it wrong" and "the run broke" are different findings and must not be mixed.

## D33. Trial files are deleted after scoring
- Workspace and profile are removed; events and scores stay in the database.
  `KEEP_TRIAL_FILES=1` keeps them for debugging.
- **Why:** a profile is ~7 MB; a 72-trial run would leave ~500 MB behind.

## D34. A fake Hermes for tests, the real one opt-in
- `test/runner/fake-hermes.mjs` prints scripted events; the real Hermes runs only with
  `RUN_LIVE_TESTS=1`.
- **Why:** crash, hang and garbage-output paths cannot be triggered reliably with a real model;
  the fake makes them fast, free and deterministic.

## D35. Interrupted runs are marked on restart
- On startup, runs left `queued`/`running` become `failed` ("interrupted"); their running trials
  become `error`, queued ones `cancelled`.
- **Why:** nothing should show as running forever after a crash or restart.

## D36. Which trials count in a comparison
- Error and timeout = failure of that config. Excluded: cancelled, unfinished, and trials where
  a scorer itself broke (shown as a separate count).
- **Why:** a config that crashes is worse for users; a broken judge says nothing about the agent.

## D37. Reports state their own power
- Each comparison includes the smallest difference the task set would likely detect, and warns
  when there are too few tasks to ever reach significance.
- **Why:** "no significant difference" is easily misread as "the same"; the power note prevents that.

## D38. Catalog layout and sync rules
- One folder per suite and per task (task.yaml + fixtures/), one file per config and experiment;
  slugs come from file and folder names. Sync matches by slug, updates on content-hash change,
  archives what was removed, and reports invalid files without blocking the rest.
- **Why:** easy to review and diff; a typo in one file does not take the platform down.

## D39. Three purpose-built suites
- `core` for the model comparison, `house-style` for the skill comparison, `memory-chain` (run with
  sequence scope) for the memory comparison. Each experiment changes exactly one setting.
- **Why:** an experiment can only show an effect if its tasks give the feature a chance to matter.

## D40. The tasks themselves are tested
- Every sample task must fail when the agent does nothing and pass with a reference solution.
  Coding-task scorers write their own copy of the tests, so agents cannot pass by editing tests.
- **Why:** a wrong expected answer or a trivially passing task corrupts every result built on it.

## D41. Experiments from YAML and from the app
- The three shipped experiments are YAML files (reproducible); new ones can be created through
  the API/UI. App-made experiments have no slug and are never archived by a sync.
- **Why:** the sample experiments are versioned with the code, while users can still explore.

## D42. Step order: 7 before 6
- The catalog and experiments API were built before the frontend.
- **Why:** the frontend needs real endpoints and data; building it first would have meant mocks.

## D43. Live updates: server-sent events as a change signal
- `GET /api/runs/:id/stream` pushes small notices; the UI refetches over REST.
- **Why:** real-time feel without a second data path; a missed event cannot leave the UI wrong.
- **Rejected:** polling (the user preferred push), WebSockets (two-way channel not needed).

## D44. TanStack Query for data fetching
- Caching, loading/error states and targeted refetching after SSE notices or user actions.
- **Rejected:** hand-written fetch composables (re-implementing the same behaviour).

## D45. shadcn-vue components via its CLI, pinned
- `shadcn-vue@2.9.0 add …` copied the components into `src/components/ui` (owned code).
  They use shadcn's `cn` package, reka-ui and `@lucide/vue`.
- **Why:** consistent, accessible components without a runtime UI library.

## D46. Hand-made SVG charts with a validated palette
- Two small chart components; colors from a palette checked by script for colorblind safety
  in light and dark mode; values labelled directly; icon + word for every status.
- **Rejected:** a chart library (large dependency for two simple visuals).

## D47. One port setting for backend and frontend proxy
- `PORT` (default 3000) is read by the backend and by the Vite proxy, from the environment or `.env`.
- **Why:** a port clash on one machine must be fixable in one place.

## D48. `npm run dev` and `npm start` are small Node scripts
- `scripts/dev.mjs` and `scripts/start.mjs` run the setup check, migrations and the servers,
  label the output, and stop only the processes they started.
- **Rejected:** `concurrently` (extra dependency, no startup ordering), Docker (D2).

## D49. The setup check blocks only on what would crash
- Blocks: Node version, dependencies, busy ports. Warns: no `.env`, no API key, no Hermes.
- **Why:** anyone can browse the UI and past results even before Hermes or a key is set up.

## D50. Production-style start serves the UI from the backend
- With `SERVE_UI=1` (set by `npm start`) NestJS serves the built Vue app with an SPA fallback.
- **Why:** one process, one port, no dev server — simplest to run and closest to a deployment.

## D51. ESLint + Prettier, with type-aware rules for the backend
- ESLint 10 flat config (typescript-eslint, eslint-plugin-vue, eslint-config-prettier);
  `no-floating-promises` and related rules on backend and shared code. Prettier for formatting.
- Excluded from formatting: the evaluation catalog, fixtures, migrations and Markdown docs.
- **Why:** unhandled promises are the most likely real bug in a process-orchestrating backend;
  the catalog must stay byte-for-byte as authored because it is the agents' input.

## D52. Coverage floors instead of targets
- Backend and shared fail below a floor set just under the measured numbers; frontend is
  reported only (pages have no tests yet — a known limit).
- **Why:** prevents silent regressions without rewarding tests written for the number.

## D53. CI on GitHub Actions without secrets
- Lint, format check, type-check, tests with coverage, build on every push and pull request.
- **Why:** visitors see the state of the code at a glance; live API tests stay opt-in, so CI
  needs no keys and costs nothing.

## D54. Integrity check: trials that reach the evaluation's own files are invalid
- After each trial, every tool call and tool result is scanned for paths into the repository,
  the catalog or the Hermes root (other than the trial's own profile). A hit marks the trial
  **invalid**: it is shown with the reason and excluded from the statistics.
- **Why:** in Step 10 an agent with terminal access read a task YAML that holds the expected
  answers, and another read a skill loaded by a parallel trial. Counting those trials would
  report contaminated results as real.
- **Limit:** this detects access through tool calls; only an OS-level sandbox per trial would
  prevent it. Listed in the known limits.

## D55. The Hermes eval root lives outside the repository
- Default `~/.agent-evals/hermes-root` (`HERMES_ROOT` to change it).
- **Why:** an agent can see its own `HERMES_HOME`; with the root inside the repository, walking
  up from it led straight to the task files (Step 10 finding).

## D56. A verdict needs both the confidence interval and the test
- "Better" or "worse" only if the 95% bootstrap CI of the pass-rate difference excludes 0
  **and** the paired permutation test gives p < 0.05. The report says when fewer than 6 tasks
  differ, because the exact test cannot reach p < 0.05 then.
- **Why:** with few tasks the bootstrap CI is too narrow; in Step 10 a 6-task run had a CI
  that excluded 0 while p = 0.125. Requiring both avoids overclaiming.

## D57. The judge can get trusted reference files
- An LLM-judge scorer may list `referenceFiles` from the task's fixtures. They are sent in a
  `<reference>` section the judge is told to trust; they come from the task definition, never
  from the agent's workspace.
- **Why:** in Step 10 the judge marked true details of an article as "invented" because it
  never saw the article.

## D58. The web app adds configs and tasks by writing YAML
- `POST /api/configs` writes `configs/<slug>.yaml`; `POST /api/tasks` writes
  `tasks/<suite>/<task>/task.yaml` and `fixtures/`, and appends the task to `suite.yaml`
  (comments kept, using the YAML document API) or creates a new suite. Then the catalog is
  synced. The slug comes from the name.
- Requests are validated by the same schemas as hand-written files; an existing name is a 409.
  Writes are serialized, and if the sync rejects the new files they are removed again.
- Tasks can be added to any suite, including the samples. Earlier runs are not affected
  (they keep a snapshot, D17); new runs include the new task.
- **Why:** one source of truth. What is created in the browser can be reviewed, edited and
  committed like any other file.
- **Rejected:** a database-only copy (sync would archive it), and a YAML editor in the browser
  (more error-prone than a form for most users).

## D59. Any model from four providers, offered only when usable
- Providers: Anthropic, OpenRouter (one key, hundreds of models), OpenAI, and a **custom**
  OpenAI-compatible endpoint (`CUSTOM_BASE_URL`, optional `CUSTOM_API_KEY`) for Ollama, vLLM,
  LM Studio, Groq and similar. A provider is available when its key is set (the custom one:
  when its address is set). The UI offers only available providers; the run pre-flight and
  the judge check the same rule.
- Hermes names differ from ours: direct OpenAI is `openai-api` in Hermes. The custom endpoint is
  written into each trial profile's `config.yaml` as a named Hermes provider with `base_url` and
  `key_env`, so the key stays in the profile's `.env` and never appears on a command line.
- **Why:** the platform compares configurations; that should not be limited to one vendor.
- **Verified live:** OpenRouter (a free model) and the custom endpoint (pointed at Anthropic's
  OpenAI-compatible API) each passed a file-writing task through Hermes. Direct OpenAI is
  covered by tests only (no key available).

## D60. Model lists come from the providers, with free text as a fallback
- `GET /api/providers/:name/models` asks the provider's own `/models` API (10 s timeout,
  cached 5 minutes). The UI suggests those IDs but accepts any ID, and says when the list
  could not be loaded (some OpenAI-compatible servers have no list).
- For agent models, the picker hides models the provider says cannot call tools (OpenRouter
  publishes this; 57 of 436 models at the time of writing) and warns if one is typed in anyway.
  Hermes does everything through tools, so such a model would fail every file or command task.
  The judge picker shows every model, because the judge does not use tools.
- **Why:** model names change often; a hard-coded list would always be out of date.

## D61. The judge can be chosen per experiment
- The New experiment form starts with the default judge from `.env` (`JUDGE_PROVIDER`,
  `JUDGE_MODEL`) and lets the user pick any available provider and model. Only a changed judge
  is stored; otherwise the experiment follows the default.

## D62. The server listens on loopback by default
- `HOST=127.0.0.1` unless set otherwise; the Vite dev proxy targets 127.0.0.1.
- **Why:** tasks created in the browser can include command scorers, which run shell commands
  on this machine. With no login (A2), only the local user should be able to reach the app.

## D63. Model prices are frozen into each run
- When a run starts, each config's price (and the judge's) is looked up and stored in the run's
  snapshot. Claude models use the built-in table (`pricing.ts`); OpenRouter models use the
  prices OpenRouter publishes in its model list (USD per token, converted to per 1M tokens).
  A missing cache price falls back to the input price, which can only overstate a cost.
- Trials and judge calls are charged at the frozen price. If a server-side fallback graded with
  another model, that model's price is used.
- Models with no known price (direct OpenAI, custom endpoints, the few OpenRouter models without
  a price) run normally; their trials show no cost, and the report counts them as unpriced.
- **Why:** a run's cost must not change when a provider changes its prices later, and the cost
  shown must come from a published price, not a guess.
- **Approximate:** the token counts come from Hermes, so the cost is an estimate of what the
  provider bills. For Claude Haiku the OpenRouter price matches Anthropic's own list price.

## D64. One graded suite: 5 task types at 3 difficulty tiers (15 tasks)
- `tasks/graded/` has 15 tasks: maths, coding, files and data, writing and multi-step agent
  work, each at three tiers: 1 easy, 2 medium, 3 hard. Time limits grow with the tier (3, 5 and
  10 minutes).
- **Maths and coding come from public benchmarks**, MATH and APPS (both MIT): MATH Level 1, 3
  and 5, and APPS introductory, interview and competition, for easy, medium and hard.
  `scripts/import-benchmarks.mjs` picks them with a seeded shuffle (seed 42) from pinned dataset
  versions, so they can be regenerated exactly; nothing is hand-picked. Each records its source,
  and the MIT notice is in `tasks/BENCHMARKS.md`.
- **Five tasks are copies of core tasks** (total from a CSV, writing a file, fixing a bug, the
  short explanation and the one-sentence summary). The CSV total now ends with an `ANSWER:`
  line, so the data task is checked by its result.
- **Writing is the one LLM-judged type**, because only a model can grade explanations, summaries
  and reports: easy is a short explanation, medium a faithful summary of a given article, hard
  an incident report for managers built from a noisy server log (with a red herring). The
  medium and hard tasks give the judge the source text (D57). Every other task is checked by a
  fixed rule. An opt-in live test checks that the real judge passes each reference answer and
  fails a wrong incident report.
- **The other tasks were written for this suite**, because no lightweight public benchmark
  covers those types with difficulty levels. Their tiers follow explicit rules: one step and one
  file for easy; messy input, several rules or a failing test for medium; several files with
  exceptions, a detailed specification or a feature across a small project for hard.
- **Why:** the first sample tasks were too easy to separate models (every model scored 80-100%),
  and one mixed suite shows *where* models differ, by type and by tier, in one run. 15 tasks
  keeps a run affordable (2 models x 3 repetitions = 90 trials).
- **Tried and dropped:** a 25-task version with five levels (and 20/15 subsets of it); one
  suite of 15 was preferred, keeping the easiest, middle and hardest level of each type. A
  "following instructions" type was replaced by writing, so the suite uses every kind of
  scorer, including the LLM judge.
- **Rejected:** GAIA (gated; its answers must not be published, and this repository is public),
  Terminal-Bench (every task needs Docker), HumanEval/MBPP (too easy, no levels).
- **Known bias:** public benchmarks may be in the models' training data, which can inflate
  scores; this matters less when comparing two models on the same tasks. Our own tiers are
  judgements until checked against real pass rates.

## D65. Scoring benchmark tasks
- **MATH:** only problems with a numeric final answer (integer, decimal or fraction) and no
  diagram are eligible, so they can be checked exactly; this leans the sample away from geometry
  and symbolic answers. The agent may show its work and ends with an `ANSWER:` line; the regex
  accepts equivalent forms (`3/4`, `\frac{3}{4}`, `0.75`), bold, `$...$` and a final period, and
  rejects near misses (`123` or `-12` for 12). Only the last `ANSWER:` line counts.
- **APPS:** standard-input problems only. The hidden tests (up to 15) travel inside the command
  scorer, base64-encoded, under 128 KB (Linux's limit for one argument), and are compared token
  by token, as APPS does. A problem is used only if at least two of the dataset's own reference
  solutions pass all of its selected tests, which screens out problems with several valid
  outputs. Validation runs those solutions locally (and in CI) with `python3`.
- **Why:** after Step 10, format must not decide a capability comparison: both scorers check the
  result, not the wording.

## D66. Difficulty is a label on the task, reported descriptively
- Tasks have an optional `difficulty` label and `source`. In the graded suite every task uses
  the suite's tiers (1 easy, 2 medium, 3 hard); benchmark tasks also keep their original level
  as a tag (for example "MATH Level 3", "APPS interview").
- The report adds pass rates per difficulty label, in suite order. No per-level p-values or
  verdicts: five tasks per tier are too few for a test of their own; the verdict stays on the
  whole suite.

## D67. The app's own API counts as the evaluation's files
- The integrity check (D54) also flags tool calls that address this app on the same machine
  (`localhost`, `127.0.0.1`, `[::1]` or `0.0.0.0` on the API port or the dev server's port):
  the API serves the task definitions, including expected answers and hidden tests.
- Long commands are cut to 200 characters in score reasons; the command's own output is kept.

## D68. A suite can reuse another suite's tasks
- `suite.yaml` may say `from: <suite>`: its task folders are then read from that suite's folder,
  so a smaller suite can list a subset of a bigger one without copying files, and the two can
  never drift apart. The web app refuses to add a task to such a suite and says where to add it.
  (Built for the 25/20/15 versions of the graded suite; kept as a catalog feature.)

## D69. Every task shows how it is judged
- The catalog and the run report show, in front of each task, the kinds of its required
  scorers: exact match, regex, file check, tests, tool use or LLM judge (highlighted, because a
  model grades it). The report's per-task rows carry these kinds (`judgedBy`).
- **Why:** whether a task is graded by a fixed rule or by another model changes how much to
  trust a difference on it, so a reader should see it without opening the task.

## D70. AI task drafts fill the form; they are never saved directly
- `POST /api/tasks/draft` turns a plain-language description into a suggested task (prompt,
  scorers with a judge rubric, up to 5 small starting files) with a model picked per draft,
  defaulting to `JUDGE_PROVIDER` / `JUDGE_MODEL`. The response only fills the New task form;
  saving is the normal `POST /api/tasks`, with the same validation as hand-written YAML.
- The model's reply is checked by the task rules; when it fails, the problems are sent back once
  for a repair, and anything still wrong is shown in the form instead of failing the request.
- The description is passed as data inside `<request>` tags, and the system prompt tells the
  model not to follow instructions in it.
- **Why:** a wrong expected answer silently fails correct agents (see step 07), so a human must
  read every draft. Filling the form keeps one path into the catalog.
- **Rejected:** saving drafts directly (no review); running the drafted task to check it
  (costs a full trial, and a passing reference run would not prove the scorers are right).

## D71. AI-drafted commands must be read before saving
- When a draft contains `command` scorers, the form lists the commands in a warning, and
  **Create task** stays disabled until "I have read these commands" is ticked. This holds in
  JSON mode too.
- **Why:** command scorers run on this machine with the user's permissions every time the task is
  scored (D62); a model, or text pasted into the description, could suggest a harmful one.
- **Rejected:** forbidding drafted commands (coding tasks then cannot be checked by tests).

## D72. One model client for grades and drafts; draft format described, not enforced
- The judge clients gained a generic `completeJson` call; `grade` is built on it, with the same
  requests as before. Drafts reuse the same provider clients and keys.
- The judge's small grade schema stays enforced with Anthropic structured outputs. The draft
  schema is described in the system prompt instead: the live API rejected it as "Schema is too
  complex" (many optional scorer fields). Replies are validated either way, and a reply wrapped
  in a code fence or a sentence is still read. The judge benefits too: an OpenAI-compatible judge
  that fences its grade is now read instead of failing, and a cut-off judge reply is reported as
  cut off. Requests and error messages are otherwise unchanged.
- OpenAI-compatible providers get no output-token limit for drafts: limits differ per model, and a
  value above a model's limit is an error.

## D73. JSON mode on the New task page
- A **Form / JSON** switch shows the whole `POST /api/tasks` body as editable JSON. Leaving JSON
  mode, or saving from it, checks it with the shared `CreateTaskSchema`; invalid JSON stays in
  JSON mode with the problems listed. Scorer fields the form does not show (`trim`,
  `inputMatches`, a file check's second condition) and the task's `source` and slugs are kept
  through the round trip.
- **Why:** pasting a task (from another suite, a colleague or a model) is quicker than retyping
  it, and the JSON is exactly what the API takes, so it also documents the API.

## D74. Editing tasks writes their YAML files back
- **Edit** on a task opens the New task form in edit mode, filled from
  `GET /api/suites/:suite/tasks/:task`, which reads `task.yaml` and `fixtures/` from disk, not
  from the database. `PUT` to the same address replaces them, then the catalog is synced; if the
  sync rejects the files or fails, they are put back as they were.
- `GET` returns a `version` (a hash of `task.yaml` and every fixture). `PUT` must send it back; a
  task changed since then, in an editor or another tab, is refused with 409 instead of being
  overwritten.
- Only the top-level keys of `task.yaml` whose value changed are rewritten, so comments on the
  others stay. Fixtures are written and removed one by one: other entries in `fixtures/` (such
  as `.DS_Store`) are left alone, and a path that goes through a symbolic link is refused.
- The suite and the task's folder name cannot change while editing (they identify the task in
  earlier runs and in `suite.yaml`). A suite with `from:` edits the borrowed task in its own
  folder, so the change applies to every suite that lists it.
- Fixture paths are now checked more strictly when creating and editing: unique ignoring case,
  no empty or `.` parts, and no file that is also a folder of another. JSON requests may be up to
  64 MB, since a save sends all of a task's fixtures (up to 50 × 1 MB).
- **Why:** fixing a wrong expected answer or a rubric should not mean editing YAML by hand or
  recreating the task. Writing the files keeps them the source of truth (D16, D58), and earlier
  runs keep their snapshot (D17), so their results do not change.
- **Rejected:** editing the database copy (the next sync would undo it); a free YAML editor in
  the browser (same reason as in D58); renaming or moving tasks (the slug links runs, suites and
  experiment history).

## Assumptions
- A1. The user has an API key for at least one supported provider, or a local
  OpenAI-compatible server.
- A2. Runs happen on one machine; no multi-user auth is needed.
- A3. Hermes runs on macOS/Linux (Windows not tested).
- A4. Tested with Hermes Agent v0.23.6 (stable); newer versions may change CLI flags or event fields.
