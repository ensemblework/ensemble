# Copilot instructions

Read and follow [AGENTS.md](../AGENTS.md) at the repo root before changing code: it has the repo map, setup, the checks for each area, conventions and the doc that goes with each part of the code. Before editing `apps/<name>` or `packages/<name>`, read that folder's `README.md`. The summary below is for Copilot code review and chat, which may not open linked files.

## The repo

Ensemble is a workspace (tasks, pages, files, meetings, code) with a Hub assistant and coding agents. pnpm monorepo, Node 22+, pnpm 12, TypeScript strict ESM.

- `apps/hub-web`: Next.js 15 Hub (:3000). `apps/hub-api`: Fastify + Prisma API (:4000), also the assistant, scheduler, workspace queue, SSE and Ensemble Node's backend. `apps/agent-runtime`: Python FastAPI model and plot service (:5055).
- `apps/context-bridge`: MCP server for editors. `apps/cli`: the `ensemble` CLI. `apps/desktop`, `apps/quick-capture`: Tauri apps. `apps/landing`, `apps/docs`: static sites.
- `packages/*`: `shared-types` (Zod), `prompts` (model instructions and bundled skills), `block-diagrams`, `drawing`, `skill-library`, `ide-theme`, `brand`.
- `skills/`: Ensemble's own skills. `docs/`: guides, published at docs.ensemblework.com; `docs/README.md` lists every guide. `ROADMAP.md`: the open GitHub issues by area (an index, not a plan).

## Rules to check in every change and review

- **Docs move with the code.** A change to behaviour, a command, a path, an API, an env variable or a setting that a doc describes updates that doc in the same PR (`README.md`, the folder's `README.md`, or `docs/`). The table in `AGENTS.md` says which.
- **No data loss.** Never `prisma migrate reset`. Schema changes are new migrations in `apps/hub-api/prisma/migrations/`, and must run on Postgres and PGlite.
- **Routes.** A new hub-api route is classed in `apps/hub-api/src/sharing/policy.ts` (unclassed means owner-only) and the route inventory is rewritten with `pnpm --filter @ensemble/hub-api route:inventory`.
- **Tests.** Every hub-api test file is named in a package script (`test:inventory:check` fails otherwise). Tests use `node:test`.
- **Generated files** are rebuilt, not hand-edited: `pnpm prompts:build`, `pnpm brand:build`, `pnpm version:sync`.
- **UI text** has no em dashes and no `--`. Notices (toasts) only for failures, Undo and results the screen does not show. Agents are drawn with `AgentIcon`, never a robot icon.
- **Secrets.** Nothing from `.env`, `.ensemble/` or `private/` is committed; operator values stay out of `docs/`.

## Checks

```bash
pnpm typecheck
pnpm --filter @ensemble/hub-api test:public
pnpm --filter @ensemble/hub-web test
pnpm --filter @ensemble/docs build && pnpm --filter @ensemble/docs test
```

The full list per area is in `AGENTS.md`.
