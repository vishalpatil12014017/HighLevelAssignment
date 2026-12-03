# Step 1 — Hermes spike

## Goal
Before building on Hermes Agent, verify the facts the runner depends on. The public docs
left gaps (per-run isolation, turning memory/skills/tools on and off, structured output),
so each was tested with a small real run.

## Setup
- **Hermes Agent v0.23.6** (stable channel, Python 3.14.9), installed with the official
  script after reading it in full:
  `install.sh --non-interactive --skip-browser --skip-computer-use`.
  It writes `~/.hermes/` (checkout, pinned uv, runtime), the `~/.local/bin/hermes` launcher,
  and one PATH line in `~/.zshrc` and `~/.zprofile`. Telemetry is off by default
  (`telemetry.shared_metrics.enabled: false`, `send: false`).
- **Login borrowing disabled:** Hermes can borrow other local CLI logins when it has none of
  its own (`auth.adopt_external_logins`). Turned off globally and in every trial config, so a
  trial only ever uses the API key the platform gives it.
- **Model:** Anthropic `claude-haiku-5-5`. OpenRouter was tried first but the account had no
  credits (HTTP 402).

## How one trial runs (verified)
```bash
cd <trial-workspace>
HERMES_HOME=<eval-root>/profiles/<trial-id> hermes chat \
  -q "<task prompt>" \
  --provider anthropic -m claude-haiku-5-5 \
  -t "file,terminal" \        # toolsets to enable (optional)
  -s <skill-name> \           # skills to preload (optional)
  --format stream-json --source tool
```
Trial profile `config.yaml`:
```yaml
model:
  provider: anthropic
  default: claude-haiku-5-5
auth:
  adopt_external_logins: false
memory:
  memory_enabled: false        # true for memory-on configs
  user_profile_enabled: false
agent:
  run_budget_seconds: 120      # per-run time limit (the CLI flag is rejected in this mode)
```
The profile's `.env` holds only the API key line for that trial's provider.

## Event format (`--format stream-json`, one JSON object per line)
| type | fields used |
|---|---|
| `system` (subtype `init`) | `model`, `timestamp` |
| `text` | `text` |
| `tool_use` | `name`, `tool_call_id`, `input` |
| `tool_result` | `name`, `tool_call_id`, `output` (string, capped by Hermes) |
| `result` | `session_id`, `exit_code`, `text` (final answer), `tokens` {`input`, `output`, `cache_read`, `cache_write`}, `duration_ms`, `error` (on failure) |

Notes: no cost field (the platform computes cost); `tokens.input` already includes cached
tokens; failures (bad flags, billing, gateway) still end with a `result` event carrying
`exit_code` and `error`, so every outcome can be recorded.

## Experiments
| # | Question | How | Result |
|---|---|---|---|
| E1 | One-shot run with structured output? | "What is 17*23?" | ✅ `391`; init → text → result |
| E2 | Isolated from `~/.hermes` and other runs? | Compare `~/.hermes` before/after | ✅ untouched — ⚠️ a fresh `HERMES_HOME` builds its own runtime: **1.1 GB** |
| E3 | Tool calls visible; files land in the workspace? | "Create hello.txt …" with `-t file,terminal` | ✅ `write_file` tool_use/tool_result; file correct |
| E4 | Does `-t` restrict tools? | Ask for a shell command with `-t file` | ✅ no tool call, answered `NO_TERMINAL` |
| E5 | Memory on/off? | Session 1 stores a codename, session 2 asks for it | ✅ on: saved via `memory` tool, recalled; off: no memory tool, `UNKNOWN` |
| E6 | Skill on/off? | Custom skill appends `[MARKER-7Q]`; loaded with `-s` vs absent | ✅ marker only when loaded |
| E7 | New profile while the gateway runs? | Create profile, run once | ✅ served by the same gateway process, no restart |

## Surprises and what we did
1. **`--run-budget` is rejected** by the gateway-backed CLI → set `agent.run_budget_seconds`
   in the profile config.
2. **1.1 GB per fresh `HERMES_HOME`.** Hermes keeps a Python/Node runtime per *data root*.
   Source (`hermes_constants._hermes_root_of`) shows `HERMES_HOME=<root>/profiles/<name>`
   resolves to `<root>`, so profiles share the root's runtime. A trial profile is ~7 MB.
3. **Gateway process.** `hermes chat` talks to one background gateway per data root, which
   serves all its profiles. A gateway started when only one profile existed "parked" new
   ones until restarted. It exits by itself after about 10 minutes idle
   (`gateway.unmanaged_idle_exit_seconds`, default 600; observed: exited 11 minutes after the
   last run). Setting this value in a trial profile's config had no effect — it is read from
   the eval root's own config.
   → The runner starts and stops the gateway itself.
4. **No sandbox.** With memory off, the agent wrote its own "memory" file, and in the next
   session searched the whole repository with `search_files` and `git` (its workspace was
   inside the repo). No secret was exposed, but it could have been.
   → Trial workspaces live outside the repository; sandboxing is an open question (Step 4).
5. **Memory off ≠ no persistence.** The agent can persist notes through files. Only fresh
   profiles and workspaces per trial guarantee no carry-over.

## Numbers
| Measure | Value |
|---|---|
| Fixed prompt per trial | ~13–15k tokens (all tools) / ~5k tokens (file tools only) |
| Time, trivial task, warm gateway | 2–5 s |
| Time, first run in a new profile | ~20 s (profile setup) |
| Spike total (10 successful runs) | 224,735 input tokens (159,104 cache reads, 65,577 cache writes, 54 uncached) + 2,233 output |
| Spike cost | ≈ $0.01 at list price $0.10 / $0.50 per 1M (cache read 0.1×, cache write 1.25×) |

## What this changes in the design
- D7 revised (one Hermes profile per trial under a shared eval root).
- New: D12 runner owns the gateway lifecycle, D13 workspaces outside the repo,
  D14 cost computed from tokens.

## Interview notes
- **Why a spike first:** the runner is the core of the platform, and the docs did not cover
  isolation or structured output in enough detail. Ten cheap runs (≈ $0.01) removed the
  guesswork before any code depended on it.
- **Isolation is the key property of an eval platform:** trials must not share memory,
  sessions or files, or the comparison is contaminated. Profiles give that cheaply.
- **The security finding is a real limit:** Hermes runs tools with the user's permissions.
  The platform keeps workspaces away from the repo and gives each trial only one key.
