# Step 7 — Catalog, experiments API and sample task set

(Done before Step 6 so the frontend could be built on real APIs and data.)

## What was built
- **YAML catalog** in the repository, imported into SQLite at startup and on demand:
  ```
  configs/<slug>.yaml                      agent configurations
  tasks/<suite>/suite.yaml                 suite name + task order
  tasks/<suite>/<task>/task.yaml           prompt, timeout, scorers
  tasks/<suite>/<task>/fixtures/**         files copied into the trial workspace
  experiments/<slug>.yaml                  suite + configs (first = baseline) + repetitions + profile scope
  skills/<name>/SKILL.md                   custom Hermes skills configs can enable
  ```
- **Sync** (`apps/backend/src/catalog/`): items are matched by slug; a changed file updates its row
  (a content hash detects changes); an item removed from YAML is **archived, never deleted**.
  Invalid files are reported with file name and reason and skipped; everything else still imports.
- **API**
  ```
  POST /api/catalog/sync         re-import from disk; returns created/updated/unchanged/archived + errors
  GET  /api/suites               suites with task counts
  GET  /api/suites/:slug         one suite with its tasks (prompt, scorers, fixture names)
  GET  /api/configs              agent configurations
  GET  /api/experiments          experiments with configs, run count and last run
  GET  /api/experiments/:id      one experiment with its runs
  POST /api/experiments          create an experiment in the app (validated)
  GET  /api/runs                 recent runs with counts per status
  ```

## The sample task set
| Suite | Tasks | Used by | What it tests |
|---|---|---|---|
| `core` | 12 | Model: Haiku 5.5 vs Sonnet 5.5 | arithmetic, dates, reading a CSV, writing files, sorting, JSON, implementing a function against tests, fixing a bug, strict output format, *not* using tools, two judged open answers — every scorer type of the time (`budget` came later) |
| `house-style` | 6 | Skill: off vs on | status reports, changelog entries and a file name in "our house style"; the conventions exist only in `skills/house-style`, so only the skill can supply them |
| `memory-chain` | 6 | Memory: off vs on (sequence scope) | two tasks state facts, four later sessions ask for them |

Design points:
- **Coding tasks are tamper-proof:** the scorer writes its own copy of the tests before running
  `node --test`, so editing the provided test file cannot make a task pass.
- **Each experiment changes one thing:** model (same tools), skill (same model and tools),
  memory (same model and toolsets; only `memory` differs).
- **Configs:** `haiku`, `sonnet`, `haiku-house-style`, `haiku-memory-off`, `haiku-memory-on`.

## Verification
- 79 backend + 7 shared tests pass, including:
  - the real catalog loads with **no errors** and the expected suites, configs and experiments;
  - **every task fails when the agent does nothing** (no task can pass by accident);
  - **every task with a reference solution passes with it** (22 tasks; the two judged tasks are
    excluded) — this checks the expected answers themselves;
  - sync: create, update, unchanged, archive, invalid-file reporting; app-made experiments survive a re-sync.
- **Live smoke trial** (real Hermes, ≈ $0.0008): with tools restricted to `file,terminal` and
  `-s house-style`, Haiku answered in exact house format — the skill loads, so the skill
  experiment measures something real.

## Interview notes
- **Why YAML in git:** tasks and configs are reviewed like code; a result can always be traced to
  the exact definition (plus the run snapshot).
- **Why three suites:** a generic task set cannot show the value of a skill or of memory; each
  experiment needs tasks where that feature can matter.
- **Why reference solutions in tests:** an eval with a wrong expected answer silently punishes
  correct agents. Testing the tasks themselves catches that before any money is spent.
