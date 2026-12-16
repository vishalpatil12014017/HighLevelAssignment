# Agent Evals Platform

When you change an AI agent's model, add a skill, or turn on memory, did the agent get better,
worse, or stay the same? This platform answers that with evidence. It runs a suite of tasks on
[Hermes Agent](https://github.com/NousResearch/hermes-agent) under two or more agent
configurations, scores every run, and reports the difference with a 95% confidence interval and
a significance test. Every run can be opened to see exactly why it passed or failed.

Built with NestJS, Vue 3 and TypeScript; runs locally with one command.

## Why this app is needed

Choosing how to set up an AI agent is usually decided by trying a few prompts and going with a
feeling. That fails for three reasons:

- **Agents are not consistent.** The same agent can pass a task once and fail it the next time.
  One or two tries cannot tell a real improvement from luck.
- **Changes have side effects.** A cheaper model, a new skill or a longer system prompt can help
  on easy tasks and quietly break hard ones. You only see this if you test across many tasks.
- **"Better" is hard to measure.** Some answers can be checked exactly; others, such as a
  summary, need tests or a judge with clear criteria. Without a fixed method, every comparison is
  an opinion.

This app makes it a measurement. Run the same tasks several times under each setup, score every
answer the same way, and get a verdict that says whether the difference is real, with the
evidence to inspect.

## How it is useful

- **Pick a model with data.** See whether a more expensive model is worth it for your tasks,
  with pass rates, cost and time side by side. In the graded experiment below, two models tied
  on easy tasks and were far apart on hard ones.
- **Check that a change actually helps.** Before rolling out a skill, a memory setting or a new
  prompt, compare it with what you have now. In the sample experiments, memory and a team style
  skill each made a clear, measurable difference.
- **Catch regressions before an upgrade.** Re-run your suite when a provider ships a new model
  version, and see which tasks got worse, not just the average.
- **Test on your own work, not on public benchmarks.** Add tasks with your own data and your own
  judging criteria. Describe a task in plain words and AI drafts it; edit tasks at any time. They
  are saved as files you can review and commit.
- **Understand every failure.** Open any trial to see each tool call, the final answer and why
  each check passed or failed, so you can fix the agent or the task.

![A run report: verdict, per-difficulty table and per-task results](docs/images/graded-run-report.png)

Video of the working system: [Watch the demo recording](https://drive.google.com/file/d/10fUBA_1h8rIAPC_d73lpC9WqQ5bF5nRR/view?usp=sharing).

## Results at a glance

| Experiment | Result |
|---|---|
| **GPT-4.1 Nano vs Claude Sonnet 5.5** on the graded suite (15 tasks, 3 difficulty tiers) | Sonnet better: **+40 pp**, 95% CI [+11, +67], p = 0.039. Level on easy tasks (80% vs 80%), far apart on hard ones (27% vs 100%), as the hypothesis written before the run predicted. |
| Memory off vs on | With memory: +73 pp, p = 0.008 (recall 0/24 vs 24/24) |
| A team "house style" skill off vs on | With the skill: +100 pp, p = 0.031 |

Details, failure analysis and costs: [docs/EXPERIMENT.md](docs/EXPERIMENT.md).

## Quick start

**You need:**

- Node.js 22.18+ or 24.11+
- [Hermes Agent](https://github.com/NousResearch/hermes-agent):
  `curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash`
- An API key for at least one model provider (Anthropic, OpenRouter or OpenAI), or a local
  OpenAI-compatible server such as Ollama
- Python 3, only for the coding tasks' hidden tests

```bash
cp .env.example .env    # then add a key, e.g. ANTHROPIC_API_KEY=...
npm install
npm start               # builds everything and serves the app at http://localhost:3000
```

`npm run dev` starts the backend and frontend with live reload (http://localhost:5173).
`npm run check` only runs the setup check, which says exactly what is missing and how to fix it.
The app listens on 127.0.0.1 only; see `.env.example` for every setting.

## Using it

1. **Run an experiment.** Open **Experiments** and click **Run**, or use the API:
   `curl -X POST localhost:3000/api/experiments/<id>/runs`. Trials run in parallel and the page
   updates live.
2. **Read the report.** The verdict (better, worse or no significant difference) with its
   confidence interval, pass rates per configuration and per difficulty tier, and the tasks
   where the configurations differ, listed first.
3. **Inspect a trial.** Every tool call and result, the final answer, each scorer's verdict and
   reason, tokens, time and cost.
4. **Add and edit your own.** **Tasks & configs** has forms for new tasks (six scoring methods,
   starting files) and new configurations (any model from a provider whose key is set, tools,
   skills, memory). **Edit** on any task, the samples included, opens it in the same form. All of
   it is saved as YAML files in the repository, like the samples.
5. **Draft a task with AI.** On **New task**, describe what the task should test in your own
   words and pick a model: it drafts the prompt, the scorers (including an LLM-judge rubric) and
   small starting files into the form. Review and edit it, then save; nothing is saved before
   that, and any shell command it suggests must be read and acknowledged first.
6. **Edit as JSON.** The **Form / JSON** switch on **New task** shows the whole task as JSON, to
   copy, paste or edit; it is checked by the same rules as the form.
7. **Choose the judge.** A new experiment can pick any available model as the LLM judge; the
   default comes from `.env`.

## Bring your own tasks and data

You are not limited to the sample suites. Every task is a prompt, the files the agent starts
with (your dataset), and the scorers that decide whether it passed, including LLM-judge
criteria you write yourself. Everything starts on **Tasks & configs**: **New task** adds one,
and **Edit** next to any task changes it. Both are saved as YAML in `tasks/`, like the samples.

![Tasks & configs: the New task button, and an Edit button on every task of a suite](docs/images/catalog-add-and-edit.png)

There are three ways to create a task, all on **New task**:

**1. Describe it in plain words and let AI draft it.** Type what the task should test and pick
a model. The draft comes back with the model's notes on what to check, plus tokens and cost:

![Draft with AI: a plain-language description, the model picker, and the review notes on the draft](docs/images/ai-draft-from-query.png)

**2. Use your own dataset.** The draft (or you) fills in the prompt and the starting files. Add
files with **Add file**, paste their content, or load them from disk:

![The drafted task: name, prompt, tags, and a starting file with three customer emails](docs/images/task-with-dataset.png)

**3. Set your own judging criteria.** Combine exact checks, tests and an LLM judge with your own
rubric and pass threshold; the judge can read your files as trusted reference. Any shell command
must be read and acknowledged before the task can be saved:

![An LLM-judge scorer with a custom rubric and reference file, and the warning that lists a drafted test command](docs/images/judge-rubric-and-command-review.png)

**Or paste it as JSON.** The **Form / JSON** switch shows the whole task, data included, as
editable JSON: copy it to reuse a task, or paste one in. It is checked by the same rules as the
form:

![The same task as JSON, with a Copy button](docs/images/task-as-json.png)

Nothing is saved until you click **Create task**. The same body works with the API:
`curl -X POST localhost:3000/api/tasks -H 'content-type: application/json' -d @task.json`.

**Edit a task later.** **Edit** opens a saved task in the same form, filled in from its files:
prompt, starting files, scorers and rubric. The JSON switch works here too. The suite and the
task's folder stay fixed:

![Editing a saved task: its files' location, the fixed suite, and the time limit being changed](docs/images/edit-task.png)

**Save changes** writes the task back to its `task.yaml` and `fixtures/`. Only what changed is
rewritten, so comments in untouched parts of the file stay. Earlier runs keep their own copy of
the task, so their results do not change. If the files changed after you opened the task, for
example in an editor or another tab, the save is refused rather than overwriting them:

![The end of the edit form: a test command scorer and the Save changes button](docs/images/edit-task-save.png)

The API equivalent: `GET /api/suites/<suite>/tasks/<task>` returns the task with a `version`, and
`PUT` to the same address takes `{ version, task, fixtures }`.

## What's inside

**Task suites** (in `tasks/`):

| Suite | Tasks | What it is for |
|---|---|---|
| `graded` | 15 | The main suite: maths, coding, files and data, writing, multi-step agent work, each at easy, medium and hard. Maths and coding come from the public MATH and APPS benchmarks ([sources and licence](tasks/BENCHMARKS.md)). |
| `core` | 12 | Small mixed tasks that use every scoring method |
| `house-style` | 6 | Tasks that need a skill the agent does not have by default |
| `memory-chain` | 11 | Facts given in one session and asked for in later ones |

**Scoring methods:** exact match, regex, file check, tests (a command run in the agent's
workspace), tool use, and LLM judge (a model grades against a rubric, optionally with trusted
reference files). Every task shows how it is judged.

**How a trial runs:** each trial gets its own Hermes profile (model, tools, skills, memory, one
API key) and its own workspace with the task's files. For memory experiments, one profile is
kept across a configuration's chain of tasks, so memory can carry over between sessions. Hermes runs once, every event is stored,
and the scorers check the result. An integrity check marks a trial **invalid**, and leaves it
out of the results, if the agent reached the evaluation's own files.

**Statistics:** the unit is the task, compared in pairs between configurations. The report
gives the mean pass-rate difference with a 95% bootstrap confidence interval and an exact
permutation test. It says "better" or "worse" only when both agree (CI excludes 0 and p < 0.05),
and it says when there are too few tasks to tell.

## Architecture

```
 Vue 3 UI ──► NestJS API ──► run scheduler ──► Hermes CLI (one process per trial)
                │                 │
                │                 └─► scorers (rules, tests, LLM judge) ─► statistics
                ▼
        SQLite (runs, trials, events, scores)  ◄── sync ──  YAML catalog (tasks, configs, experiments)
```

| Folder | Contents |
|---|---|
| `apps/backend` | NestJS API, runner, scorers, statistics, Prisma (SQLite) |
| `apps/frontend` | Vue 3 app (Vite, Tailwind, shadcn-vue) |
| `packages/shared` | Types and validation schemas used by both |
| `tasks`, `configs`, `experiments`, `skills` | The evaluation catalog, as YAML |
| `scripts` | One-command start, setup check, benchmark import |
| `docs` | Design, decisions, limits, costs, experiments, step-by-step build log |

Design and the reasons behind it: [docs/DESIGN.md](docs/DESIGN.md) and
[docs/DECISIONS.md](docs/DECISIONS.md).

### Interactive architecture explorer

[`architecture-explorer.html`](architecture-explorer.html) is a single-page, clickable map of
the codebase. Pick a flow (for example starting the app, creating a configuration or running an
experiment), click a step, and the files involved light up in the sidebar; every file links to
its source on GitHub.

[Open the explorer in your browser](https://htmlpreview.github.io/?https://github.com/vishalpatil12014017/CompareLLMPerformance/blob/main/architecture-explorer.html),
or open the file locally after cloning (no build or server needed).

## Costs, limits and assumptions

- **Costs:** a trial costs about $0.0004 (Haiku 5.5) to $0.016 (Sonnet 5.5 on hard tasks). The
  main experiment (90 trials) cost $0.87; everything in this repository, about $1.85.
  [docs/COSTS.md](docs/COSTS.md)
- **Limits:** agents are not sandboxed by the operating system (leaks are detected, not
  prevented); small suites can only detect large differences; one run at a time; real runs tested
  on macOS with Hermes Agent v0.23.6 (the test suite also runs on Linux in CI).
  [docs/LIMITS.md](docs/LIMITS.md)
- **Assumptions:** one user on one machine (no login), an API key for at least one provider.
  [docs/DECISIONS.md](docs/DECISIONS.md#assumptions)

## Development

```bash
npm test               # all tests (offline, free)
npm run lint           # ESLint
npm run typecheck      # TypeScript, all packages
npm run coverage       # tests with coverage and minimums
RUN_LIVE_TESTS=1 npm test -w apps/backend   # opt-in tests against the real Hermes and judge (cents)
```

GitHub Actions runs lint, format check, type check, tests with coverage and the build on every
push to `main` and every pull request. The project was built in steps, each documented in [docs/steps/](docs/steps/).

## Documentation

| Document | Answers |
|---|---|
| [docs/DESIGN.md](docs/DESIGN.md) | How the system is built and why |
| [architecture-explorer.html](architecture-explorer.html) | Which files take part in each flow, interactively |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Every design decision, with alternatives and assumptions |
| [docs/EXPERIMENT.md](docs/EXPERIMENT.md) | The real experiments, their results and costs |
| [docs/LIMITS.md](docs/LIMITS.md) | What the system does not do, or does only partly |
| [docs/COSTS.md](docs/COSTS.md) | What running it costs |
| [docs/PLAN.md](docs/PLAN.md) | The original plan and build steps |
| [docs/steps/](docs/steps/) | What was built in each step, and how it was tested |
| [tasks/BENCHMARKS.md](tasks/BENCHMARKS.md) | Sources and licences of the benchmark tasks |
