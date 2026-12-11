# Agent Evals Platform — Project Plan

## 1. Goal

When we change an agent's model, add a skill, or turn on memory, we need to know — with
evidence — whether the agent got better, worse, or stayed the same.

This platform runs a fixed set of tasks against two or more agent configurations built on
[Hermes Agent](https://github.com/NousResearch/hermes-agent), scores every run, and reports
which configuration is better and how confident we can be in that result.

## 2. Requirements → how we meet them

| Requirement | How |
|---|---|
| Define tasks and how each is scored | Task suites stored in the DB, seeded from YAML files; each task has one or more scorers |
| Define agent configurations | AgentConfig = model + provider + skills + toolsets + memory on/off |
| Run tasks under each configuration | Runner spawns the Hermes CLI once per trial in an isolated home directory |
| Show which config is better + confidence | Pass rate, mean score, bootstrap 95% CI on the difference, paired significance test |
| Inspect an individual run | Run inspector: prompt, full event timeline (text, tool calls, tool results), scorer verdicts with reasons, tokens, cost, duration |
| NestJS + Vue 3 + TypeScript | npm workspaces monorepo |
| Runs locally with one command | `npm run dev` (dev servers) or `npm start` (built, one port) — see `docs/steps/08-one-command.md` |
| Sample task set | ~12 mixed tasks shipped in `tasks/` |
| Document assumptions | `docs/DECISIONS.md` + `docs/DESIGN.md` |

## 3. Tech stack

- **Backend:** NestJS 12 (TypeScript, ES modules), Prisma 7, SQLite
- **Validation:** zod (schemas shared with the frontend)
- **Tests:** Vitest
- **Frontend:** Vue 3 + TypeScript, Vite, Tailwind CSS v4, shadcn-vue, TanStack Query; live
  updates over server-sent events (details in `docs/steps/06-frontend.md`)
- **Agent:** Hermes Agent CLI (Python); models from any Hermes-supported provider (Anthropic, OpenRouter, OpenAI, …)
- **Shared:** `packages/shared` for TypeScript types used by both apps
- **Package manager:** npm workspaces

## 4. Architecture (basic)

```
Vue frontend  ──HTTP──▶  NestJS API  ──▶  SQLite (Prisma)
                              │
                              ▼
                        Run queue / Runner
                              │  spawn per trial
                              ▼
                hermes chat -q ... --format stream-json
                (one Hermes profile per trial + workspace outside the repo)
                              │  JSON events
                              ▼
                     Event store → Scorers → Stats
```

## 5. Repository layout (planned)

```
apps/
  backend/        NestJS API, runner, scorers, stats
  frontend/       Vue 3 app
packages/
  shared/         shared TypeScript types
tasks/            sample task suites (YAML) + fixtures
configs/          sample agent configurations (YAML)
skills/           custom skills used in the skill on/off experiment
docs/             plan, decisions, per-step notes, design, limits, costs, experiment
scripts/          setup check and helper scripts
```

## 6. Data model (first draft)

- **TaskSuite** — a named group of tasks
- **Task** — prompt, fixtures, timeout, list of scorers
- **AgentConfig** — model, provider, skills, toolsets, memory flag
- **Experiment** — suite + configs to compare + trials per task
- **Run** — one experiment execution
- **Trial** — one task × one config × one repetition (status, tokens, cost, duration)
- **TrialEvent** — ordered events from Hermes (text, tool_use, tool_result, result), plus its stderr lines
- **Score** — scorer type, pass/fail, score 0–1, reason

## 7. Scoring types

Six scorer types (details in `docs/steps/03-scoring.md`):

1. **`exact`** — final answer equals the expected text
2. **`regex`** — final answer matches a pattern
3. **`tool_call`** — required / forbidden tools, call counts, argument checks
4. **`file`** — a workspace file exists, equals or matches expected content
5. **`command`** — a check command in the trial workspace exits as expected (e.g. unit tests)
6. **`llm_judge`** — a judge model grades against a rubric (judge model fixed across configs)

## 8. Statistics

Details in `docs/steps/05-statistics.md`; endpoint `GET /api/runs/:id/report`.

- Each task runs N times per config (default N = 3, configurable)
- Per config: pass rate (Wilson 95% interval), mean score, cost, latency
- Comparison vs baseline: per-task pass-rate difference with a **paired bootstrap 95% CI** (resampling tasks)
- Significance: **paired sign-flip permutation test** on per-task differences
- Verdict shown as: *better / worse / no significant difference*, plus per-task breakdown and a
  note on the smallest difference the task set can detect

## 9. Build steps

Each step ends with a short doc in `docs/steps/` and a commit. Pushes happen at milestones.

| Step | Work | Doc |
|---|---|---|
| 0 | Repo setup: workspaces, `.gitignore`, docs skeleton | `steps/00-setup.md` |
| 1 | Hermes spike: install, verify one-shot CLI, stream-json, HERMES_HOME isolation, memory and skills control | `steps/01-hermes-spike.md` |
| 2 | Backend skeleton + Prisma schema | `steps/02-backend-schema.md` |
| 3 | Scorer engine (4 types) | `steps/03-scoring.md` |
| 4 | Runner: spawn, isolation, event capture, queue, timeouts, cost | `steps/04-runner.md` |
| 5 | Statistics module | `steps/05-statistics.md` |
| 6 | Frontend: tasks, configs, experiments, comparison, run inspector | `steps/06-frontend.md` |
| 7 | Sample task set + sample configs + custom skill | `steps/07-sample-tasks.md` |
| 8 | Single command `npm run dev` + setup check | `steps/08-one-command.md` |
| 9 | Tests: scorers, stats, event parsing | `steps/09-testing.md` |
| 10 | Real experiments: model A vs B, skill on/off, memory on/off | `EXPERIMENT.md` |
| 10a | Any model (OpenRouter, OpenAI, custom endpoint), judge picker, new configs and tasks from the UI | `steps/10a-models-and-authoring.md` |
| 11 | Final docs | `DESIGN.md`, `LIMITS.md`, `COSTS.md`, `README.md` |
| 12 | Demo video | — |

**Milestones (push points):** after step 1, step 5, step 7, step 9, step 11.

**Order change:** step 7 (catalog + sample tasks) was done before step 6 (frontend), so the
frontend is built on real APIs and data (D42).

## 10. Deliverables checklist

- [x] Source code in Git with README
- [x] Design document (`docs/DESIGN.md`)
- [x] Known limits (`docs/LIMITS.md`)
- [x] Approximate costs (`docs/COSTS.md`)
- [x] Real experiment results (`docs/EXPERIMENT.md`)
- [x] Video of the working system

## 11. Verified in step 1

See `docs/steps/01-hermes-spike.md`. Summary:
- One-shot runs emit JSONL events (text, tool_use, tool_result, result with tokens).
- Each trial runs in its own Hermes profile under a shared eval root (~7 MB, not 1.1 GB).
- Toolsets (`-t`), skills (`-s` + profile skills dir) and memory (config) are controllable per trial.
- The runner must manage the Hermes gateway process and compute cost from tokens.
- Sandboxing: decided in step 4 — mitigations instead of an OS sandbox (D13).

## 12. Runner (step 4)

See `docs/steps/04-runner.md`. API: start a run, get a run, cancel a run, get a trial.
Profile scope per experiment (`trial` | `sequence`), 3 trials in parallel, one run at a time.
