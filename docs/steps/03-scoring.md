# Step 3 — Scorer engine

## What was built
- `packages/shared`: zod schemas + types for scorer definitions, Hermes events and score
  results, used by the backend now and the frontend later. Built to `dist/` on install.
- `apps/backend/src/scoring`: six scorer types, an LLM judge client for Anthropic and
  OpenAI-compatible APIs, and `ScoringService`, which runs a task's scorers and combines them.

## Scorer types
| Type | Passes when | Notes |
|---|---|---|
| `exact` | final answer equals `expected` | trimmed, case-insensitive by default |
| `regex` | final answer matches `pattern` | flags i/m/s/u only (g/y make matching stateful) |
| `tool_call` | `tool` called between `min` and `max` times | `max: 0` forbids a tool; `inputMatches` checks arguments |
| `file` | workspace file exists / `equals` / `matches` | path must stay inside the workspace; symlinks out are refused |
| `command` | shell command exits with `expectExitCode` | runs in the workspace, no secrets in env, timeout, output capped |
| `llm_judge` | judge score ≥ `passThreshold` | rubric-based; judge model fixed per experiment; `votes: 3 \| 5` takes the median of independent calls |

Every scorer returns **passed, a 0–1 value and a human-readable reason** — the reason is what
the run inspector shows to explain a pass or fail.

## Trial verdict
- **Pass** = every `required` scorer passed (a task must have at least one required scorer).
- **Score** = mean of all scorer values.
- A scorer that crashes (e.g. judge API down) is recorded as failed with
  `Scorer error: …` and `details.scorerError: true`; it never aborts the trial.

## The LLM judge
- Default `anthropic / claude-sonnet-5-5` (`JUDGE_PROVIDER`, `JUDGE_MODEL`), overridable per experiment.
- Called directly over HTTP; the reply is constrained to `{score, reason}` with
  **structured outputs** (`output_config.format` JSON schema), then validated with zod.
- Pass/fail is decided by the platform (`score ≥ passThreshold`), not by the judge.
- Agent output is wrapped in `<agent_answer>` tags, marked as data, and any section tags inside
  it are neutralized — a prompt-injection guard.
- Effort `medium`; refusal fallback enabled, and the model that actually graded is recorded
  (`details.servedBy`).
- `votes` (1, 3 or 5; default 1): that many judge calls run in parallel and the **median vote**
  is the score and the reason (`details.votes`, `details.spread`). Odd only, so the median is a
  real vote; if a vote fails and leaves an even count, the lower middle vote is used, and the
  reason says how many failed. A majority must succeed, otherwise the score is a scorer error
  (the trial is left out of the statistics) that still records what the votes that ran cost.
- **Cost:** every judge call that got an answer is charged, each at the model that served it,
  including an answer that was cut off, refused or unparseable (it was billed). A call that got
  no answer (timeout, network error, 429/5xx) has no usage and is not charged, so judge cost is a
  lower bound when calls fail.
- **Sampling:** OpenAI-compatible judges use temperature 0, or 1 when voting so the votes can
  differ. The direct Anthropic client never sends a temperature (the API rejects it). Through
  OpenRouter or a custom endpoint, an Anthropic model gets the OpenAI-compatible request, with
  its temperature; that route has not been checked live.
- **Limits:** all judge calls of the backend share `JUDGE_CONCURRENCY` slots (default 8), since
  votes multiply calls (trials in parallel × votes). Rate limits (429) and server errors (5xx)
  are retried up to `JUDGE_MAX_RETRIES` times (default 2) with exponential backoff and jitter,
  honouring `Retry-After` (at most 30 s per wait); the slot is freed while waiting.

## Problems hit and fixes
1. `zod` was not recorded as a dependency of `packages/shared` (already installed at the
   root) — fixed with `--save-prod`.
2. **The live judge test caught an API change** the mocked tests could not: Sonnet 5.5
   rejects forced `tool_choice` and non-default `temperature`. Switched to structured outputs,
   removed `temperature`, stripped schema bounds the API does not accept (zod re-checks them).

## Verification
Type-check clean · 37 backend + 7 shared tests pass · live judge test (2 real calls):
"Paris." → pass, "Lyon." → fail.
Run the live test yourself: `RUN_LIVE_TESTS=1 npx vitest run test/scoring/judge.live.spec.ts`
(in `apps/backend`; costs about $0.01).

## Interview notes
- **Why several scorer types:** deterministic checks are cheap and exact; the judge covers
  open-ended answers; tool-call checks measure *how* the agent worked, not just the answer.
- **Why reasons on every score:** "failed" is not actionable; "expected 391, got 392" is.
- **Why the judge doesn't decide pass/fail:** a fixed threshold is consistent across
  experiments; the judge only supplies a score and a reason.
- **Why a live test, opt-in:** mocks prove our code; only the real API proves the contract.
  It caught a breaking change. Opt-in keeps normal test runs free.
