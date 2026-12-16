# Feature: AI task drafts and JSON editing

Status: IMPLEMENTED (approved; reviewed; see `docs/steps/11-ai-task-drafts-and-json.md`)

## 1. Goal

Make it faster to author evaluation tasks:

1. **Draft from a plain message.** The user describes a task in their own words; a model of
   their choice drafts a complete task (name, prompt, difficulty, tags, scorers including an
   LLM-judge rubric, and small starting files). The draft fills the New task form. Nothing is
   saved until the user reviews it and clicks **Create task**.
2. **JSON mode.** The New task page gets a **Form / JSON** switch: the whole task can be viewed,
   copied, pasted or edited as JSON, validated by the same schema as the form and the YAML files.

Already available, unchanged: custom tasks and custom LLM-judge rubrics (New task form) and a
per-experiment judge model (New experiment form).

## 2. Decisions (agreed with the developer)

| Question | Decision |
|---|---|
| Which model drafts the task | Picked per draft from the providers whose key is set; defaults to `JUDGE_PROVIDER` / `JUDGE_MODEL` |
| May the draft contain `command` scorers (shell commands run on the host) | Yes, but flagged: listed in a warning, and **Create task** stays disabled until the user ticks "I have read these commands" |
| May the draft contain starting files | Yes: at most 5 text files, 20 KB each |
| Where JSON mode appears | New task page only |

## 3. Contract (frozen before coding)

### `POST /api/tasks/draft`

Request (`DraftTaskRequestSchema`, `packages/shared`):

```json
{ "message": "string, 1..8000 chars", "provider": "anthropic | openrouter | openai | custom", "model": "string" }
```

Response 200 (`TaskDraftResponse`):

```json
{
  "draft": { "task": { /* TaskFile input */ }, "fixtures": [{ "path": "...", "content": "..." }] },
  "notes": ["what the model wants the user to check, e.g. 'Expected answer assumes UTC'"],
  "problems": ["schema problems still present after one repair attempt; empty when valid"],
  "usage": { "inputTokens": 0, "outputTokens": 0, "costUsd": 0.0012 },
  "model": "model that answered"
}
```

Errors: 400 invalid request or provider not available; 415 not sent as `application/json`; 502
the provider failed, refused, timed out (120 s), or returned something that is not JSON or not a
task at all. The body never contains API keys.

`draft` has the same shape as the `task` and `fixtures` fields of `POST /api/tasks`, so the form
and JSON mode can load it directly. Suite choice stays with the user.

## 4. Behaviour

### Backend
- New `authoring` module: `TaskDraftService` + `TaskDraftController`.
- The model is asked for JSON matching a draft schema, described in the system prompt
  (`json_object` mode on OpenAI-compatible providers). Anthropic's structured outputs rejected
  the schema as too complex, so it is not enforced there (D72). The system prompt describes the six scorer types
  and their fields, prefers deterministic scorers where an exact answer exists, and asks for a
  rubric that says what earns full marks and what loses points.
- The reply is validated with `TaskFileSchema` and the fixture rules. If invalid, the service
  sends the problems back once for a repair; anything still invalid is returned in `problems`
  (the form shows them; the user fixes and saves).
- Model output is treated as untrusted data: it is never written to disk, never executed, and
  never sent anywhere except back to the browser.
- The judge clients gain one generic "JSON completion" method; `grade` is rebuilt on top of it
  (behaviour unchanged, existing judge tests must pass).

### Frontend (New task page)
- **Draft with AI** panel at the top: message box, model picker (same component as the judge
  picker), **Draft task** button, spinner, error display, token count and cost of the draft.
- If the form already has content, drafting asks inline (no browser dialog) before replacing it.
- After a draft: an "AI draft — review before saving" note listing the model's notes and any
  `problems`; drafted command scorers are listed in a warning with the acknowledgement checkbox.
- **Form / JSON switch.** JSON shows the full `POST /api/tasks` body (suite or new suite, task,
  fixtures), pretty-printed, with a Copy button. Switching back to the form parses and validates
  the JSON; errors are shown and the switch is refused until fixed. Scorer fields the form does
  not show (e.g. `trim`, `inputMatches`) are kept through the round trip. **Create task** works
  from either mode.

## 5. Acceptance criteria

1. A message such as "Check the agent can count the words in notes.txt" produces a filled form
   with a prompt, at least one required scorer, and the fixture `notes.txt`, without saving.
2. A drafted LLM-judge scorer has a non-empty rubric and threshold.
3. With a drafted command scorer, **Create task** is disabled until the checkbox is ticked.
4. Only providers whose key is set can be chosen; an unavailable provider gets a 400 with the
   variable to set.
5. Invalid model output after one repair attempt is returned with readable `problems`, and the
   form still loads what is usable.
6. Form → JSON → Form round trip loses no field, including ones the form does not display.
7. Invalid JSON (syntax or schema) shows the problem and keeps the user in JSON mode.
8. Creating a task from JSON mode writes the same YAML as from the form.
9. Existing tests pass; new code is covered by offline tests (fake provider responses); a live
   draft test is opt-in under `RUN_LIVE_TESTS=1`.
10. `npm run typecheck && npm test && npm run lint && npm run format:check` pass.

## 6. Tasks

| Task | Scope | Depends on |
|---|---|---|
| T1 | Shared: `DraftTaskRequestSchema`, `TaskDraftResponse`, fixture limits | — |
| T2 | Backend: generic JSON completion on both clients; `grade` uses it | — |
| T3 | Backend: `TaskDraftService`, prompt, repair pass, `POST /api/tasks/draft`, tests | T1, T2 |
| T4 | Frontend: task-form composable, `fromScorer` (inverse of `toScorer`), Form / JSON switch, tests | T1 |
| T5 | Frontend: Draft with AI panel, overwrite confirm, command acknowledgement, tests | T3, T4 |
| T6 | Docs: step 11, DECISIONS D70–D73, README, LIMITS, COSTS | T3, T5 |

## 7. Out of scope
- JSON mode for configurations and experiments, and viewing existing tasks as JSON.
- Editing or deleting existing tasks.
- Running the drafted task automatically to check it.

## 8. Risks
- **Drafted commands run on the host** when the task is used in an experiment. Mitigated by the
  acknowledgement gate and the existing 127.0.0.1-only binding; documented in LIMITS.
- **Wrong expected answers** in drafts would silently fail correct agents. The review note says
  so; the user must check expected answers before saving.
- **Cost:** one draft is a single model call (about $0.001–$0.02); shown after each draft.
