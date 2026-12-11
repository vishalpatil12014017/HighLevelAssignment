# Step 5 — Statistics: is config B better than A, and how sure are we?

## What was built
- `apps/backend/src/stats/stats.ts` — pure statistics functions (Wilson interval, bootstrap CI,
  paired permutation test, minimum detectable difference, seeded random numbers).
- `apps/backend/src/stats/report.ts` — turns a run's trials into a report.
- `GET /api/runs/:id/report` — the report (types in `packages/shared/src/report.ts`).

## The method, step by step
1. **Count the right trials.** `passed`, `failed`, `error` and `timeout` count; an error or timeout
   is a failure of that config. `cancelled` and unfinished trials are excluded, and so are trials
   where a *scorer* broke (e.g. the judge API was down) — that is not the agent's fault.
2. **Per config:** pass rate with a **Wilson 95% interval**, mean score, cost (agent and judge
   separately, plus trials with no known price), median latency, counts per status.
3. **Per task × config:** pass rate over that task's repetitions. Tasks where the configs differ
   are flagged — the first place to look.
4. **Compare each config with the baseline (config A), paired by task:**
   - for every task both configs ran, `d = pass rate(B) − pass rate(A)`;
   - **effect size** = mean of `d`, with a **95% bootstrap CI** (10,000 resamples of tasks, seed 42);
   - **p-value** from a **paired sign-flip permutation test** on the `d` values (exact for up to
     16 tasks, seeded Monte Carlo above);
   - the same effect size and CI for the mean score;
   - tasks better / worse / tied.
5. **Verdict:** `better` if the whole CI is above 0, `worse` if the whole CI is below 0, otherwise
   `no_significant_difference`; `insufficient_data` with fewer than 2 paired tasks.
6. **Power note:** the smallest difference this task set would likely detect (80% power, 5% level,
   from the observed spread of `d`), and a warning when there are fewer than 6 paired tasks
   (the exact test then cannot reach p < 0.05).

## Comparing two runs (regression gate, D72)
`GET /api/runs/:id/compare/:baselineRunId?minDrop=0.1&allowPartial=true` compares a later run of an
experiment with an earlier one, config by config. Tasks and configs are paired by slug; the
statistics above are computed on `d = pass rate(later run) − pass rate(earlier run)`, with the
p-values Holm-corrected over the configs. A config `regressed` when the CI is entirely below 0, the
corrected p < 0.05 and the drop is at least `minDrop`. It never passes (`insufficient_data` instead) when a
run did not complete, when a shared task has no counted trial in one run, or when even a drop on every
paired task could not be significant after the correction. From the command line:
`npm run compare -- <runId> <baselineRunId>` exits 0 (no change or improved), 1 (regressed),
2 (insufficient data; 0 with `--allow-inconclusive`) or 3 (refused or API unreachable).

## Why these choices
- **Task is the unit, not the trial.** Repetitions of one task are not independent evidence about
  the config; averaging them per task and pairing by task removes task difficulty from the comparison.
- **Bootstrap CI** gives "how big is the difference" with no normality assumption.
- **Permutation test instead of McNemar:** McNemar needs one yes/no per pair, which does not fit
  3 repetitions per task; the sign-flip test uses each task's actual difference and is exact for
  small task sets. A sign test would throw away effect sizes.
- **Wilson interval** behaves at small n and at 0% / 100%, where the textbook interval breaks.
- **Fixed seed:** the same run always produces the same report.

## Verification
70 backend + 7 shared tests pass, including:
- textbook Wilson value (8/10 → 0.490–0.943), exact permutation p-values (2/32, 2/64, 2/128),
  reproducible bootstrap and Monte Carlo results;
- report cases: clear winner → `better`; identical configs → `no_significant_difference`;
  error/timeout counted as failures; cancelled and scorer-error trials excluded; cost and
  unpriced trials; fewer than 2 tasks → `insufficient_data`;
- the report endpoint on a full fake-Hermes run.

## Interview notes
- **"How confident can we be?"** — the CI answers *how big*, the p-value answers *could this be
  chance*, the power note answers *could we have missed a real difference*.
- **"No significant difference" is not "the same".** With 12 tasks only large differences are
  detectable; the report says how large.
- **Limits:** tasks are assumed representative of real use; 3 repetitions per task cannot
  separate model randomness from task difficulty in detail; comparisons against the baseline
  are not corrected for multiple comparisons (fine for 2–3 configs).
