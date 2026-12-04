# Experiments

Three real experiments were run on the platform with Hermes Agent v0.23.6 and the Anthropic
API. All numbers below come from the platform's own run reports (`GET /api/runs/:id/report`).
Two earlier runs that turned up problems in the platform are kept as evidence and described in
[What the experiments found in the platform](#what-the-experiments-found-in-the-platform).

| Experiment | Question | Verdict | Spend |
|---|---|---|---|
| Memory: off vs on | Can the agent recall facts from earlier sessions? | **Better** with memory: +73 pp, p = 0.008 | $0.025 |
| Skill: house-style off vs on | Does loading a skill help on tasks that need it? | **Better** with the skill: +100 pp, p = 0.031 | $0.027 |
| Model: Haiku 5.5 vs Sonnet 5.5 | Does the stronger model do better on mixed tasks? | **No significant difference** (−14 pp, p = 0.25); Sonnet's agent cost was 15× Haiku's | $0.264 |

Total spend for all five runs, including the two discarded ones and judge calls: **about $0.60**
of the $10 budget.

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

## 1. Memory: off vs on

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
because the agent did not spend steps looking for facts it did not have. The report also notes that with 11 tasks, a
difference smaller than about 39 pp would probably not have been detected. That does not matter
here, because the effect is 73 pp.

## 2. Skill: house-style off vs on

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

## 3. Model: Haiku 5.5 vs Sonnet 5.5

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

That is the honest answer for 12 easy tasks. They are within both models' ability, so the only
signal is instruction-following on format. A suite with harder tasks is needed to see where
Sonnet's extra capability pays off.

**Does this mean Sonnet 5.5 is weaker than Haiku 5.5? No.** The result is narrower than that:

1. **The failures were format failures, not wrong answers.** Every Sonnet failure had the
   right content. On `arithmetic`, the `exact` scorer expects `7006652` and nothing else, so
   showing the working first fails the check even with the correct number. On
   `sky-explanation`, the rubric asks for two or three sentences, and four sentences lose
   points. Haiku tends to follow short, literal instructions more literally. Sonnet tends to
   explain more, which a task that tests strict format counts as a failure.
2. **The suite was too easy to separate the models.** Both models solved every task in
   substance: the coding fixes, the file tasks and the reasoning. That left format discipline
   as the only signal. Sonnet's extra ability would show on harder work, such as multi-step
   debugging, longer agent tasks or tricky reasoning, and this suite has none of that.
3. **The difference is not statistically significant.** Only 3 of 12 tasks differ, and
   p = 0.25. With fewer than 6 differing tasks, the exact test cannot go below p = 0.05 at all.
   That is why the platform's verdict is "no significant difference", not "worse".

**Conclusion.** On a suite of easy tasks, the two models were equally capable. Haiku followed
output-format instructions slightly more strictly, and its agent cost was about 15 times lower.
For simple tasks with a strict output format, the cheaper model is enough. Comparing capability
would need a harder suite. Each failed trial's final answer and the scorer's reason can be
checked in the trial inspector for run `cmx8t60ff0000fj1vm4azala5`.

## What the experiments found in the platform

Running real experiments exposed three problems. Each was fixed and the affected experiment was
re-run. The first runs are kept in the database as evidence.

1. **An agent found the answer key** (memory run 1, `cmx8rvn1e0000a91v5p8hjjqf`).
   - **What happened:** the Hermes root then lived inside the repository. An agent with
     terminal access followed its own `HERMES_HOME` up into the repo and read the task YAML,
     which includes the expected answers.
   - **Fixes:**
     - The Hermes root moved to `~/.agent-evals/hermes-root`, outside the repository.
     - A new **integrity check** scans every tool call and tool result for paths into the
       repository, the catalog or the Hermes root (other than the trial's own profile).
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

## Costs

| Run | Trials | Agent | Judge | Total |
|---|---|---|---|---|
| Memory run 1 (contaminated, kept as evidence) | 36 | $0.017 | – | $0.017 |
| **Memory** (final) | 66 | $0.025 | – | $0.025 |
| **Skill** (incl. the 2 invalid trials) | 36 | $0.027 | – | $0.027 |
| Model run 1 (judge flaw, kept as evidence) | 72 | $0.240 | $0.029 | $0.269 |
| **Model** (final) | 72 | $0.228 | $0.036 | $0.264 |
| **All** | 282 | | | **≈ $0.60** |

Costs are computed from the token counts Hermes reports and the per-model prices in
`apps/backend/src/providers/pricing.ts`.

## Reproducing

Start the app (`npm start`), then start a run from an experiment's page in the UI, or with curl:

```bash
curl -s localhost:3000/api/experiments                        # list experiments and their ids
curl -s -X POST localhost:3000/api/experiments/<id>/runs      # start a run
curl -s localhost:3000/api/runs/<runId>/report                # report, once the run has finished
```

Because the models are not deterministic, a re-run can differ trial by trial. The statistics
are designed so that a verdict holds up across those differences.

## Screenshots

To be added: the experiments list, the report page of each final run, a trial inspector, and an
invalid trial.
