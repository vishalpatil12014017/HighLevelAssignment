# Step 12 — Editing tasks

Tasks could be added from the web app but not changed: fixing a wrong expected answer or a
rubric meant editing YAML by hand. This step adds **Edit** to every task. Decision: D74.

## What was added
| Feature | Where |
|---|---|
| **Edit** button on every task of a suite | `CatalogPage.vue` |
| Edit mode of the task form: filled from the task's files, suite and folder fixed, **Save changes**; Form / JSON switch included | `NewTaskPage.vue` (`editSuite`, `editTask` props), route `/suites/:suite/tasks/:task/edit` |
| `GET /api/suites/:suite/tasks/:task`: the task as saved on disk, with a `version` | `CatalogWriter.taskForEditing` |
| `PUT /api/suites/:suite/tasks/:task`: `{ version, task, fixtures }` replaces the task's files, then syncs | `CatalogWriter.updateTask`, `UpdateTaskSchema` |

## How a save works
1. The URL's suite and task names must be slugs, and the task must be listed in the suite's
   `suite.yaml` (following `from:`); anything else is a 404 before a file is touched.
2. The current files are hashed again. A different hash than the `version` sent means the task
   changed after it was opened: 409, nothing written.
3. The body is checked by the same rules as a new task (fixture sizes, reference files, paths).
   A fixture path that would be written through a symbolic link is refused.
4. `task.yaml` is patched key by key: keys whose value did not change keep their comments. Fixtures
   that were removed are deleted, new and changed ones are written, and anything else in
   `fixtures/` is left alone.
5. The catalog is synced. If the sync reports a problem in this task's files, or fails, the old
   files are written back and the catalog synced again.

Writes, syncs and edit reads share one queue, so a sync never interleaves with a save. The page
is keyed by path, so New task and Edit task never share form state.

## Checked
- Backend: `test/catalog/catalog-writer.e2e.spec.ts` ("editing tasks"). It covers the round trip
  with comments kept, cleared fields, 409 on a stale version, invalid edits leaving files
  untouched, rollback when the sync fails, a 300 KB fixture, `.DS_Store` kept, case-colliding and
  linked paths refused, invalid YAML named, 404 for unknown and unsafe names, and a borrowed task
  edited in its own folder.
- Frontend: `test/forms.spec.ts` ("Edit task"). It covers loading and saving with the version,
  JSON mode with a fixed suite and slug, a 409 shown with the edits kept, and a load error.
- By hand: a time limit changed from 120 to 150 s changed exactly one line of `task.yaml`.
  Changing it back left the file byte-for-byte as before.
