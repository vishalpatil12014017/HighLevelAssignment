# Step 10a — Any model, judge picker, and new configs and tasks from the UI

Added after the experiments, so the platform is not limited to Claude and new evaluations can be
set up without editing YAML by hand. Decisions: D58–D63.

## What was added
| Feature | Where |
|---|---|
| Four providers: Anthropic, **OpenRouter**, OpenAI, **custom OpenAI-compatible endpoint** | `.env` keys; `apps/backend/src/providers/providers.ts` |
| Only providers whose key (or address) is set can be picked | `GET /api/providers` |
| Model suggestions from each provider's own model list, plus free text | `GET /api/providers/:name/models`, `ModelPicker.vue` |
| Agent model suggestions hide models that cannot call tools (with a warning if one is typed in); the judge picker shows all | `ModelPicker.vue` (`require-tools`) |
| **New configuration** form (model, tools, skills, memory, max turns, reasoning, system prompt) | Catalog page → `/configs/new` |
| **New task** form (suite, prompt, time limit, tags, files, scorer cards for all 6 types) | Catalog page → `/tasks/new` |
| **Judge picker** on New experiment, defaulting to `JUDGE_PROVIDER`/`JUDGE_MODEL` | `/experiments/new` |
| **New configuration** link on New experiment: after creating it you return to the experiment form, with what you typed kept and the new configuration ticked | `NewExperimentPage.vue`, `lib/experiment-draft.ts` |
| Server listens on 127.0.0.1 by default (`HOST` to change); the setup check probes loopback too | `main.ts`, `app-config.ts`, `scripts/check-setup.mjs` |

## Setting up providers (`.env`)
```bash
ANTHROPIC_API_KEY=...
OPENROUTER_API_KEY=...        # one key for GPT, Gemini, Llama, Mistral, ... (needs credits, except ":free" models)
OPENAI_API_KEY=...
CUSTOM_BASE_URL=http://127.0.0.1:11434/v1   # e.g. Ollama; any OpenAI-compatible server
CUSTOM_API_KEY=                             # optional; local servers usually need none
JUDGE_PROVIDER=anthropic                    # default judge: anthropic | openrouter | openai | custom
JUDGE_MODEL=claude-sonnet-5-5
```
Restart the app after changing `.env`. A provider that is not set is shown greyed out with the
variable to set.

## How a provider reaches Hermes
| Our name | Hermes `--provider` | Key in the trial profile's `.env` | Notes |
|---|---|---|---|
| `anthropic` | `anthropic` | `ANTHROPIC_API_KEY` | Hermes' Anthropic package is installed once per eval root |
| `openrouter` | `openrouter` | `OPENROUTER_API_KEY` | model IDs look like `openai/gpt-5` |
| `openai` | `openai-api` | `OPENAI_API_KEY` | Hermes calls direct OpenAI `openai-api` |
| `custom` | `evals-custom` | `CUSTOM_API_KEY` (or a placeholder) | defined in the profile's `config.yaml` under `providers:` with `base_url` and `key_env` |

The key is never passed on the command line (Hermes has `--api-key`, but command lines are
visible to other processes, including the agent's own terminal tool).

## Creating things from the UI
- **Configuration:** saved as `configs/<slug>.yaml`; the slug comes from the name
  ("GPT 5 (no tools)" → `gpt-5-no-tools`). An existing name is refused (409).
- **Task:** saved as `tasks/<suite>/<task>/task.yaml` plus `fixtures/`, and appended to
  `suite.yaml` (its comments are kept). Or a new suite is created with the task as its first
  entry. Scorer cards cover `exact`, `regex`, `tool_call`, `file`, `command` and `llm_judge`;
  a judge can be given fixture files as reference.
- Both are validated by the same schemas as hand-written YAML. If the catalog sync still
  rejects the new files, they are deleted again, so a failed request leaves nothing behind.
- The files appear in `git status` and can be committed like any other.

With curl:
```bash
curl -s localhost:3000/api/providers
curl -s localhost:3000/api/providers/openrouter/models
curl -s -X POST localhost:3000/api/configs -H 'content-type: application/json' \
  -d '{"name":"GPT-5","provider":"openrouter","model":"openai/gpt-5","toolsets":["file","terminal"]}'
curl -s -X POST localhost:3000/api/tasks -H 'content-type: application/json' \
  -d '{"newSuite":{"name":"My tasks"},"task":{"name":"Say hi","prompt":"Reply with only: hi","scorers":[{"type":"exact","expected":"hi"}]}}'
```

## Configuration settings
`settings` takes `maxTurns`, `reasoning` and `systemPrompt`, and nothing else: a misspelt key
(`system_prompt`, `max_turns`) is an error instead of a setting that silently does nothing.
- **API:** `POST /api/configs` answers 400 naming the unknown key.
- **Hand-written YAML:** the loader skips the file and logs the error at sync. The configuration
  is then archived (hidden from the catalog), and so is every YAML experiment that lists it,
  until the file is fixed and synced again. Past runs keep their own snapshot and are unaffected.

`systemPrompt` is written to the trial profile as Hermes's `agent.system_prompt`:
- Trimmed; at most 20,000 characters (it is sent with every model call of every trial).
- Must not contain `${`: Hermes replaces `${NAME}` in config values with an environment variable,
  and the profile's `.env` holds the provider key. Rejected rather than escaped.
- DEL, C1 control characters, U+FFFE/U+FFFF and lone surrogates are rejected (YAML cannot read
  them back as written); the same check applies to `model`.
- It is stored in the catalog YAML and in every run snapshot, so it must not hold secrets.
- `hermes config get agent.system_prompt` in a trial profile prints the value but also warns
  "not a recognized config key". That only means the key is not in Hermes's list of defaults
  (its source calls it user-owned); the setting is still used. The opt-in live test in
  `runner.live.spec.ts` checks that it changes the agent's reply.

## Safety
- **Loopback only by default.** A task's `command` scorer runs a shell command on this machine.
  The app has no login (assumption A2), so it now listens on 127.0.0.1 only. Checked with
  `lsof -iTCP:3000 -sTCP:LISTEN`: the only listener is `127.0.0.1:3000`.
- **Paths.** Fixture paths must stay inside the task folder (`..` and absolute paths are
  rejected); fixtures are limited to 1 MB each, 50 per task.
- **Keys** are never returned by the API; `/api/providers` returns only whether each one is set.

## Not yet checked in a real browser
The forms are covered by mount tests (rendered in jsdom, filled in, submitted), but they have
not been looked at in a browser yet; the browser was disconnected during this step. To do with
the screenshots.

## Costs
- **Claude models:** built-in list prices.
- **OpenRouter models:** OpenRouter's published price, read from its model list (429 of 436
  models have one; free models cost $0). The model picker shows it, for example
  `GPT-5 · $1.25 in / $10 out per 1M tokens`.
- **Frozen per run:** the price is stored in the run's snapshot when the run starts, so later
  price changes do not change past results (D63).
- **Direct OpenAI and custom endpoints:** no price, so their trials show no cost and the report
  counts them as unpriced.

## Tests
| Test | What it checks |
|---|---|
| `test/providers/providers.spec.ts` | Model lists (Anthropic headers, custom address without key, cache, HTTP errors); OpenRouter price conversion and lookup order (built-in, then OpenRouter, else unpriced); judge refuses unavailable providers; `/api/providers` never returns a key |
| `test/runner/runner.e2e.spec.ts` | A run freezes the looked-up price into its snapshot and charges the trial at that price |
| `test/runner/runner-units.spec.ts` (judge cost) | Judge priced from the snapshot, the built-in table, or the fallback model that actually graded |
| `test/catalog/catalog-writer.e2e.spec.ts` | Config and task creation, slug from name, 409 on duplicates, suite comments kept, new suite, unsafe paths, missing reference files, nothing written on failure, judge validation on new experiments |
| `test/runner/runner-units.spec.ts` | `openai` → `openai-api`; custom endpoint written as a named provider with `key_env`, no `--api-key` |
| `test/app-config.spec.ts` | `HOST` default, availability rules, custom URL validation |
| `apps/frontend/test/scorer-form.spec.ts` | Every scorer card builds a definition the shared schema accepts; slugs |
| `apps/frontend/test/forms.spec.ts` | The three forms rendered with a mocked API: unavailable providers greyed out, model suggestions with prices, models without tools hidden for agents (and a warning when typed) but shown for the judge, the round trip New experiment → New configuration → back, exact request bodies (new config, new suite + judged task with reference file, task in an existing suite, default and changed judge) |
| `packages/shared/test/catalog.spec.ts` | Slugs; create bodies need exactly one of `suite`/`newSuite`; duplicate and unsafe fixture paths |
| `test/catalog/sample-tasks.spec.ts` | Now checks that the samples are intact rather than exact totals, so tasks and configs added from the UI do not break it |

## Live check (smoke test)
One task ("write 42 into answer.txt, then reply 42"), one trial per config, created through the
new API and deleted afterwards:

| Config | Result |
|---|---|
| OpenRouter, `google/gemma-4-31b-it:free` | error: HTTP 429 from the free model's upstream (rate limit), so OpenRouter was reached |
| OpenRouter, `nvidia/nemotron-3.5-lightning:free` | **passed** (file written, exact answer) |
| Custom endpoint → Anthropic's OpenAI-compatible API, `claude-haiku-5-5` | **passed** |

The custom endpoint's model list does not load against Anthropic's API (it expects its own
auth header), and the form falls back to typing the model ID, as designed. Direct OpenAI is
covered by tests only, because no OpenAI key was available. Cost of the live check: under $0.01.

## Interview notes
- *Why write YAML instead of saving to the database?* One source of truth. Anything created in
  the UI is a reviewable file; the sync is the only path into the database (D16, D58).
- *Why not show every provider?* A model that cannot run would only fail later in pre-flight.
  The UI, the judge and the pre-flight check all use the same availability rule.
- *Why bind to 127.0.0.1?* The UI can now create tasks that run commands on the host.
