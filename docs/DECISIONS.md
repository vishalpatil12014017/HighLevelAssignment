# Decisions

Each entry records what we chose, why, and what we rejected.

## D1. Model provider: OpenRouter
- **Why:** one API key reaches many models, so comparing a cheap model with a strong one
  needs no extra accounts. Hermes supports it natively (`--provider openrouter`).
  Per-token billing makes cost reporting straightforward.
- **Rejected:** direct OpenAI/Anthropic (locks the comparison to one vendor);
  local Ollama (free, but weaker tool use would make results noisy).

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

## D7. Hermes integration: spawn the CLI per trial
- **Why:** tests the agent exactly as users run it. `--format stream-json` gives tool calls,
  tool results and token usage as structured events. A fresh `HERMES_HOME` per trial keeps
  config, skills and memory isolated, so trials cannot leak into each other.
- **Rejected:** Python bridge service around `AIAgent` (extra service; its constructor is not
  documented, so we'd depend on internals).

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

## Assumptions
- A1. The reviewer has an OpenRouter API key.
- A2. Runs happen on one machine; no multi-user auth is needed.
- A3. Hermes runs on macOS/Linux (Windows not tested).
