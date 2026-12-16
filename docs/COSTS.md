# Costs

Running the platform itself costs nothing: it runs on your machine, and Hermes Agent, the app
and its database are free. You pay only for model API calls. A typical experiment costs
**$0.03 to $0.90**, and everything in this repository, including every experiment, pilot and
check, cost **about $1.85**.

All numbers below are measured from the platform's own database unless marked as an estimate.

## What costs money, and what doesn't

| Costs money | Free |
|---|---|
| The agent's model calls, billed by each configuration's provider | The web app, the API and the SQLite database |
| The LLM judge's calls (tasks with an `llm_judge` scorer only), billed by the judge's provider | Hermes Agent (open source) |
| AI task drafts (**Draft with AI** on New task), billed by the provider picked for the draft | Form / JSON editing of tasks |
| | All automated tests (offline; the live tests are opt-in) |
| | CI on GitHub Actions (no API calls) |
| | Browsing results and inspecting past trials |

## Prices used

USD per 1 million tokens.

| Model | Input | Output | Cache read | Cache write | Source |
|---|---|---|---|---|---|
| Claude Haiku 5.5 | 0.10 | 0.50 | 0.01 | 0.125 | built-in table |
| Claude Sonnet 5.5 | 2.00 | 10.00 | 0.10 | 2.50 | built-in table |
| Claude Opus 5.5 | 4.00 | 20.00 | 0.20 | 5.00 | built-in table |
| GPT-4.1 Nano (OpenRouter) | 0.10 | 0.40 | 0.03 | 0.10 | OpenRouter's model list |

Claude prices are Anthropic's list prices in `apps/backend/src/providers/pricing.ts`; Haiku's
cache-read price is assumed. OpenRouter models are priced from OpenRouter's published list.
The price is frozen into each run when it starts, so later price changes do not change past
results (D63). Models without a known price (direct OpenAI, custom endpoints) run normally but
show no cost.

## Measured cost per trial

| Model | Suite | Agent cost per trial | Avg input tokens | Avg output tokens | Avg time |
|---|---|---|---|---|---|
| Haiku 5.5 | memory-chain | $0.0003-0.0005 | 8,700-13,400 | 70-350 | 5-7 s |
| Haiku 5.5 | house-style | $0.0005-0.0010 | 10,500-24,600 | 360-960 | 29-32 s |
| Haiku 5.5 | core | $0.0004 | 11,800 | 250 | 31 s |
| GPT-4.1 Nano | core | $0.0005 | 10,100 | 70 | 32 s |
| GPT-4.1 Nano | graded | $0.0012 | 27,800 | 410 | 37 s |
| Sonnet 5.5 | core | $0.0060-0.0064 | 11,700 | 200 | 32 s |
| Sonnet 5.5 | graded | **$0.0165** | 22,400 | 840 | 38 s |

**Why input is so large for short tasks:** every Hermes call sends its own instructions and the
descriptions of the enabled tools, about 10,000 tokens, plus the conversation so far. Most of it
is the same in every call and is served from the provider's prompt cache at a tenth of the
input price, which is why a trial with 20,000+ input tokens can still cost a fraction of a cent.
Harder tasks take more steps, so more tokens: Sonnet costs about 2.7 times as much per trial on
the graded suite as on the core suite.

## Judge cost

About **$0.003-0.004 per graded answer** with Sonnet 5.5 as the judge (the rubric, the answer,
and for some tasks the source text). In the graded experiment, 18 graded answers cost $0.071.
Only tasks with an LLM-judge scorer use it: 3 of 15 in the graded suite, 2 of 12 in the core suite.

## Task draft cost

One draft is one model call, two if the first reply needs a repair. A real draft with Sonnet 5.5
(a CSV task with a test command and a judge rubric) used 3.7k tokens and cost **$0.02**; the form
shows the tokens and cost of every draft. Drafting with Haiku 5.5 costs about a twentieth of that.

## Estimating an experiment

```
trials        = tasks × repetitions × configurations
cost          ≈ Σ (each configuration's trials × its cost per trial)
              + judged answers × judge cost per answer
judged answers = judged tasks × repetitions × configurations
```

**Checked against a real run.** The graded experiment, GPT-4.1 Nano vs Sonnet 5.5 (15 tasks,
3 repetitions, 3 judged tasks):
45 × $0.0012 + 45 × $0.0165 + 18 × $0.0039 = **$0.87**. The run cost $0.87.

**Estimates for other experiments** (not run; per-trial costs taken from the table above):

| Experiment on the graded suite | Estimate |
|---|---|
| Haiku 5.5 vs Sonnet 5.5 (Haiku about $0.0015 per trial on hard tasks) | ≈ $0.88 |
| Haiku vs GPT-4.1 Nano vs Sonnet 5.5 (three configurations) | ≈ $0.97 |
| Sonnet 5.5 vs Opus 5.5 (Opus at twice Sonnet's prices, about $0.033 per trial) | ≈ $2.30 |

The stronger model's trials dominate every estimate.

## Time

| Run | Trials | Duration |
|---|---|---|
| Memory: off vs on | 66 | 3 min |
| Skill: house-style off vs on | 36 | 6 min |
| Haiku vs Sonnet (core) | 72 | 13 min |
| Nano vs Sonnet (core) | 72 | 13 min |
| Graded: Nano vs Sonnet | 90 | 22 min |

Trials take about 30-40 seconds each (memory tasks 5-7 seconds) and run 3 at a time, so a run
takes roughly **trials × 40 s ÷ 3**. Raising `RUNNER_CONCURRENCY` shortens runs but sends more
requests to the providers at once.

## What this project spent

| Category | Cost |
|---|---|
| The five experiments in [EXPERIMENT.md](EXPERIMENT.md) (final runs) | $1.46 |
| Earlier runs kept as evidence (contaminated memory run, judge-flaw model run) | $0.29 |
| Pilots of the benchmark tasks (GPT-4.1 Nano only) | $0.04 |
| A graded run cancelled when the suite changed | $0.04 |
| Live checks outside recorded runs (judge tests, a custom-endpoint smoke test) | ≈ $0.03 |
| **Total** | **≈ $1.85** |

Of this, about $1.75 was Anthropic API usage and about $0.10 OpenRouter. The run-by-run table is
in [EXPERIMENT.md](EXPERIMENT.md#costs).

## Spending less

- Try new tasks with a cheap model first (a one-repetition pilot with Haiku or GPT-4.1 Nano costs
  about $0.02 for 25 tasks) and run the expensive model only when the tasks work.
- Use fewer repetitions while exploring, and three for results you will report.
- Use a cheaper judge, or keep judged tasks to the few that need a judge.
- Re-run an experiment only when something changed: every run is stored and can be re-read.

## Caveats

Costs are computed from the token counts Hermes reports and the prices above, not from the
providers' bills, so they are estimates; see [LIMITS.md](LIMITS.md#2-how-far-to-trust-the-results).
