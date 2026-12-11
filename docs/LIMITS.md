# Known limits

What the platform does not do, or does only partly, and what that means for its results. Each
limit says what it means, what is done about it now, and what would fix it. Decision numbers
(D13, D54, ...) refer to [DECISIONS.md](DECISIONS.md).

## 1. Security and isolation

- **No operating-system sandbox.** The agent's file and terminal tools run with your user's
  permissions, so an agent can read or change anything you can.
  - *Now:* each trial works in its own folder outside the repository, gets a filtered
    environment and only the one API key it needs, and the app listens on 127.0.0.1 only
    (D13, D62).
  - *Fix:* run each trial in a container (for example a Docker terminal backend for Hermes).

- **The integrity check detects leaks; it does not prevent them.** It looks in every tool call
  and tool result for known paths (the repository, the catalog, other trials' Hermes profiles)
  and for the app's own address, and excludes a trial that touched them (D54, D67).
  - *Impact:* an agent that builds a path at run time (for example `cat $HOME/...`, or a chain
    of `cd ..`) can reach those files without the exact path appearing, and would not be caught.
  - *Fix:* the container sandbox above, so the files are simply not there.

- **Tasks can run commands on this machine.** A task's `command` scorer runs a shell command
  after each trial, and tasks can be added from the web app. There is no login (assumption A2).
  - *Now:* the app is reachable from this machine only (D62).
  - *Fix:* authentication and roles before the app is shared; run scorers inside the sandbox too.

- **Parallel trials share one Hermes folder.** In the skill experiment, one agent searched it and
  read the skill a parallel trial had loaded; agents also sometimes write files to invented
  paths inside it.
  - *Now:* the integrity check marks such trials invalid and leaves them out of the results.
  - *Fix:* a separate Hermes folder per trial, or the sandbox.

- **Hermes starts a background helper.** On macOS, Hermes launches its gateway through
  `osascript` and `launchd`. The runner stops the gateway before and after each run (D12).

- **Stderr redaction is pattern-based.** Configured provider keys are masked by value, and
  common key shapes by pattern (D73).
  - *Impact:* a secret in an unusual format (a key of another service with no recognisable
    prefix, or a key split across two lines) would be stored in the trial's stderr rows. The
    agent's own output is masked for the configured provider keys only, so another secret the
    agent prints is stored as it is.
  - *Fix:* redact every value of the trial's environment by value, and let a run turn stderr
    storage off.

- **The integrity check does not read stderr.** It reads the agent's tool calls and results
  only, by design (D73).
  - *Impact:* if Hermes itself echoed a protected file to stderr, the trial would not be
    flagged; the text would show in its stderr rows.
  - *Fix:* also look for protected paths in stderr, as a warning rather than an exclusion.

## 2. How far to trust the results

- **Small suites can only detect large differences.** With 15 tasks, the report notes that
  differences smaller than about 43 percentage points are unlikely to be detected. "No
  significant difference" therefore does not mean "the same".
  - *Fix:* more tasks per suite (power grows with the number of tasks, not repetitions).

- **Three repetitions per task.** Enough to see whether a task is passed reliably, but not to
  separate a model's randomness from a task's difficulty in detail.

- **No correction for multiple comparisons.** Each configuration is compared with the baseline
  on its own. That is fine for two or three configurations; with many, some "better" verdicts
  would be chance.
  - *Fix:* a Holm or Bonferroni correction when there are more than three configurations.

- **How the benchmark tasks were selected biases them** (D65):
  - MATH: only problems with a numeric answer and no diagram, so fewer geometry and symbolic
    problems.
  - APPS: only standard-input problems, at most 15 hidden tests each, and only problems whose
    tests two reference solutions pass.
  - The tiers of the tasks written for this project are judgements, checked only against the
    pass rates of two models.

- **Public benchmarks may be in the models' training data**, which can inflate scores. In the
  main experiment both models solved every MATH problem, up to Level 5, so maths did not
  separate them. This matters less when comparing two models on the same tasks.

- **Format-strict tasks can decide a comparison.** Tasks scored on exact wording measure
  instruction-following as much as ability. Two model comparisons on the core suite were decided
  by wording alone (experiments 4 and 5 in [EXPERIMENT.md](EXPERIMENT.md)). The graded suite
  checks results instead, except the writing tasks.

- **The LLM judge is a model, with a model's variance and bias.**
  - Each answer is graded once; a second grading could differ slightly.
  - In the main experiment the judge (Sonnet 5.5) was also one of the compared models, and
    models tend to rate their own style higher. This affects the 3 writing tasks of 15.
  - A judge sees source material only when a task lists it as a reference file (D57).
  - *Fix:* a judge from a third vendor, and grading each answer more than once.

- **Costs are estimates.** They are computed from the token counts Hermes reports, not from
  the providers' bills.
  - Models without a known price (direct OpenAI, custom endpoints, a few OpenRouter models)
    show no cost; the report counts them as unpriced.
  - When OpenRouter publishes no cache price, the input price is used, which can only overstate.
  - Haiku 5.5's cache-read price is assumed (0.1 × the input price).

## 3. Running it

- **One run at a time**, with up to 3 trials in parallel (`RUNNER_CONCURRENCY`), because all
  trials share one Hermes gateway that the runner starts and stops (D29). A second run is
  refused until the first finishes.

- **One machine.** Results are stored in a local SQLite file; there is no scheduling, queue or
  shared server.

- **Stderr is capped per trial** at 200 lines, 1,000 characters a line and 32 KiB (D73).
  - *Impact:* a very chatty trial keeps only its first lines; the last row says how many were
    dropped, and the trial's error still ends with the last 4,000 characters.
  - *Fix:* keep the first and the last lines (a head and a tail), or write full stderr to a file.

- **Tested environment.** Real runs were made with Hermes Agent v0.23.6 on macOS. The test suite
  also runs on Linux in CI; Windows is not tested. A newer Hermes may change command-line flags
  or the events it prints (A3, A4).

- **Providers not all tested live** (D59):
  - Direct OpenAI is covered by tests only; no OpenAI key was available.
  - The custom OpenAI-compatible endpoint was tested live against Anthropic's
    OpenAI-compatible API, not against Ollama or vLLM. Its model list may not load for some
    servers; the model ID can then be typed in.

- **Coding tasks need Python 3** for their hidden tests (the setup check warns when it is
  missing). Regenerating the coding tasks streams the 1.3 GB APPS file once.

## 4. Product

- **Few frontend page tests.** The forms, charts and helpers are tested; the experiment, run and
  trial pages are checked by hand and through the backend tests of the endpoints they call.

- **Experiments created in the web app live only in the database**, not as YAML files (only tasks
  and configurations are written as files). Nothing can be deleted in the web app; items are
  archived when their YAML file is removed.

- **Each run is analysed on its own.** Repetitions from two runs of the same experiment cannot be
  pooled into one report.

## What we would do next

In order of value:

1. A container sandbox per trial: removes the security limits and makes the integrity check a
   second line of defence.
2. A larger graded suite (around 40 tasks), so smaller differences become detectable.
3. A neutral judge, and grading each judged answer twice.
4. Multiple-comparison correction for experiments with more than three configurations.
5. Pooling repetitions across runs of the same experiment.
6. Authentication, before the app is shared with anyone else.
