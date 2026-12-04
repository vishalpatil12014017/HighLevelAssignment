# Step 8 — One command to run it

## Commands
| Command | What it does |
|---|---|
| `npm run dev` | Setup check → database migrations → backend (NestJS watch mode) + frontend (Vite) with `[api]`/`[web]` labelled output → prints the URL (http://localhost:5173). One Ctrl-C stops both. |
| `npm start` | Setup check → build everything → migrations → **one process** serving the API and the built web app on one port (http://localhost:3000). Closest to production. |
| `npm run check` | Only the setup check. |

First run on a new machine:
```bash
cp .env.example .env      # then add at least one API key (e.g. ANTHROPIC_API_KEY) or CUSTOM_BASE_URL
npm install               # also builds the shared package and the Prisma client
npm run dev               # or: npm start
```

## The setup check (`scripts/check-setup.mjs`)
| Check | Level | Fix shown |
|---|---|---|
| Node version matches `engines` (^22.18 or ≥24.11) | **blocks** | the version to install (nvm hint) |
| Dependencies installed (incl. built shared package and Prisma client) | **blocks** | `npm install` |
| Required ports free (`PORT`, and 5173 for dev); probed on loopback and on all interfaces, because the app listens on 127.0.0.1 | **blocks** | stop the other program or set `PORT` in `.env` |
| `.env` present | warns | `cp .env.example .env` |
| At least one model provider set: an API key or `CUSTOM_BASE_URL` (presence only — values are never printed) | warns | which variables to set |
| Hermes installed (`HERMES_BIN` or `~/.local/bin/hermes`) and its version | warns | the official install command |

Missing Hermes or a key only warns: the UI still works (catalog, past runs); starting a run then
fails with a clear message from the run pre-flight check.

## How it works
- `scripts/processes.mjs` starts each long-running process in its **own process group**, prefixes
  its output, and on Ctrl-C (or if one process dies) stops **only the groups it started**.
- The dev script waits for `GET /api/health` before printing the URL.
- In `npm start` mode (`SERVE_UI=1`) the backend serves `apps/frontend/dist`; any GET that is not
  under `/api` and not a file returns `index.html`, so deep links work after a reload.
- `PORT` (default 3000) is read by the backend, the Vite proxy and these scripts alike.

## Problems found and fixed
- `node --test scripts/` treats the folder as a file name on Node 24, so the root `npm test` was
  failing at its last part (hidden by output filtering during development). Fixed with the
  glob `scripts/*.test.mjs`; the real exit code was then checked.

## Verification
- `npm test` exits 0: 80 backend + 7 frontend + 7 shared + 5 script tests.
- `npm run check` on the development machine: all green.
- `PORT=4100 npm run dev`: check, migrations, both servers, page and API through the proxy;
  one Ctrl-C → exit 0, both ports closed, no leftover processes.
- `PORT=4100 npm start`: build, then UI, deep link, assets, API and API 404 from one port;
  Ctrl-C → exit 0, port closed.

## Interview notes
- **Why own scripts instead of Docker or `concurrently`:** no extra tools for the reviewer, and
  the check turns "it doesn't start" into a specific fix.
- **Why blocking vs warning:** block only on what would crash; let the UI run without Hermes or a
  key so results can still be browsed.
- **Why `npm start` as well:** one process and one URL is what a reviewer — or a deployment — wants.
