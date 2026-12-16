# Step 11 — AI task drafts and JSON editing

Writing a good task takes time: a precise prompt, starting files, an expected answer that is
actually right, and a rubric that says what earns marks. This step lets a model draft all of it
from a plain description, and lets tasks be pasted or edited as JSON. Spec:
`docs/features/ai-task-drafts/FEATURE_SPEC.md`. Decisions: D70–D73.

## What was added
| Feature | Where |
|---|---|
| **Draft with AI**: a description and a model in, a complete task out (name, prompt, difficulty, tags, scorers with a judge rubric, up to 5 starting files) | New task page; `POST /api/tasks/draft` |
| Model picked per draft from the providers whose key is set, defaulting to the judge model | `ModelPicker.vue`, `JUDGE_PROVIDER` / `JUDGE_MODEL` |
| Review banner: the model's notes (assumptions, what to check), remaining problems, tokens and cost | `NewTaskPage.vue` |
| Drafted shell commands listed in a warning; **Create task** stays disabled until they are acknowledged, and editing a command needs a new acknowledgement | `NewTaskPage.vue` (D71) |
| Asks before a draft replaces a task already in the form; the form is locked while a draft is on its way | `NewTaskPage.vue` |
| **Form / JSON** switch: the whole `POST /api/tasks` body, editable, with Copy; validated with the shared schema; fields the form does not show are kept | `NewTaskPage.vue`, `lib/task-form.ts`, `lib/scorer-form.ts` (`fromScorer`) |
| One model client for grades and drafts (`completeJson`) | `apps/backend/src/scoring/judge/` |

## How a draft is made
1. The description goes to the model inside `<request>` tags, as data. The system prompt explains
   the six scorer types, prefers exact checks where an answer can be checked exactly, asks for a
   concrete rubric, and says hidden tests belong inside the command (the agent can read every
   starting file).
2. The reply is read as JSON (a code fence or a sentence around it is tolerated), mapped onto the
   task schema, and checked by the same rules as `POST /api/tasks`, plus three draft rules: an
   exact answer may not be empty, judge reference files must be starting files, and starting files
   are limited to 5 × 20,000 characters with safe paths.
3. If anything fails, the problems go back to the model once. What is still wrong is returned in
   `problems` and shown in the form; a reply that is not a task at all is a 502.
4. Nothing is written or run. The draft only fills the form.

```bash
curl -s -X POST localhost:3000/api/tasks/draft -H 'content-type: application/json' \
  -d '{"message":"Ask for the number of words in a short text file","provider":"anthropic","model":"claude-sonnet-5-5"}'
```
The endpoint accepts only `application/json` (415 otherwise), so a plain HTML form on another
web page cannot spend API credits through it.

## How it was tested
- **Backend (offline):** valid reply → draft accepted by `CreateTaskSchema`; the request is sent
  as data with the format instruction; one repair with the problems, usage added up; problems
  still returned after the repair; 502 on a reply of the wrong shape and on provider errors; 400
  for unknown or unset providers; fixture rules; each scorer type keeps only its own fields; the
  judge's requests and error wording are unchanged; 415 for a form-encoded request.
- **Frontend:** `fromScorer` is the inverse of `toScorer` for all six types (hidden fields
  included); form → JSON → form round trip; invalid JSON stays in JSON mode; saving from JSON;
  a draft fills the form and saves nothing; replace confirmation; the command acknowledgement,
  including a command changed after ticking, in the form and in JSON; the form locked while
  drafting; draft errors and remaining problems.
- **Live (opt-in, `RUN_LIVE_TESTS=1`):** one real draft must pass validation with a starting file
  and a required scorer. The first live run found that Anthropic's structured outputs reject the
  draft schema as "Schema is too complex"; the format is now described in the prompt (D72).
- **In the browser:** a real draft with Sonnet 5.5 (3.7k tokens, $0.02) produced a CSV of orders,
  a prompt asking for `totals.json`, a hidden-test command with the expected totals, and a judge
  rubric with point deductions; the command warning blocked **Create task** until ticked. JSON
  mode showed the same task.
  The browser also showed that the command field was a one-line input, which hides the line
  breaks of multi-line commands (heredoc tests) and drops them when edited; it is now a
  multi-line box. Screenshots: `docs/images/ai-draft-from-query.png`, `task-with-dataset.png`,
  `judge-rubric-and-command-review.png`, `task-as-json.png` (shown in the README).

## Design notes
- *Why fill the form instead of saving?* A wrong expected answer silently punishes correct agents
  in every experiment; a person has to read it. The form is also the one path into the catalog.
- *Why an acknowledgement for commands only?* They are the only part of a task that acts on this
  machine. Everything else is data the platform interprets.
- *Why describe the format instead of enforcing it?* The provider rejected the schema; validation
  plus one repair gave valid drafts in practice, and keeps every provider on the same path.
