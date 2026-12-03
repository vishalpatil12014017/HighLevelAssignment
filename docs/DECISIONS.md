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
- **Why:** fastest feedback loop while building; no Docker dependency for the reviewer.
- **Trade-off:** the reviewer must install Node, Python and Hermes. A setup check script
  will verify prerequisites and print clear fixes.
- **Rejected:** Docker Compose (more reproducible, but heavier to build and debug).

## D3. Database: SQLite
- **Why:** zero setup, a single file, fits "runs locally with one command".
  Eval data volume is small (thousands of trials, not millions).
- **Trade-off:** single writer; fine for one local user, not for a shared team server.
  Prisma makes switching to PostgreSQL a config change.
- **Rejected:** PostgreSQL (needs a running server).

## D4. ORM: Prisma
- **Why:** typed client, readable schema file, built-in migrations and seeding.
- **Rejected:** TypeORM (more boilerplate, weaker type safety), Drizzle (fine, less common with NestJS).

## D5. Repo: npm workspaces monorepo
- **Why:** backend and frontend share TypeScript types from `packages/shared`,
  so the API contract can't silently drift. Plain npm, nothing extra to install.
- **Rejected:** pnpm (extra tool for the reviewer), two separate folders (no shared types).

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

## D9. Statistics: paired bootstrap CI + McNemar / sign test
- **Why:** agents are non-deterministic, so one run per task proves nothing. Both configs run
  the *same* tasks, so a paired analysis removes task-difficulty noise. The bootstrap CI shows
  the size of the difference; the paired test shows whether it could be chance.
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
- **Open:** a real sandbox (e.g. a container terminal backend) — decided in Step 4.

## D14. Cost is computed from token counts
- Hermes reports tokens but no price. The platform keeps a per-model price table and
  computes cost as uncached input + cache writes + cache reads + output, each at its rate.
- **Why:** `tokens.input` already includes cached tokens; pricing them all as plain input
  would overstate cost about 10× for cached prompts.

## Assumptions
- A1. The reviewer has an API key for at least one supported provider.
- A2. Runs happen on one machine; no multi-user auth is needed.
- A3. Hermes runs on macOS/Linux (Windows not tested).
- A4. Tested with Hermes Agent v0.23.6 (stable); newer versions may change CLI flags or event fields.
