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
4. **Compare each pair of configs, paired by task** (each with the baseline A first, then the
   other pairs, D70):
   - for every task both configs ran, `d = pass rate(B) − pass rate(A)`;
   - **effect size** = mean of `d`, with a **95% bootstrap CI** (10,000 resamples of tasks, seed 42);
   - **p-value** from a **paired sign-flip permutation test** on the `d` values (exact for up to
     16 tasks, seeded Monte Carlo above);
   - the same effect size and CI for the mean score;
   - tasks better / worse / tied.
5. **Verdict:** `better` if the whole CI is above 0, `worse` if the whole CI is below 0, otherwise
   `no_significant_difference`; `insufficient_data` with fewer than 2 paired tasks.
   *Added later (D70):* with three or more configs every pair is compared (A-B, A-C, then B-C),
   and the p-value in the verdict is Holm-adjusted over all tested pairs (`pValueAdjusted`;
   `pValue` is the pair alone). With two configs the two are equal.
6. **Power note:** the smallest difference this task set would likely detect (80% power, 5% level,
   from the observed spread of `d`), and a warning when fewer than 6 tasks *differ* between the
   configs (the exact test then cannot reach p < 0.05). With several comparisons the detectable
   difference is stated before the correction, and the note says the correction raises it.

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
  were not corrected for multiple comparisons at first; they are now (Holm over all pairs, D70).
