# Step 4 — Runner

## What was built
`apps/backend/src/runner/` runs an experiment's trials through Hermes and stores everything.

```
POST /api/experiments/:id/runs        start a run (202; poll the run for progress); optional body { maxCostUsd }
GET  /api/runs/:id                    status, counts per status, cost, trial summaries
POST /api/runs/:id/cancel             stop running trials, cancel queued ones
GET  /api/trials/:id                  one trial: events, scores, task and config (run inspector)
```

| Part | Job |
|---|---|
| `RunsService` | Freezes a snapshot of tasks and configs, runs pre-flight checks, creates one trial per repetition × task × config |
| `RunScheduler` | One run at a time; stops the gateway before and after; runs lanes in parallel; cancel; marks interrupted runs after a restart |
| `run-lanes.ts` | Decides what runs in parallel and what runs in order (profile scope) |
| `TrialRunner` | One trial end to end: run → store events → score → price → save; never throws |
| `TrialExecutor` | Writes the profile and workspace, starts `hermes chat`, streams its output, enforces the time limit |
| `HermesRootService` | The eval root: locked-down config, `warm` profile, provider packages, profile sweep |
| `HermesCli` | Every call to the `hermes` binary, always with a filtered environment |
| `pricing.ts` | Per-model prices; cost with cached tokens split out |

## How one trial runs
1. **Profile** `~/.agent-evals/hermes-root/profiles/t-<trialId>/`: `config.yaml` (provider, model, memory,
   time limit, login borrowing off), `.env` with only that provider's key, and the config's
   custom skills copied from `skills/`.
2. **Workspace** in the system temp folder (outside the repository), with the task's fixture files.
3. **Hermes** is started as
   `hermes chat --query-file <prompt> --provider <p> -m <model> [-t toolsets] [-s skills] --format stream-json --source tool`
   with only `PATH`, `HOME`, `LANG`, `USER`, `TMPDIR` and `HERMES_HOME` in its environment.
4. **Every output line** is stored as a `TrialEvent` as it arrives; unrecognised lines are kept as `unknown`.
5. **Time limit**: Hermes' own budget (`agent.run_budget_seconds`) plus a hard kill of the whole
   process group at timeout + 30 s.
6. **Scoring** (Step 3), **cost** (agent and judge separately), status, then the trial's files and
   profile are deleted (`KEEP_TRIAL_FILES=1` keeps them).

## Trial status
| Status | When |
|---|---|
| `passed` / `failed` | Hermes finished normally; the scorers decide |
| `error` | No result, or a non-zero exit code (crash, billing, provider error) — scorers still run |
| `timeout` | Killed at the time limit, or Hermes reports its budget was hit |
| `cancelled` | Never finished: the user cancelled the run, or it never started because the run stopped at its cost cap or failed (the trial's error says which) |

## Profile scope (per experiment)
- `trial` (default): a fresh profile per trial — full isolation.
- `sequence`: one profile per config × repetition; that lane's tasks run in suite order, so memory
  can carry over between tasks. Used for the memory on/off experiment, applied to both arms.

## Problems found and fixed
1. **Stale Prisma client after migration.** Prisma 7's `migrate dev` no longer regenerates the
   client; `prisma generate` (part of install and build) fixes it.
2. **Parallel trials raced to install a provider package** (first live run: one trial failed with
   "another Hermes process is installing dependencies"). Hermes installs the Anthropic SDK on first
   use. Fix: `hermes pm install --extra anthropic` once, before any trial; a marker file skips it
   on later runs of the same Hermes version.
3. **Empty profile folders reappeared** after deletion — the gateway recreates them. Fix: sweep
   `t-…`/`s-…` profiles after the gateway is stopped (and at run start).
4. **A run showed "completed" while a new run was still refused (409).** The final status was
   written before cleanup finished. Fix: clean up → free the run slot → write the final status.

## Verification
- 53 backend + 7 shared tests pass. The runner end-to-end tests use a **fake Hermes**
  (`test/runner/fake-hermes.mjs`) covering success, tool calls, wrong answers, non-JSON output,
  provider errors, crashes, timeouts, cancellation, environment isolation, sequence scope,
  pre-flight checks, one-run-at-a-time, profile sweeping and the one-time package install.
- Live test with the real Hermes (`RUN_LIVE_TESTS=1 npx vitest run test/runner/runner.live.spec.ts`
  in `apps/backend`): two parallel trials on `claude-haiku-5-5` both passed; no gateway left
  running; only `warm` left under `profiles/`. Observed cost: **≈ $0.0005 per trivial trial**
  (file tools only). The first run on a new machine also builds Hermes' runtime (~1.1 GB, a few minutes).

## Interview notes
- **Why a snapshot per run:** results stay explainable even after tasks or configs change.
- **Why filtered environment + one key per profile:** Hermes reads keys from its environment too;
  without filtering a trial could silently use another provider's key.
- **Why a fake Hermes:** the runner's hardest paths (crash, hang, cancel, garbage output) are
  impossible to trigger reliably with a real model — and the fake is free and fast.
- **Why the live test still matters:** it found the install race, which no fake could.
- **Known limit:** the agent's tools run with the user's permissions (no OS sandbox) — see D13 and LIMITS.md.
