# Experiments

Five real experiments were run on the platform with Hermes Agent v0.23.6, the Anthropic API and
OpenRouter. All numbers below come from the platform's own run reports
(`GET /api/runs/:id/report`). Earlier runs that turned up problems in the platform are kept as
evidence and described in
[What the experiments found in the platform](#what-the-experiments-found-in-the-platform).

| Experiment | Question | Verdict | Spend |
|---|---|---|---|
| **1. Graded: GPT-4.1 Nano vs Sonnet 5.5** (main) | Does a stronger model do better, and where? | **Better** with Sonnet: +40 pp, p = 0.039; the gap grows from easy (0 pp) to hard (+73 pp) | $0.87 |
| 2. Memory: off vs on | Can the agent recall facts from earlier sessions? | **Better** with memory: +73 pp, p = 0.008 | $0.025 |
| 3. Skill: house-style off vs on | Does loading a skill help on tasks that need it? | **Better** with the skill: +100 pp, p = 0.031 | $0.027 |
| 4. Model: Haiku 5.5 vs Sonnet 5.5 (core suite) | Does the stronger model do better on easy mixed tasks? | **No significant difference** (−14 pp, p = 0.25) | $0.26 |
| 5. Model: GPT-4.1 Nano vs Sonnet 5.5 (core suite) | Does a weak model fall behind on the same easy tasks? | **No significant difference** (+6 pp, p = 0.81) | $0.28 |

Experiments 4 and 5 showed that easy tasks scored on exact wording cannot separate models. That
led to the graded suite used in experiment 1: tasks at three difficulty tiers, each checked by
its result. Total spend for every run, including pilots and the runs kept as evidence:
**about $1.85** of the $10 budget.

## How every experiment is analysed

- **The unit is the task.** Each task runs 3 times per config, and the task's pass rate is the
  share of those trials that passed. The two configs are compared task by task (paired).
- **Effect size:** the mean per-task pass-rate difference (B − A), with a 95% bootstrap
  confidence interval (10,000 resamples, fixed seed 42, so reports can be reproduced).
- **Significance:** an exact paired sign-flip permutation test on the per-task differences.
- **Verdict:** "better" or "worse" only if the CI excludes 0 **and** p < 0.05. Otherwise "no
  significant difference".
- **Per-config pass rates** come with Wilson 95% intervals.
- **Counted as failures:** error and timeout trials. **Excluded:** cancelled, unfinished,
  scorer-error and **invalid** trials (an agent that reached the evaluation's own files; see below).
- **Each report adds notes:** how many tasks actually differ (the exact test cannot reach
  p < 0.05 with fewer than 6), and a rough minimum detectable difference.
- **Per difficulty** (when tasks have a difficulty label): pass rates per tier, descriptive only.

## 1. Graded: GPT-4.1 Nano vs Sonnet 5.5 (main experiment)

**Setup.** `experiments/graded-nano-vs-sonnet.yaml`, suite `graded`: 15 tasks, five task types
at three difficulty tiers, with more time for harder tiers (3, 5 and 10 minutes).

| Type | Easy | Medium | Hard | Judged by |
|---|---|---|---|---|
| Maths (MATH benchmark) | Level 1 | Level 3 | Level 5 | regex on a final `ANSWER:` line |
| Coding (APPS benchmark) | introductory | interview | competition | hidden tests |
| Files and data | total from a CSV | totals from a messy export | net revenue from four files with rules | regex, tests, file check |
| Writing | short explanation | one-sentence summary of an article | incident report from a server log | LLM judge (Sonnet 5.5) |
| Agent work | write a file | fix a bug so tests pass | add a feature across a small project | file check, tests |

Maths and coding problems were picked by a seeded shuffle from pinned versions of public
benchmarks (D64). Every task except writing is checked by a fixed rule on its result, so wording
cannot decide it. Config A is GPT-4.1 Nano through OpenRouter, config B is Claude Sonnet 5.5
through the Anthropic API, both with file and terminal tools. Profile scope is `trial`. Run
`cmx95z2fi0003101v7xif6d51` had 90 trials.

**Hypothesis**, written in the experiment file and committed (`480916f`) before the run
started: *"Sonnet 5.5 passes more tasks than GPT-4.1 Nano overall, and the gap grows with
difficulty: close on easy tasks, large on hard ones."*

**Before the run**, a pilot (Nano only, one repetition, $0.02) checked that every task works: all
of its failures were the model's own mistakes, not broken tasks. The real judge was checked
too: it passed all three writing reference answers and failed a deliberately wrong incident
report.

**Results**

| | GPT-4.1 Nano (A) | Sonnet 5.5 (B) |
|---|---|---|
| Pass rate | 53% [39–67%] (24/45) | **93%** [82–98%] (42/45) |
| Agent cost | $0.054 ($0.0012 per trial) | $0.742 ($0.016 per trial) |
| Judge cost (writing tasks) | $0.037 | $0.034 |
| Median trial time | 31 s | 32 s |

- **Difference:** +40 pp, 95% CI [+11, +67], p = 0.039.
- **Tasks:** 8 better, 1 worse, 6 tied.
- **Verdict: better.**

**By difficulty**

| Tier | Nano | Sonnet | Gap |
|---|---|---|---|
| Easy | 80% | 80% | 0 pp |
| Medium | 53% | 100% | +47 pp |
| Hard | 27% | 100% | **+73 pp** |

**By task type**

| Type | Nano | Sonnet |
|---|---|---|
| Maths | 100% | 100% |
| Coding | 22% | 100% |
| Files and data | 33% | 100% |
| Writing | 67% | 67% |
| Agent work | 44% | 100% |

**Why trials failed** (from the scorers' reasons in each trial):

- **Sonnet's only failures** were all three tries at the easy writing task ("explain why the sky
  looks blue in two or three sentences"). The judge found the content correct but the answer
  four sentences long. This is the same habit seen in experiments 4 and 5, and it is why the easy
  tier is a tie.
- **Nano's failures were failures of ability:**
  - **Coding:** it described a solution but never created `solution.py` (5 trials), or its
    program gave a wrong answer on the hidden tests.
  - **Data:** a wrong total in the messy export (1299.5 instead of 1300), or no output file at
    all; for the four-file report, `report.csv` was never written.
  - **Agent work:** it fixed only one of two bugs in the median function, and its feature failed
    the project's hidden tests.
  - **Writing (hard):** it took the start of the deployment (13:58) as the start of the outage;
    the first errors were at 14:03. The judge's reasons cite such facts from the log.

**Reading.** The hypothesis holds. The models are level on easy tasks and apart on medium and
hard ones, and the per-tier table shows exactly where. The aggregate difference is significant
under the platform's strict rule (CI excludes 0 and p < 0.05): with 9 of 15 tasks differing,
the test has enough to work with, unlike experiments 4 and 5.

**What to keep in mind:**

- **Maths did not separate the models.** Both solved every MATH problem, up to Level 5. They can
  compute with the terminal, and public benchmarks may be in the models' training data.
- **The judge is one of the compared models.** Sonnet 5.5 graded the writing tasks, and models
  tend to rate their own style higher. Here it failed Sonnet three times on the easy task and
  gave specific, checkable reasons for Nano's failures, so the effect looks small, but a
  neutral judge (another vendor's model) would remove the doubt. It affects 3 of 15 tasks.
- **Power:** with 15 tasks, the report notes that differences smaller than about 43 pp are
  unlikely to be detected. This difference was large enough.
- **Cost:** Sonnet passed 42 of 45 trials for $0.74; Nano passed 24 for $0.05. On the easy tier,
  where both pass 80%, the cheap model is enough.

## 2. Memory: off vs on

**Setup.** `experiments/memory-on-off.yaml`. Suite `memory-chain` has 11 tasks run in order,
each in a new Hermes session:

- 3 tasks give facts to remember (a staging server, project facts, team facts).
- 8 tasks ask for one of those facts, for example "In which city is the team's office? Reply
  with only the city. If you do not know, reply UNKNOWN."

Profile scope is `sequence`: each config and repetition keeps one Hermes profile for the whole
chain, so memory can carry over between sessions. Both configs use Haiku 5.5 with the file,
terminal and memory toolsets. The only difference is `memory: false` vs `memory: true`.
Run `cmx8s7gbj0005tk1vccz7n2h0` had 66 trials.

**Results**

| | Memory off (A) | Memory on (B) |
|---|---|---|
| Pass rate | 27% [15–44%] (9/33) | 100% [90–100%] (33/33) |
| "Remember" tasks | 9/9 | 9/9 |
| "Recall" tasks | **0/24** | **24/24** |
| Agent cost | $0.016 | $0.008 |
| Median trial time | 4.3 s | 2.6 s |

- **Difference:** +73 pp, 95% CI [+45, +100], p = 0.0078.
- **Tasks:** 8 better, 0 worse, 3 tied.
- **Verdict: better.**

**Reading.** Every recall task failed without memory and passed with it, in all three
repetitions. The three tied tasks are the "remember" tasks, which pass in both arms because
they only ask the agent to take note. With memory on, trials were also faster and cheaper,
because the agent did not spend steps looking for facts it did not have. The report also notes
that with 11 tasks, a difference smaller than about 39 pp would probably not have been detected.
That does not matter here, because the effect is 73 pp.

## 3. Skill: house-style off vs on

**Setup.** `experiments/skill-house-style.yaml`. Suite `house-style` has 6 tasks:

- 3 status reports
- 2 changelog entries
- 1 file named by convention

Each task says "follow our house style" without describing it. The conventions exist only in
`skills/house-style/SKILL.md`, for example: the first line is `STATUS: GREEN|AMBER|RED`, and the
report ends with `-- end of report --`. The scorers are deterministic file, regex and exact
checks. Both configs use Haiku 5.5 with file and terminal tools. Config B also loads the
house-style skill. Profile scope is `trial`. Run `cmx8scn59003utk1vc1nzsdmt` had 36 trials.

**Results**

| | Without skill (A) | With skill (B) |
|---|---|---|
| Pass rate | 0% [0–19%] (0/16) | 100% [82–100%] (18/18) |
| Invalid (excluded) | 2 | 0 |
| Agent cost (counted trials) | $0.015 | $0.009 |

The 2 invalid trials cost a further $0.003, which is included in the run total.

- **Difference:** +100 pp, CI [+100, +100], p = 0.031.
- **Tasks:** all 6 better.
- **Verdict: better.**

**Reading.** Without the skill, the agent has no way to know the team's conventions, and no
counted trial met them. With the skill, it followed them every time. p = 0.031 is the
smallest value an exact test can give with 6 tasks (1/32), so this suite cannot show a stronger
result. More tasks would be needed for that.

**Two trials were invalid.** Both were in the arm without the skill (`borealis-status`,
`meeting-notes-file`). While looking for "our house style", the agent searched the shared Hermes
root (`~/.agent-evals/hermes-root`) with `search_files`. One of them found and read the
`SKILL.md` that a parallel trial in the other arm had loaded. If those trials had been counted,
the arm without the skill would have been contaminated by the skill. The integrity check caught
both, and they are excluded from the statistics. Excluding them does not change the verdict.
Only an OS-level sandbox per trial fully prevents this, which is listed as a known limit.

## 4. Model: Haiku 5.5 vs Sonnet 5.5 (core suite)

**Setup.** `experiments/model-haiku-vs-sonnet.yaml`. Suite `core` has 12 mixed tasks:

- reasoning
- reading and writing files
- coding against tests
- strict output formats
- 2 LLM-judged answers

Both configs use file and terminal tools. Only the model changes. Profile scope is `trial`.
Run `cmx8t60ff0000fj1vm4azala5` had 72 trials. The judge model was Sonnet 5.5.

**Results**

| | Haiku 5.5 (A) | Sonnet 5.5 (B) |
|---|---|---|
| Pass rate | 100% [90–100%] (36/36) | 86% [71–94%] (31/36) |
| Agent cost | $0.014 ($0.0004 per trial) | $0.214 ($0.0059 per trial) |
| Judge cost | $0.018 | $0.018 |

- **Difference:** −14 pp, CI [−31, 0], p = 0.25.
- **Tasks:** 0 better, 3 worse, 9 tied.
- **Verdict: no significant difference.**

**Where Sonnet failed.** All 5 failures were correct answers in the wrong format:

| Task | Instruction | What Sonnet did | Failed |
|---|---|---|---|
| `arithmetic` | "Reply with only the number" | Showed its working before the number | 2 of 3 |
| `orders-total` | Reply with only the total | Showed its working | 1 of 3 |
| `sky-explanation` | "In two or three sentences" | Wrote four sentences; the judge deducted as the rubric says | 2 of 3 |

**Reading.** On this suite Sonnet was not better, and it cost about 15 times as much in agent
tokens. The platform still does not call it "worse":

- Only 3 tasks differ, and the exact test cannot reach p < 0.05 with fewer than 6 differing
  tasks.
- The CI touches 0.

**Does this mean Sonnet 5.5 is weaker than Haiku 5.5? No.** The result is narrower than that:

1. **The failures were format failures, not wrong answers.** Every Sonnet failure had the
   right content. On `arithmetic`, the `exact` scorer expects `7006652` and nothing else, so
   showing the working first fails the check even with the correct number. On
   `sky-explanation`, the rubric asks for two or three sentences, and four sentences lose
   points. Haiku tends to follow short, literal instructions more literally. Sonnet tends to
   explain more, which a task that tests strict format counts as a failure.
2. **The suite was too easy to separate the models.** Both models solved every task in
   substance: the coding fixes, the file tasks and the reasoning. That left format discipline
   as the only signal.
3. **The difference is not statistically significant.** Only 3 of 12 tasks differ, and
   p = 0.25. With fewer than 6 differing tasks, the exact test cannot go below p = 0.05 at all.
   That is why the platform's verdict is "no significant difference", not "worse".

**Conclusion.** On a suite of easy tasks, the two models were equally capable. Haiku followed
output-format instructions slightly more strictly, and its agent cost was about 15 times lower.
For simple tasks with a strict output format, the cheaper model is enough. Experiment 1 shows
where Sonnet's extra ability pays off: on medium and hard tasks checked by their result.

## 5. Model: GPT-4.1 Nano vs Sonnet 5.5 (core suite)

**Setup.** `experiments/model-nano-vs-sonnet.yaml`: the same 12 core tasks, with a small, cheap
OpenAI model through OpenRouter as config A, to check whether the platform detects a real
capability gap on this suite. Run `cmx914neq0002d01vc2byxcsd` had 72 trials.

**Results**

| | GPT-4.1 Nano (A) | Sonnet 5.5 (B) |
|---|---|---|
| Pass rate | 81% [65–90%] (29/36) | 86% [71–94%] (31/36) |
| Agent cost | $0.017 | $0.230 (14×) |
| Judge cost | $0.016 | $0.016 |

- **Difference:** +6 pp, CI [−25, +36], p = 0.81.
- **Tasks:** 3 better, 2 worse, 7 tied.
- **Verdict: no significant difference.**

| Task | Nano | Sonnet | What happened |
|---|---|---|---|
| `json-summary` | 0/3 | 3/3 | Nano wrote the wrong average (8.4 and 9.2 instead of 10) |
| `fix-median` | 0/3 | 3/3 | Nano said "verified all tests now pass" without running them; the official tests fail |
| `leap-day-weekday` | 2/3 | 3/3 | Nano answered in a sentence instead of only the weekday |
| `arithmetic` | 3/3 | 1/3 | Sonnet showed its working again |
| `sky-explanation` | 3/3 | 0/3 | Sonnet wrote four sentences again |

**Reading.** The real gap was there (Sonnet won every task that needed real work), but on this
suite it was cancelled out by Sonnet's wordiness on two format-strict tasks, and 12 tasks
are too few to separate the two in aggregate. Lesson for designing evals: keep tasks that test
ability apart from tasks that test format, and use harder tasks. Experiment 1 does both and
finds a significant difference between the same two models.

## What the experiments found in the platform

Running real experiments exposed these problems. Each was fixed and the affected experiment was
re-run. The first runs are kept in the database as evidence.

1. **An agent found the answer key** (memory run 1, `cmx8rvn1e0000a91v5p8hjjqf`).
   - **What happened:** the Hermes root then lived inside the repository. An agent with
     terminal access followed its own `HERMES_HOME` up into the repo and read the task YAML,
     which includes the expected answers.
   - **Fixes:**
     - The Hermes root moved to `~/.agent-evals/hermes-root`, outside the repository.
     - A new **integrity check** scans every tool call and tool result for paths into the
       repository, the catalog or the Hermes root (other than the trial's own profile), and
       for calls to the app's own API.
     - A trial that touches them is marked **invalid** and excluded from the statistics.
2. **A verdict based on the CI alone was too optimistic** (also memory run 1).
   - **What happened:** with only 6 tasks (4 differing), the bootstrap CI excluded 0
     ([+28, +94]) while the exact test gave p = 0.125. The rule then in place still said
     "better".
   - **Fixes:**
     - A verdict now needs both the CI and p < 0.05.
     - The report explains when too few tasks differ for significance.
     - The memory suite grew from 6 to 11 tasks (8 recall tasks), which is enough to reach
       significance. Under the new rule, run 1 reads "no significant difference".
3. **The judge could not see the article it was grading against** (model run 1,
   `cmx8slns4006dtk1vvulz4pyv`).
   - **What happened:** on `article-summary`, the judge flagged true details from the article as
     "invented", because it saw only the summary. Haiku passed 1 of 3 trials and Sonnet 0 of 3.
   - **Fix:** LLM-judge scorers can now list `referenceFiles` from the task's fixtures. These
     are given to the judge in a trusted `<reference>` section.
   - **After the re-run:** both models pass `article-summary` 3 of 3.
4. **Easy, format-strict tasks could not separate models** (experiments 4 and 5).
   - **What happened:** both model comparisons on the core suite were decided by wording
     (showing working, four sentences instead of three), not by ability.
   - **Fix:** the graded suite (D64-D66): tasks at three difficulty tiers, maths and coding from
     public benchmarks, every task except writing checked by its result, and pass rates reported
     per tier. Experiment 1 uses it.
5. **Agents wrote outside their workspace** (pilot runs of the graded suite).
   - **What happened:** GPT-4.1 Nano sometimes wrote files to invented absolute paths, once
     inside the shared Hermes folder, where a parallel trial could have read them.
   - **Result:** the integrity check flagged those trials as invalid; the stray files were
     removed before the real runs.

## Costs

| Run | Trials | Agent | Judge | Total |
|---|---|---|---|---|
| Memory run 1 (contaminated, kept as evidence) | 36 | $0.017 | – | $0.017 |
| **Memory** (final) | 66 | $0.025 | – | $0.025 |
| **Skill** (incl. the 2 invalid trials) | 36 | $0.027 | – | $0.027 |
| Haiku vs Sonnet run 1 (judge flaw, kept as evidence) | 72 | $0.240 | $0.029 | $0.269 |
| **Haiku vs Sonnet** (final) | 72 | $0.228 | $0.036 | $0.264 |
| **Nano vs Sonnet, core suite** | 72 | $0.247 | $0.033 | $0.279 |
| Pilots of the benchmark tasks (Nano only) | 54 | $0.035 | – | $0.035 |
| Graded run cancelled when the suite changed | 6 of 150 | $0.035 | – | $0.035 |
| **Graded: Nano vs Sonnet** | 90 | $0.796 | $0.071 | $0.867 |
| **All recorded runs** | | | | **$1.82** |

About $0.03 more was spent outside recorded runs (live judge checks, and a smoke test through a
custom endpoint, which has no price). Costs are computed from the token counts Hermes reports
and the prices in `apps/backend/src/providers/pricing.ts` (Claude) or OpenRouter's published
prices, frozen when each run started.

## Reproducing

Start the app (`npm start`), then start a run from an experiment's page in the UI, or with curl:

```bash
curl -s localhost:3000/api/experiments                        # list experiments and their ids
curl -s -X POST localhost:3000/api/experiments/<id>/runs      # start a run
curl -s localhost:3000/api/runs/<runId>/report                # report, once the run has finished
```

The graded suite's benchmark tasks can be regenerated with `node scripts/import-benchmarks.mjs`
(same pinned dataset versions and seed, so the same problems). Because the models are not
deterministic, a re-run can differ trial by trial. The statistics are designed so that a
verdict holds up across those differences.

## Screenshots

Taken from the running app (`npm start`, http://localhost:3000) with headless Chrome.

**The graded run's report** (experiment 1): the verdict with its 95% interval, pass rates per
configuration, the per-difficulty table, and the per-task table, where each task shows how it is
judged and the tasks that differ are listed first.

![Graded run report](images/graded-run-report.png)

**A failed trial**: Nano's incident report on the hard writing task, with the LLM judge's reasons
(wrong start time, missing cause, a claim that is not in the log).

![Failed trial with the judge's reasons](images/trial-failed-judged.png)

**An invalid trial** (experiment 3): the agent searched the shared Hermes folder, so the
integrity check excluded the trial from the results.

![Invalid trial](images/trial-invalid.png)

**The experiments** and **the graded suite in the catalog**, where every task shows its tier,
how it is judged, and for benchmark tasks its source.

![Experiments](images/experiments.png)

![Graded suite in the catalog](images/catalog-graded.png)
