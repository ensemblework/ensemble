# hub-api

The Fastify + Prisma API behind every Ensemble surface: accounts and spaces, tasks and pages, files, connectors, the Hub assistant, the scheduler, the workspace queue that hands work to coding agents, server-sent events, Ensemble Node's backend and the hosted MCP endpoint (`/mcp`). The desktop app and the CLI run the same code as a local sidecar on PGlite.

Package name `@ensemble/hub-api`. Port 4000 (`HUB_API_PORT`), loopback only unless `HUB_API_HOST` says otherwise.

## Run

```bash
pnpm infra:up && pnpm db:migrate   # from the repo root: Postgres + Redis, then migrations
pnpm dev:api                       # tsx watch src/index.ts (or `pnpm dev` for web, API and agent together)
curl http://127.0.0.1:4000/health  # {"ok":true,"service":"hub-api",...}
```

Configuration is read from the repo root `.env` (then a local `.env`), parsed in `src/config.ts`. `.env.example` at the root lists every variable with comments; [`docs/01` §3](../../docs/01_TECH_STACK_AND_ENVIRONMENT.md#3-local-development-setup) groups them.

## Layout

| Path | What |
|---|---|
| `src/index.ts`, `src/app.ts` | Server entry; `app.ts` builds the HTTP app without listeners, used by tests |
| `src/config.ts` | Environment schema |
| `src/routes/` | REST and SSE routes, one module per area, registered in `app.ts` |
| `src/assistant/` | The Hub assistant: loop, `registry.ts`, `tools/` ([`docs/11`](../../docs/11_HOW_THE_ASSISTANT_WORKS.md), [`docs/34`](../../docs/34_ASSISTANT_ACTIONS.md)) |
| `src/workspace/`, `src/jobs/`, `src/devices/`, `src/remote/` | Agent execution, the scheduler and paired computers ([`docs/05`](../../docs/05_MODULE_TASK_ORCHESTRATOR.md), [`docs/06`](../../docs/06_MODULE_WORKSPACE_AND_SURFACES.md), [`docs/25`](../../docs/25_REMOTE_TASKS_ON_YOUR_COMPUTER.md)) |
| `src/subscriptions/`, `src/cloud/` | The person's own AI plans and coding agents, and cloud runs ([`docs/30`](../../docs/30_ENGINES.md), [`docs/43`](../../docs/43_CLOUD_RUNS.md)) |
| `src/connectors/`, `src/imports/`, `src/files/` | Connected apps, imports and files ([`docs/03`](../../docs/03_MODULE_CONTEXT_ENGINE.md), [`docs/27`](../../docs/27_IMPORTS.md), [`docs/31`](../../docs/31_CONNECTORS_IN_USE.md), [`docs/32`](../../docs/32_FILES.md)) |
| `src/spaces/`, `src/sharing/` | Spaces, and the sharing policy that classes every route ([`docs/28`](../../docs/28_ENSEMBLE_SPACES.md), [`docs/29`](../../docs/29_SHARING.md)) |
| `src/node/` | Ensemble Node's backend ([`docs/35`](../../docs/35_ENSEMBLE_NODE.md)) |
| `src/bridge/` | Context Bridge resolution and briefs ([`docs/CONTEXT_BRIDGE.md`](../../docs/CONTEXT_BRIDGE.md)) |
| `src/drawings/`, `src/diagrams/`, `src/plots/`, `src/pages/` | Ink, diagrams, plots and pages |
| `src/desktop/`, `src/transfer/` | The desktop sidecar, desktop control and moving local data into an account ([`docs/DESKTOP.md`](../../docs/DESKTOP.md)) |
| `src/awake/` | Keep this computer awake while Ensemble's runs are active, in the desktop app's and the CLI's runtime ([`docs/DESKTOP.md` §12](../../docs/DESKTOP.md#12-keep-awake-while-ensemble-works)) |
| `src/lib/` | Auth, Undo, ledger, Redis, SSE, Prisma, secrets, blob store and other shared helpers |
| `src/test/` | HTTP harness on in-memory PGlite, route coverage, temporary folders |
| `prisma/` | `schema.prisma`, `migrations/`, `seed.ts`, `demo-branch.ts` ([`docs/DEMO_DATA.md`](../../docs/DEMO_DATA.md)) |
| `scripts/` | `migrate-deploy.mjs`, `route-inventory.ts`, `test-inventory.ts`, evals and smoke scripts |
| `desktop-helper/` | Per-OS helpers for desktop control ([`docs/25` §11](../../docs/25_REMOTE_TASKS_ON_YOUR_COMPUTER.md#11-desktop-control-on-the-computer)) |

The full folder map is in [`docs/17` §2](../../docs/17_REPOSITORY_STRUCTURE.md#2-applications).

## Test

```bash
pnpm --filter @ensemble/hub-api test:public              # in-memory API suites: no Docker, no model key
pnpm --filter @ensemble/hub-api test                     # test:public, then the unit and e2e list
pnpm --filter @ensemble/hub-api exec tsx --test <file>   # one file
pnpm --filter @ensemble/hub-api route:inventory:check    # the route matrix in scripts/route-inventory.json is current
pnpm --filter @ensemble/hub-api test:inventory:check     # every test file is named in a script
pnpm --filter @ensemble/hub-api test:bridge              # Context Bridge resolution
pnpm --filter @ensemble/hub-api test:mcp-oauth           # hosted MCP OAuth
pnpm --filter @ensemble/hub-api typecheck
```

A new test file goes into `test` or `test:public` in `package.json`. How the harness works: [`docs/01` §9](../../docs/01_TECH_STACK_AND_ENVIRONMENT.md#9-api-regression-tests).

## Rules

- Never `prisma migrate reset`. A schema change is a new folder in `prisma/migrations/`, and it must run on Postgres and PGlite. `pnpm db:migrate` runs `scripts/migrate-deploy.mjs`, which never resets data.
- A new route is owner-only until it is classed in `src/sharing/policy.ts`. Rewrite the inventory with `pnpm --filter @ensemble/hub-api route:inventory` and add its contract to `src/test/route-coverage.ts`.
- After changing Ensemble's skills in the root `skills/`, refresh the pinned texts with `UPDATE_GUIDES_SNAPSHOT=1` (`src/assistant/skills/guides-snapshot.test.ts`) and `UPDATE_NODE_SKILLS_SNAPSHOT=1` (`src/node/skills-snapshot.test.ts`).
