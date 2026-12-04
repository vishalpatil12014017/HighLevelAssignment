# Step 6 — Vue 3 frontend

## What was built
`apps/frontend`: Vue 3 + TypeScript + Vite, Tailwind CSS v4 with shadcn-vue components,
TanStack Query for data, vue-router. In development Vite serves the app on :5173 and forwards
`/api` to the NestJS backend.

| Page | What it answers |
|---|---|
| **Experiments** (`/`) | What can I compare? Suite, configs (A = baseline), last run; start a run |
| **New experiment** | Pick a suite and ≥ 2 configs (pick order = A, B, …), repetitions, profile scope |
| **Experiment** | Its configs, setup, tasks, and every run |
| **Run** (`/runs/:id`) | Live progress, then the report: verdict, pass-rate difference with its 95% CI on a scale, p-value and power notes, per-config bars and table (pass rate, interval, score, errors, time, cost), per-task table with differing tasks first, and every trial |
| **Trial inspector** (`/trials/:id`) | *Why* it passed or failed (the failed checks' reasons up front), every check with its reason and details, the full event timeline (tool calls paired with their results), the final answer, and the task exactly as it was run |
| **Tasks & configs** | The YAML catalog as imported; re-sync button with per-file errors |

## Live updates (server-sent events)
- Backend: `GET /api/runs/:id/stream` (NestJS `@Sse`). An in-process publisher
  (`RunEventsService`) emits a small notice when a run changes status, a trial changes status,
  or a trial records a Hermes event. A heartbeat every 15 s keeps proxies from closing the
  connection; the stream ends when the run finishes (or immediately for a finished run).
- Frontend: `useRunStream` opens an `EventSource` and **invalidates** the affected TanStack Query
  caches (run-level refreshes are batched to one per 750 ms). The REST endpoints stay the single
  source of data; the stream only says *what changed*.

## Charts
Two small hand-made SVG components, built by a documented data-visualisation method:
- **CiScale** — the difference (candidate − baseline) and its 95% CI on a −100…+100 point axis
  with an emphasised zero line. If the interval does not cross zero, the difference is real.
- **PassRateBars** — pass rate per config with Wilson intervals; every bar is labelled with its value.
- Series colors come from a palette **validated by script** (colorblind-safe adjacent pairs and
  a normal-vision floor, in light and dark mode). Light-mode contrast for three slots is below
  3:1, so values are always labelled directly and a table view is shown next to every chart.
- Identity never relies on color alone: configs carry their letter (A, B…); statuses and verdicts
  carry an icon and a word. Charts have `aria-label` summaries and native hover tooltips.
- Dark mode uses its own validated color steps, not an automatic inversion.

## Problems found and fixed
1. **npm did not record the first runtime dependencies** of the new workspace (same quirk as
   Step 3) — re-installed with `--save-prod`.
2. **shadcn-vue CLI dependencies:** the components import shadcn's `cn` package (a drop-in for
   clsx + tailwind-merge, maintained by shadcn) and `@lucide/vue`; the CLI did not install
   `class-variance-authority`, which six components need — added. `src/lib/utils.ts` re-exports `cn`.
3. **`vue-demi` install script denied** — its default build already targets Vue 3.
4. **Port 3000 was taken by another app on the development machine**, so the first smoke check
   reached that app through the proxy. The default stays 3000; `PORT` in `.env` moves the backend
   and the Vite proxy together (the proxy now reads the same setting).

## Verification
- Type-check clean for all workspaces (and verified that vue-tsc does catch a deliberate error).
- Tests: 80 backend (incl. the live-progress stream), 7 frontend (formatting, both charts'
  accessibility text and geometry), 7 shared. Production build OK.
- Smoke check: app served; API, experiments and suites reached through the Vite proxy; the
  event stream works through the proxy; deep links return the app.

## Interview notes
- **Why SSE as a signal, not as the data:** one source of truth (REST), simple reconnects, and
  the UI is correct even if an event is missed.
- **Why the run page leads with the verdict, then the evidence:** the question is "is B better
  and how sure are we" — the answer first, then the interval, the per-task breakdown, and finally
  each trial's reasons.
- **Why hand-made SVG:** two simple visuals; a chart library would be a large dependency for little.
