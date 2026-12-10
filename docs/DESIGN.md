# Design

The platform answers one question: when an agent's configuration changes (its model, skills,
memory or tools), did it get better, worse, or stay the same, and how sure can we be? It rests
on three ideas:

1. **A trial is one task, run once, under one configuration, in isolation.** Its own Hermes
   profile, its own workspace, its own API key. Nothing carries over between trials unless an
   experiment asks for it (memory experiments).
2. **The task is the unit of comparison.** Each task runs several times per configuration; the
   configurations are compared task by task, in pairs, and the report says how confident the
   difference is.
3. **Everything is inspectable.** Every event the agent produced, every score with its reason,
   tokens, time and cost are stored, so any result can be traced back to what the agent did.

Decision numbers (D1-D69) refer to [DECISIONS.md](DECISIONS.md), which records every choice with
its reasons and rejected alternatives. How each part was built is in [steps/](steps/).

## 1. Architecture

```
            ┌──────────────────────── NestJS API (apps/backend) ────────────────────────┐
 Vue 3 UI ──┤ catalog      runner                         scoring            stats        │
 (apps/     │ (YAML sync)  scheduler ─► trial runner ─────► scorers ─────────► report      │
 frontend)  │              │              │               └► LLM judge                     │
  ▲   ▲     │              │              ▼                                                │
  │   │     │              │        Hermes CLI (one process per trial)                     │
  │   │     └──────────────┼──────────────────────────────────────────────────────────────┘
  │   └─ live updates (SSE)│
  │                        ▼
  └── REST ──────► SQLite (Prisma) ◄── sync ── YAML catalog: tasks/, configs/, experiments/, skills/
```

| Part | What it does |
|---|---|
| `catalog` | Loads the YAML catalog, validates it, and syncs it into the database; writes new tasks and configurations from the web app as YAML (D16, D38, D58) |
| `runner` | Starts runs, plans the trials, runs them through Hermes, stores every event, checks integrity, finishes and cleans up (D7, D12, D29-D35) |
| `runner/hermes` | Everything Hermes-specific: the eval root, profiles, the command line, parsing its event stream |
| `scoring` | The six scorers and the LLM judge clients (D22-D26) |
| `stats` | Builds the report: pass rates, intervals, the comparison, per-task and per-difficulty views (D9, D36, D37, D56) |
| `providers` | Which model providers are usable, their model lists and prices (D59-D63) |
| `config` | Every setting, validated at start-up from `.env` (D20) |
| `packages/shared` | One set of zod schemas and types for the YAML files, the API and the UI (D20, D25) |
| `apps/frontend` | Experiments, run report, trial inspector, catalog, and forms for new experiments, tasks and configurations |

`npm run dev` starts the API and the Vite dev server; `npm start` builds everything and serves
the UI from the API on one port (D2, D48, D50).

## 2. Data model

```
TaskSuite ─< Task                       AgentConfig
    │                                        │
Experiment ─< ExperimentConfig >─────────────┘   (label A, B, ... in order; A is the baseline)
    │
   Run  (snapshot: the exact tasks, configs, judge and prices used)
    │
  Trial ─< TrialEvent   (every event Hermes printed, in order)
    │
    └──< Score          (one per scorer: passed, value, reason, details)
```

- **A run keeps a snapshot** of everything it used: task prompts, files and scorers, the
  configurations, the judge and the prices. Results stay explainable after the YAML files
  change (D17, D63).
- **Nothing a trial refers to is deleted.** Tasks and configurations removed from YAML are
  archived; foreign keys make the database refuse deletion (D17).
- A trial ends as `passed`, `failed`, `error`, `timeout`, `cancelled` or `invalid` (D32, D54).
  "The agent got it wrong" and "the run broke" are kept apart.

## 3. Life of a run

1. **Start.** `POST /api/experiments/:id/runs`. A pre-flight check refuses runs that would fail
   anyway (a missing key, skill or Hermes) before anything is queued. Only one run at a time
   (D29).
2. **Snapshot.** Tasks, configurations, judge and each model's price are frozen into the run.
3. **Prepare Hermes.** Stop any leftover gateway, remove leftover profiles, and install optional
   provider packages once, so parallel trials never race to install them (D12, D28).
4. **Plan lanes.** With profile scope `trial`, every trial is its own lane; with `sequence`
   (memory experiments), one lane per configuration and repetition runs the suite's tasks in
   order in one profile (D30). Lanes are interleaved so a cancelled run still compares fairly.
5. **Run trials**, up to 3 at a time (`RUNNER_CONCURRENCY`). For each trial:
   - write its Hermes profile (model, tools, skills, memory, a time budget, and only its own API
     key) and its workspace with the task's files (D7, D31);
   - start `hermes chat --query-file <prompt> --provider … -m … --format stream-json` in its own
     process group, with a filtered environment;
   - store every event as it arrives and notify the UI (D43);
   - kill it if it runs past the task's time limit plus a grace period.
6. **Score.** Every scorer runs, and the trial passes when all required scorers pass (D22).
   Scorer failures are recorded, not thrown (D26).
7. **Check integrity.** If the agent's tool calls or results touched the evaluation's own files
   or the app's API, the trial becomes `invalid` and is left out of the results (D54, D67).
8. **Clean up.** Delete the trial's workspace and profile (events and scores stay), stop the
   gateway, then mark the run finished (D33, D12).

On restart, runs left running are marked interrupted, so nothing shows as running forever (D35).

## 4. Building on Hermes Agent

The platform drives Hermes the way a user would, through its command line, verified in a spike
before any code depended on it ([steps/01-hermes-spike.md](steps/01-hermes-spike.md)):

- **One-shot runs** with `hermes chat --query-file … --format stream-json`. The output is one JSON
  event per line: `system`, `text`, `tool_use`, `tool_result` and a final `result` with tokens,
  duration and exit status. Unknown lines are kept, not dropped.
- **Profiles for isolation.** `HERMES_HOME` points at a per-trial profile inside a separate eval
  root (`~/.agent-evals/hermes-root`), which shares Hermes's runtime but keeps configuration,
  key, skills, memory and sessions apart. The eval root lives outside the repository, so an
  agent cannot walk from it to the answers (D7, D28, D55).
- **What a configuration controls:** provider and model, toolsets (`-t`), skills copied into the
  profile and loaded with `-s`, memory on or off, maximum turns, reasoning effort, and an
  optional system prompt (`settings.systemPrompt`), written to the profile as Hermes's
  `agent.system_prompt`, which Hermes adds after its own identity prompt on every model call
  (preloaded skills come after it). Two configurations that differ only in it compare prompts.
- **The gateway.** Hermes routes chats through a background gateway; the runner starts each run
  from a known state and stops it at the end (D12).

## 5. Tasks and scoring

- **The YAML catalog is the source of truth.** Suites, tasks with their files, configurations
  and experiments are files in the repository: reviewable, versioned, reproducible. The web app
  writes new tasks and configurations as YAML too, then syncs (D16, D38, D58).
- **Six scorers:** exact match, regex, file check, tests (a command run in the workspace, with no
  secrets in its environment, a timeout and capped output), tool use, and LLM judge (D8, D24).
- **The LLM judge** gets the task, the rubric, optional trusted reference files and the agent's
  answer in separate sections; anything the agent wrote is treated as data and cannot close its
  section. Anthropic models answer through structured output, OpenAI-compatible ones in JSON
  mode. Judge cost is tracked separately, and the judge can be chosen per experiment (D23, D57,
  D61).
- **The tasks are tested.** Every sample task must fail when the agent does nothing and pass
  with its reference solution (D40).
- **The graded suite** (15 tasks: five types at easy, medium and hard) takes its maths and coding
  tasks from the public MATH and APPS benchmarks with a seeded, reproducible selection, and
  checks every task except writing by its result, not its wording (D64-D66).

## 6. Statistics

- **Unit and pairing.** For each task, the pass rate over its repetitions; configurations are
  compared task by task. Repetitions of one task are not independent samples of the task set, so
  a trial-level test would overstate confidence.
- **How big:** the mean per-task pass-rate difference with a 95% bootstrap confidence interval
  (10,000 resamples, fixed seed, so reports are reproducible).
- **Could it be chance:** an exact paired sign-flip permutation test (Monte Carlo above 16 tasks).
- **Verdict:** "better" or "worse" only when the interval excludes 0 **and** p < 0.05 (D56).
- **Could we have missed it:** the report states its own power: how many tasks differ, and the
  smallest difference it could likely detect (D37).
- **Per configuration:** Wilson 95% intervals on pass rates; **per difficulty:** descriptive pass
  rates (D66). Error and timeout count as failures; cancelled, scorer-error and invalid trials
  are excluded (D36).

Details and textbook checks: [steps/05-statistics.md](steps/05-statistics.md).

## 7. Trustworthiness and safety

- **Isolation:** workspace outside the repository, a filtered environment, one API key per trial,
  its own process group (D13, D31).
- **Integrity check:** detects agents that reached the evaluation's files, other trials' profiles
  or the app's API, and excludes those trials, so a leak cannot silently count (D54, D67).
- **Loopback only:** the app listens on 127.0.0.1, because tasks can carry shell commands and
  there is no login (D62). Local home paths are shown as `~` in results.
- **No OS sandbox yet:** the main open limit; see [LIMITS.md](LIMITS.md).

## 8. Providers and cost

- **Any model from four providers:** Anthropic, OpenRouter, OpenAI, or any OpenAI-compatible
  server. Only providers with a key (or address) set are offered; the pre-flight check, the
  judge and the UI share that rule. Hermes's provider names are mapped where they differ (D59).
- **Model lists** come from the providers, with free text as a fallback; agent models that cannot
  call tools are hidden (D60).
- **Cost** is computed from Hermes's token counts and frozen prices (built-in for Claude,
  OpenRouter's published prices otherwise); models without a price show none (D14, D63).
  See [COSTS.md](COSTS.md).

## 9. Frontend

- **Pages:** experiments, an experiment's runs, the run report, the trial inspector, the catalog,
  and forms for new experiments, tasks and configurations.
- **Live updates:** server-sent events tell the UI what changed; it refetches over REST, so a
  missed event cannot leave it wrong (D43, D44).
- **Charts:** a confidence-interval scale and pass-rate bars with intervals, hand-made SVG with
  an accessible description and a checked colour palette (D46).
- **Judged-by labels** in front of every task, so a reader sees whether a rule or a model
  decided it (D69).

## 10. Quality

- **Tests by layer:** schemas, every scorer, statistics against textbook values, the runner end
  to end against a **fake Hermes** that can crash, hang, print garbage or read the answer key on
  demand, the catalog (including every sample task's reference solution), the UI forms and
  charts, and the setup scripts (D34, D40).
- **Opt-in live tests** run the real Hermes and the real judge for a few cents (D27).
- **CI** runs lint, format check, type check, tests with coverage floors and the build on every
  push to `main` and every pull request, without secrets (D51-D53).

## 11. Key decisions at a glance

| Decision | Chosen | Rejected | Why |
|---|---|---|---|
| Hermes integration | CLI per trial, one profile each (D7) | Python bridge; one shared home | Tests the agent as users run it; real isolation at ~7 MB per profile |
| Source of truth | YAML catalog, synced to SQLite (D16) | Database only | Reviewable and versioned with the code |
| Database | SQLite via Prisma (D3, D4) | Postgres | One command, no server; enough for one machine |
| Unit and test | The task, paired; bootstrap CI + sign-flip permutation test (D9) | McNemar; sign test | McNemar needs one yes/no per pair (we have 3 repetitions); a sign test ignores effect size |
| Verdict rule | CI excludes 0 **and** p < 0.05 (D56) | CI alone | The CI alone overclaimed with few tasks |
| Leaks | Integrity check, invalid trials excluded (D54) | Trusting the agent | An agent did read the answer key once |
| Judge | Structured output, reference files, injection guard (D23, D57) | Free-text grading | Parseable grades; facts checked against the source |
| Hard paths in tests | A fake Hermes (D34) | Only real runs | Crashes, hangs and leaks become deterministic and free |
| Live updates | SSE change signals (D43) | Polling; WebSockets | Push without a second data path |
| Graded tasks | Public benchmarks where they exist (D64) | Only our own tasks | An outside, citable difficulty scale |
| Providers | Any model, offered when usable (D59) | One vendor | Comparisons should not be limited to one vendor |
| Network | Loopback only (D62) | All interfaces | Tasks can run commands; there is no login |

## 12. Assumptions

- A1. The user has an API key for at least one supported provider, or a local OpenAI-compatible
  server.
- A2. Runs happen on one machine; no multi-user authentication is needed.
- A3. Hermes runs on macOS or Linux (Windows not tested).
- A4. Built and tested with Hermes Agent v0.23.6; newer versions may change flags or events.
