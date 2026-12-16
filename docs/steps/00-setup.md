# Step 0 — Repository setup

## What was done
- Root `package.json` with npm workspaces (`apps/*`, `packages/*`).
- `.gitignore` covering dependencies, build output, secrets, the SQLite database,
  runtime data and OS/editor files.
- `.env.example` listing the required environment variables.
- `.nvmrc` pinning Node 24.
- Planning docs: `docs/PLAN.md`, `docs/DECISIONS.md`.

## Why
- **Workspaces:** one install for the whole repo; backend and frontend can share
  types from `packages/shared` (see D5 in DECISIONS.md).
- **`.env` ignored, `.env.example` committed:** secrets (the OpenRouter key) never
  reach Git, while anyone cloning it still sees exactly which variables to set.
- **Database and `.data/` ignored:** run results are local state, not source code.
- **`engines` + `.nvmrc`:** fail fast on an unsupported Node version instead of
  hitting confusing build errors later.

## How to verify
- `git status` shows no `.env`, `node_modules` or `*.db` files.
- `node -v` is 20.19 or newer.

## Design notes
- The repo is set up so a secret can't be committed by accident: the ignore rules
  come before any code exists.
- Workspaces are empty at this point; each app is added in its own step so the
  history shows how the system was built up.
