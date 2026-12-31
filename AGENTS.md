# Instructions for coding agents

This file is for every agent that works in this repo: Claude Code, OpenAI Codex, GitHub Copilot, Cursor and anything else. `CLAUDE.md` imports it and `.github/copilot-instructions.md` summarises it. Read it before you change anything.

**Two rules before all others.** Docs move with the code: a change that makes a doc wrong updates that doc in the same PR ([below](#docs-move-with-the-code)). And never drop data: no `prisma migrate reset`, schema changes are new migrations ([Guardrails](#guardrails)).

## Start here

1. Read [What Ensemble is](#what-ensemble-is) and the [repo map](#repo-map) below.
2. Open the README of the app or package you will change (`apps/<name>/README.md`, `packages/<name>/README.md`). Each says what it owns, how to run and test it, and which guide in `docs/` describes it.
3. Open that guide. Guides put the product behaviour first and the implementation (files, routes, tables) under **In the code**.
4. Make the change, run the [checks for that area](#checks), and update the docs the [table](#where-a-change-usually-needs-a-doc-update) names.

Shortcuts: [`docs/README.md`](docs/README.md) lists every guide with a line on what it covers; [`docs/17_REPOSITORY_STRUCTURE.md`](docs/17_REPOSITORY_STRUCTURE.md) maps changes to folders; [`docs/00_PROJECT_OVERVIEW.md`](docs/00_PROJECT_OVERVIEW.md) says what works today and holds the domain model; [`ROADMAP.md`](ROADMAP.md) lists the open issues by area.

## What Ensemble is

A workspace for tasks, pages, projects, people, files, meetings and code, with a Hub assistant that acts in it and coding agents (Claude Code, Codex, Copilot, Cursor and others, on the person's own sign-in) that take assigned work. The same account is reached from the web Hub, the desktop app, the `ensemble` CLI, editors through MCP (the Context Bridge) and Ensemble Node, a separate website for AI teammates whose backend lives here.

```text
hub-web (Next.js, :3000) ──/api──▶ hub-api (Fastify + Prisma, :4000) ──▶ Postgres 16 + pgvector, Redis 7
                                     │  assistant, scheduler, workspace queue, SSE, node backend, /mcp
                                     ├──▶ agent-runtime (Python FastAPI, :5055): model providers, plot export
                                     └──▶ paired computers: the CLI or desktop runtime runs agents, Code, terminal
context-bridge (MCP, stdio or HTTP) ──▶ hub-api        desktop app = static Hub + hub-api sidecar on PGlite
```

Words the code uses:

| Word | Meaning |
|---|---|
| Space | A separate workspace. Stored as an extra `User` row with `ownerId`; a request's `userId` is the open space, `accountId` the signed-in person ([28](docs/28_ENSEMBLE_SPACES.md)) |
| Task, page, board | Work items and their documents (`Task`, `TaskPage`, `PageBoard`); pages use a TipTap schema shared in `packages/shared-types/src/page-schema.json` |
| Module | An optional feature a space switches on: `code`, `workspace`, `runs`, `metrics`, `skills`, `diagrams`, `plots`, `drawings` (`packages/shared-types/src/modules.ts`); routes are gated in `src/lib/module-gate.ts` |
| Assistant | The Hub's chat that proposes writes; the person applies them and can undo ([11](docs/11_HOW_THE_ASSISTANT_WORKS.md)) |
| Job, run | Assigned agent work (`WorkspaceJob`) and each attempt (`Run`, `RunStep`) with its evidence ([05](docs/05_MODULE_TASK_ORCHESTRATOR.md), [06](docs/06_MODULE_WORKSPACE_AND_SURFACES.md)) |
| Engine | An external coding agent Ensemble drives (Claude Code, Codex, Copilot, Cursor, OpenCode and others) ([30](docs/30_ENGINES.md)) |
| Paired computer, device | A computer running the CLI or desktop runtime that claims work for the account ([25](docs/25_REMOTE_TASKS_ON_YOUR_COMPUTER.md)) |
| Needs me | Every question and approval waiting on the person, from the assistant, agents and nodes |
| Skill | Instructions an agent loads: Ensemble's own in `skills/`, the person's, and library skills ([04](docs/04_MODULE_SKILL_FORGE.md)) |
| Connector | A connected app (Google, Microsoft, GitHub, Slack, remote MCP servers…) ([03](docs/03_MODULE_CONTEXT_ENGINE.md), [31](docs/31_CONNECTORS_IN_USE.md)) |
| Node | An AI teammate in Ensemble Node; backend in `apps/hub-api/src/node` ([35](docs/35_ENSEMBLE_NODE.md)) |
| Context Bridge | The MCP server editors and agents use to read Ensemble ([CONTEXT_BRIDGE](docs/CONTEXT_BRIDGE.md)) |

## Repo map

| Path | What | README |
|---|---|---|
| `apps/hub-web` | Next.js 15 Hub UI (App Router; one folder per page in `app/(hub)`) | [apps/hub-web](apps/hub-web/README.md) |
| `apps/node-web` | Ensemble Node's website (Next.js 15), also drawn natively in the Hub's Nodes tab (beta, `native/`) | [apps/node-web](apps/node-web/README.md) |
| `apps/hub-api` | Fastify + Prisma API: data, assistant, scheduler, workspace queue, SSE, Ensemble Node's backend, hosted `/mcp` | [apps/hub-api](apps/hub-api/README.md) |
| `apps/agent-runtime` | Python FastAPI service that holds model keys and calls providers; plot export (port 5055) | [apps/agent-runtime](apps/agent-runtime/README.md) |
| `apps/context-bridge` | MCP server for editors and agents (stdio and loopback HTTP) | [apps/context-bridge](apps/context-bridge/README.md) |
| `apps/cli` | The `ensemble` CLI (npm name `ensemblework`): terminal UI, runner, `ensemble mcp` | [apps/cli](apps/cli/README.md) |
| `apps/desktop` | Tauri 2 desktop app: static Hub export plus a local hub-api sidecar on PGlite | [apps/desktop](apps/desktop/README.md) |
| `apps/quick-capture` | Tauri tray app with a global shortcut; built with cargo, not a pnpm package | [apps/quick-capture](apps/quick-capture/README.md) |
| `apps/landing` | Static site for ensemblework.com (port 3100) | [apps/landing](apps/landing/README.md) |
| `apps/docs` | Static public documentation built from `docs/` for docs.ensemblework.com | [apps/docs](apps/docs/README.md) |
| `packages/shared-types` | Zod domain types and shared logic used by web, API, CLI and desktop | [README](packages/shared-types/README.md) |
| `packages/prompts` | The models' instructions as Markdown sections, the bundled skills, `assemble()` | [README](packages/prompts/README.md) |
| `packages/block-diagrams` | Diagram DSL: parse, layout, SVG, Mermaid | [README](packages/block-diagrams/README.md) |
| `packages/drawing` | Stored drawing elements: types, validation, merge, anchors | [README](packages/drawing/README.md) |
| `packages/skill-library` | Curated skills catalog, finder, reading skills from GitHub, local copies | [README](packages/skill-library/README.md) |
| `packages/ide-theme` | VS Code theme conversion and built-in Code-tab themes | [README](packages/ide-theme/README.md) |
| `packages/brand` | Artwork, motion, icons and CLI identity | [README](packages/brand/README.md) |
| `packages/node-document-viewers` | The Hub's Word, PDF and PowerPoint viewers in Ensemble Node's tokens (`apps/node-web/scripts/sync-document-viewers.mjs`) | |
| `skills/` | Ensemble's own skills, the one source of their text: `<name>/SKILL.md` and `references/`, each with `metadata.audience` (`node`, `assistant`, `agent`); the Hub assistant's guides are `ensemble/references/`; built by `packages/prompts` into the API's module and each release's `share/skills` ([`docs/04` §2.1](docs/04_MODULE_SKILL_FORGE.md#21-ensembles-bundled-skills)) | |
| `docs/` | Guides, published at docs.ensemblework.com; index in [`docs/README.md`](docs/README.md) | |
| `scripts/` | Dev, build, packaging, release and measurement scripts ([`docs/17` §3](docs/17_REPOSITORY_STRUCTURE.md#3-scripts)) | |
| `infra/` | Local `docker-compose.yml` (Postgres + Redis) and `deploy/` for the home server and a VM | |
| `packaging/` | CLI release metadata: Homebrew, Scoop, winget, nfpm, AUR | |
| `eval/node` | Ensemble Node task suite, harness and results ([`docs/42`](docs/42_NODE_EVALS.md)) | [README](eval/node/README.md) |
| `design/` | Generated brand assets (`pnpm brand:build`) | [README](design/README.md) |
| `market-research/` | Research notes, not product docs | [README](market-research/README.md) |
| `.agents/skills` | UI/UX skills for coding agents working on this repository, not product skills; sources in `skills-lock.json`, refresh with `npx skills update` | |
| `.mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json` | Connect Claude Code, Cursor and VS Code to a local Context Bridge (`pnpm bridge:build` first; set `ENSEMBLE_BRIDGE_TOKEN`) | |

Related repositories: `ensemblework/ensemble-node` (the Ensemble Node website until its Vercel projects build from `apps/node-web` here; new work goes in `apps/node-web`), `ensemblework/ensemble-integrations` (MCP client plugins), `ensemblework/homebrew-tap` and `ensemblework/scoop-bucket` (CLI packages, written by `cli-release.yml`).

## Commands

### Setup

```bash
cp .env.example .env
pnpm install
docker volume create ensemble_pg
pnpm infra:up          # Postgres 16 + pgvector, Redis 7 (Docker)
pnpm db:migrate        # prisma migrate deploy; never resets data
pnpm dev               # web :3000, API :4000, agent :5055
pnpm run doctor        # checks Node, pnpm, Python, Docker, .env
```

Needs Node 22+, pnpm 12 (the repo pins `pnpm@12.6.0`), Docker with Compose and Python 3.11+. Ports, health checks and fixes for common start-up errors are in the [README](README.md#run-locally).

### Checks

Run the checks for the area you changed:

```bash
pnpm typecheck                                  # every TS package
pnpm --filter @ensemble/hub-api test
pnpm --filter @ensemble/hub-api test:public        # in-memory API auth/isolation/signup/safety suites
pnpm --filter @ensemble/hub-api route:inventory:check
pnpm --filter @ensemble/hub-api test:inventory:check    # every hub-api test file is in a package script
pnpm --filter @ensemble/hub-web test
pnpm --filter @ensemble/landing build             # landing page (static export to apps/landing/out)
pnpm --filter @ensemble/docs build                # public docs (static export to apps/docs/out); run after any docs/ change
pnpm --filter @ensemble/docs test                 # docs links, headings, extracts; reads apps/docs/out, so build first
pnpm --filter @ensemble/shared-types test
pnpm --filter @ensemble/prompts test              # instruction sections: assemble, budgets, generated module up to date
pnpm --filter @ensemble/block-diagrams test       # also parses every diagram example in docs/21, docs/22 and skills/diagrams
pnpm --filter @ensemble/drawing test
pnpm --filter @ensemble/skill-library test
pnpm --filter @ensemble/ide-theme test
pnpm bridge:verify                              # context bridge
pnpm --filter ensemblework test                 # CLI (builds dist/ensemble.mjs first)
pnpm --filter @ensemble/brand test
pnpm prompts:check && pnpm brand:check             # generated prompt modules and brand assets are current
node --test packaging/render.test.mjs           # CLI release metadata
cd apps/agent-runtime && .venv/bin/python -m pytest tests   # install pytest into .venv first
```

### Branches, deploys and Vercel's upload limit

Changes go to `main`: work on a feature branch and open a PR to `main`. The PR runs `ci.yml`'s fast checks; the slower suites are paused until development stabilizes ([`docs/37_PAUSED_CHECKS.md`](docs/37_PAUSED_CHECKS.md)), so run the local checks below for the area you changed, and `full-checks` by hand before a risky change. Merging deploys production: `deploy.yml` advances `production`, the API server pulls it, and the Hub and landing page are published on Vercel when something they are built from changed ([`docs/01` §8](docs/01_TECH_STACK_AND_ENVIRONMENT.md#8-ci-and-deploys)).

The testing environment (`testing`, `testing-live`, the test site, the testing API and the `ensemble-test` CLI) is paused at the last commit synced from `main`. Use it only when the user asks for a test round: fast-forward `testing` to `main` first, as [`docs/36_WEB_TESTING.md`](docs/36_WEB_TESTING.md) describes, and read that guide before changing deployment behaviour.

The Hub, landing page, test site and Ensemble Node sites share one Vercel account on the free plan: 5,000 file uploads a day across all of them, and one website publish uploads hundreds of files. Past the limit every publish fails with `api-upload-free` until the 24-hour window frees up. To stay under it:

- Batch website changes (`apps/hub-web`, `apps/landing` and the packages they use) into fewer merges on busy days. Merges that leave the sites alone upload nothing.
- Don't dispatch `deploy.yml` or `test-web.yml` by hand, or re-run publish jobs, without need: a manual run always publishes.
- A publish that fails with `api-upload-free` is the account's quota, not the code. Wait for the window, then re-run only the failed jobs (`gh run rerun <run id> --failed`).

A release bumps `release.json`, runs `pnpm version:sync` and merges both in one PR to `main`; then the tags `cli-v<version>` and `desktop-v<version>` on the merge commit publish the CLI and the desktop app. Never push `production` or `testing-live` by hand: their workflows advance them after checks. Never copy production users, sessions or connected-app credentials into testing. Keep operator values and runbooks in `private/`, not public docs.

## Conventions

- TypeScript is strict ESM (`"module": "NodeNext"`): relative imports end in `.js` even from `.ts` files. Wire shapes are Zod schemas in `packages/shared-types`; use them on both sides rather than redeclaring a type.
- Tests use `node:test` (run through `tsx` in hub-api and hub-web). There is no repository-wide ESLint, Prettier, ruff or mypy gate: match the style of the file you edit.
- API tests run on in-memory PGlite with the checked-in migrations, through `apps/hub-api/src/test/http.ts`; no Docker or model key is needed ([`docs/01` §9](docs/01_TECH_STACK_AND_ENVIRONMENT.md#9-api-regression-tests)).
- Writes go through the owning service's transaction, authorization, ledger and Undo paths, never straight to Prisma from a route.
- Content is scoped by the open space's `userId`. A guest in a shared space reaches only what `src/sharing/policy.ts` allows.

## Common changes

| To | Do |
|---|---|
| Add or change an API route | Put it in `apps/hub-api/src/routes/<area>.ts` (registered in `src/app.ts`). Class it in `src/sharing/policy.ts`, or it stays owner-only. Run `pnpm --filter @ensemble/hub-api route:inventory` to rewrite `scripts/route-inventory.json`, and add its contract to `src/test/route-coverage.ts`. Update the API table in [`docs/02`](docs/02_MODULE_INTERACTION_HUB_UI.md) |
| Change the database | Edit `apps/hub-api/prisma/schema.prisma` and add a new folder under `apps/hub-api/prisma/migrations/` named `<YYYYMMDDHHMMSS>_<what>` with its `migration.sql`. It must run on Postgres and on PGlite, and must keep the account-lifetime foreign keys ([`docs/00` §7](docs/00_PROJECT_OVERVIEW.md#7-core-domain-model-shared-across-modules)). Apply with `pnpm db:migrate` |
| Add a test file | Name it in its package's `test` script (in hub-api, `test:public` holds the in-memory API tests). hub-api's `test:inventory:check` fails on a file no script runs; elsewhere, for example `shared-types`, an unlisted file just never runs |
| Change what a model is told | Edit `packages/prompts/sections/` and run `pnpm prompts:build`; `pnpm prompts:check` catches a stale build ([`packages/prompts`](packages/prompts/README.md)) |
| Change one of Ensemble's skills | Edit `skills/<name>/`, run `pnpm prompts:build`, then refresh the pinned texts: `UPDATE_GUIDES_SNAPSHOT=1` for `src/assistant/skills/guides-snapshot.test.ts` and `UPDATE_NODE_SKILLS_SNAPSHOT=1` for `src/node/skills-snapshot.test.ts` (both in `apps/hub-api`) |
| Add an assistant tool | `apps/hub-api/src/assistant/tools/` and the registry in `src/assistant/registry.ts`; [`docs/11`](docs/11_HOW_THE_ASSISTANT_WORKS.md) and [`docs/34`](docs/34_ASSISTANT_ACTIONS.md) |
| Add a Hub page | A folder in `apps/hub-web/app/(hub)/`, its components in `components/<surface>/`, API calls in `lib/`; add it to [`docs/02`](docs/02_MODULE_INTERACTION_HUB_UI.md) |
| Change brand artwork | `packages/brand`, then `pnpm brand:build` ([`docs/BRAND.md`](docs/BRAND.md)) |
| Bump the version | Change `release.json`, run `pnpm version:sync`, commit the derived files together |

## Docs move with the code

The docs in `docs/`, the root `README.md`, each app's and package's `README.md` and this file describe what the code does. They are only useful while they are true.

**If your change affects behaviour, a command, a file path, an API, an env variable, a setting, or a limitation that a doc describes, update that doc in the same change.** Not in a follow-up PR, and not "later". A PR that changes behaviour and leaves a doc saying the old thing is not finished.

Before you finish:

1. Search the docs for the names you touched: `rg -n "<route|script|env var|file name>" -g "*.md" .`.
2. Fix every statement that is now wrong. Delete statements about things that no longer exist rather than leaving them with a caveat.
3. If you added something a reader would look for (a page, a route, a script, an env variable, a package), add it where the table below says.
4. If the change alters what works today, update the capability tables in [`docs/00_PROJECT_OVERVIEW.md`](docs/00_PROJECT_OVERVIEW.md).
5. Mention the doc changes in your PR description. If you checked and no doc needed to change, say so.

### Where a change usually needs a doc update

| You changed | Update |
|---|---|
| Root `package.json` scripts, `scripts/dev.mjs`, `scripts/doctor.sh`, `scripts/agent-dev.sh`, ports, `.env.example` | `README.md`, [`docs/01`](docs/01_TECH_STACK_AND_ENVIRONMENT.md) |
| A new app, package, or top-level folder | `README.md` (Layout), the [repo map](#repo-map) here, [`docs/17`](docs/17_REPOSITORY_STRUCTURE.md), [`docs/README.md`](docs/README.md) if it has a doc, and a `README.md` in the new folder |
| An app's or package's scripts, layout, entry points or env variables | That folder's `README.md` |
| A PR that closes or opens an issue `ROADMAP.md` lists | [`ROADMAP.md`](ROADMAP.md) |
| Hub pages and components (`apps/hub-web/app`, `components`) | [`docs/02`](docs/02_MODULE_INTERACTION_HUB_UI.md), `docs/00` |
| Landing page (`apps/landing`) | `README.md` (Layout), [`docs/17`](docs/17_REPOSITORY_STRUCTURE.md), `docs/00` |
| Public documentation (`apps/docs`, the `ensemble_docs` bridge tool) | [`docs/40`](docs/40_PUBLIC_DOCUMENTATION.md), `docs/CONTEXT_BRIDGE.md`, `docs/26` §5; `README.md` (Layout), `docs/17`, `docs/README.md` |
| CI and deploy workflows (`.github/workflows`, `.github/actions`, `infra/deploy/autodeploy.sh`, `infra/deploy/home`) | [`docs/01` §8](docs/01_TECH_STACK_AND_ENVIRONMENT.md#8-ci-and-deploys), `README.md` (CI and deploys) |
| Web testing branch, testing deploys (`infra/deploy/testing`, `.github/workflows/test-web.yml`) | [`docs/36`](docs/36_WEB_TESTING.md), [`docs/01` §8](docs/01_TECH_STACK_AND_ENVIRONMENT.md#8-ci-and-deploys), `README.md` (CI and deploys) |
| API routes (`apps/hub-api/src/routes`) | The API tables in [`docs/02`](docs/02_MODULE_INTERACTION_HUB_UI.md), plus the module doc for that area |
| The Hub assistant (`apps/hub-api/src/assistant`, `components/assistant`, its guides in `skills/ensemble/references`) | [`docs/11`](docs/11_HOW_THE_ASSISTANT_WORKS.md) |
| Instructions the models get (`packages/prompts`: the constitution, node and assistant sections, `assemble`) | [`packages/prompts/README.md`](packages/prompts/README.md), [`docs/11`](docs/11_HOW_THE_ASSISTANT_WORKS.md) for the assistant, [`docs/35` §5.5](docs/35_ENSEMBLE_NODE.md) for nodes |
| Connectors, triage, sync, remote MCP connections (`apps/hub-api/src/connectors`, `routes/connectors.ts`, `routes/mcp-connections.ts`, `packages/shared-types/src/connectors.ts`) | [`docs/03`](docs/03_MODULE_CONTEXT_ENGINE.md), the connector table in [`docs/31`](docs/31_CONNECTORS_IN_USE.md), the connector store in [`docs/02` §3.9](docs/02_MODULE_INTERACTION_HUB_UI.md) |
| Ensemble spaces (`apps/hub-api/src/spaces`, the space cookie in `src/lib/auth.ts`, `components/shell/space-switcher.tsx`, `app/(hub)/spaces`, `components/settings/tab-spaces.tsx`, `lib/spaces.ts`) | [`docs/28`](docs/28_ENSEMBLE_SPACES.md), [`docs/00` §7](docs/00_PROJECT_OVERVIEW.md#7-core-domain-model-shared-across-modules) |
| Sharing and presence (`apps/hub-api/src/sharing`, the share header in `src/lib/auth.ts`, audiences in `src/lib/sse.ts`, `components/sharing`, `app/(hub)/shared`, `app/shared`, `components/settings/tab-sharing.tsx`, `lib/access.ts`, `lib/presence.ts`) | [`docs/29`](docs/29_SHARING.md). A new route is owner-only until it is classed in `src/sharing/policy.ts`; say which class in the PR |
| Imports from other apps (`apps/hub-api/src/imports`, `routes/imports.ts`, `components/imports`) | [`docs/27`](docs/27_IMPORTS.md) |
| Files: upload, previews, edits, pages from files, file imports, attachments and images in pages (`apps/hub-api/src/files`, `routes/files.ts`, `routes/file-imports.ts`, `apps/hub-web/components/files`, `lib/files`, `lib/api-files.ts`, `app/(hub)/files`, `components/editor/file-attach.ts`, `components/editor/page-image.ts`, `packages/shared-types/src/files.ts`, `packages/shared-types/src/page-images.ts`) | [`docs/32`](docs/32_FILES.md), `docs/00` |
| Using connected apps: items, attach, people, updates (`apps/hub-api/src/connectors/items`, `routes/app-items.ts`, `assistant/tools/app-items.ts`, `components/app-items`), the catalog's `items`/`mcp` options, connector logos (`components/connectors/brands`, `scripts/build-brand-logos.mjs`) | [`docs/31`](docs/31_CONNECTORS_IN_USE.md) |
| Assistant tools for connected apps (`apps/hub-api/src/assistant/tools/google*`, `microsoft*`, `mcp-tools.ts`, `apps.ts`, `apply.ts`, `src/lib/office`) | [`docs/11`](docs/11_HOW_THE_ASSISTANT_WORKS.md) |
| Scheduler, planner, workers (`src/jobs`, `apps/agent-runtime/ensemble_agent/orchestrator`, `workers`) | [`docs/05`](docs/05_MODULE_TASK_ORCHESTRATOR.md) |
| Workspace jobs, sandbox, Code tab, terminal (`src/workspace`, `src/repo`, `routes/code*`, `routes/terminal*`) | [`docs/06`](docs/06_MODULE_WORKSPACE_AND_SURFACES.md), [`docs/16`](docs/16_CODE_TAB.md), [`docs/24`](docs/24_DESKTOP_SANDBOXING.md) |
| AI plans' usage: readers, run readings, the Agents strip, Metrics' plans (`apps/hub-api/src/subscriptions/usage-*.ts`, `readUsage` in `detect.ts`, `workspace/plan-usage.ts`, `packages/shared-types/src/plan-usage.ts`, `apps/hub-web/components/usage`, `lib/plan-usage.ts`) | [`docs/30` §8.1](docs/30_ENGINES.md#81-your-plans-usage), `docs/07` §5 for Metrics |
| Cloud runs in the agents' own clouds (`apps/hub-api/src/cloud`, `packages/shared-types/src/cloud-runs.ts`, `components/agent/cloud-run.tsx`, `components/settings/cloud-runs.tsx`, `lib/cloud-runs.ts`) | [`docs/43`](docs/43_CLOUD_RUNS.md), the device routes in [`docs/25` §4.1](docs/25_REMOTE_TASKS_ON_YOUR_COMPUTER.md) |
| Agent sessions: continuing, choosing, project folders, the agents' own apps, chat sessions, deletion and clean-up (`src/workspace/sessions.ts`, `session-choice/`, `session-cleanup.ts`, `delete-session.ts`, `agent-projects.ts`, `engines/app-sessions.ts`, `src/subscriptions/turn-sessions.ts`, `src/assistant/ask-sessions.ts`, `delete-chat.ts`) | [`docs/41`](docs/41_AGENT_SESSIONS.md) |
| Policy, ledger, metrics, retention | [`docs/07`](docs/07_MODULE_GOVERNANCE_AUDIT_METRICS.md) |
| Included models and Ensemble credits (`apps/hub-api/src/included`, `src/runtime/included.ts`, `packages/shared-types/src/included.ts`, `ensemble_agent/included.py`) | [`docs/33`](docs/33_INCLUDED_AI.md) |
| How agents and models get files, pictures, plots and diagrams (`src/assistant/attachments.ts`, `src/files/attached.ts`, `src/workspace/agent.ts`, `src/node/brain.ts`) | [`docs/38`](docs/38_AGENT_READABLE_FILES.md) |
| Which tools the assistant, a node, its runs and MCP editors have (`src/assistant/registry.ts`, `src/bridge/actions.ts`, `src/node/tools.ts`, `scripts/ensemble-ask-mcp.mjs`) | [`docs/39`](docs/39_ENSEMBLE_TOOLS_AUDIT.md), [`docs/34`](docs/34_ASSISTANT_ACTIONS.md) |
| Skills, the whole system: the Skills page and routes (`routes/skills.ts`, `routes/roles.ts`, `src/skills`, `components/skills`), Ensemble's own skills (root `skills/`, built by `packages/prompts/scripts/generate.mjs`), the finder and library readers (`packages/skill-library`), copies on computers and delivery to agents (`src/remote/skills.ts`, `src/workspace/run-skills.ts`, `src/workspace/skill-leftovers.ts`, `apps/cli/src/skills`), the bridge's skill tools (`apps/context-bridge/src/skills.ts`) | [`docs/04`](docs/04_MODULE_SKILL_FORGE.md) |
| Context Bridge (`apps/context-bridge`, `apps/hub-api/src/bridge`) | [`docs/CONTEXT_BRIDGE.md`](docs/CONTEXT_BRIDGE.md) |
| Plots (`app/(hub)/plots`, `src/plots`, `ensemble_agent/plots`) | [`docs/20_PLOTS_DESIGN.md`](docs/20_PLOTS_DESIGN.md) |
| Block diagrams (`packages/block-diagrams`) | [`docs/21`](docs/21_BLOCK_DIAGRAMS_DSL.md), [`docs/21` cheat sheet](docs/21_BLOCK_DIAGRAMS_CHEATSHEET.md), [`docs/22`](docs/22_BLOCK_DIAGRAMS_FOR_AGENTS.md), and the `diagrams` skill (`skills/diagrams/SKILL.md`, `references/dsl.md`) |
| Drawing (`packages/drawing`, `apps/hub-api/src/drawings`, `routes/drawings.ts`, `apps/hub-web/lib/draw`, `lib/api-draw.ts`) | [`packages/drawing/README.md`](packages/drawing/README.md), [`docs/stylus-drawing-build.md`](docs/stylus-drawing-build.md) (wins where it differs), [`docs/stylus-drawing-feature-plan.md`](docs/stylus-drawing-feature-plan.md#drawings-api-and-sync) |
| Quick capture (`apps/quick-capture`) | [`docs/20_QUICK_CAPTURE.md`](docs/20_QUICK_CAPTURE.md) |
| Desktop app (`apps/desktop`, `src/desktop`, `src/transfer`, `scripts/*desktop*`, `scripts/build-mac-dmg.sh`) | [`docs/DESKTOP.md`](docs/DESKTOP.md), [`docs/desktop/MAC_CHECKLIST.md`](docs/desktop/MAC_CHECKLIST.md), [`docs/desktop/WINDOWS_CHECKLIST.md`](docs/desktop/WINDOWS_CHECKLIST.md) |
| Remote tasks and devices (`src/remote`, `src/devices`) | [`docs/25`](docs/25_REMOTE_TASKS_ON_YOUR_COMPUTER.md) |
| Ensemble Node (`apps/hub-api/src/node`, `lib/node-origin.ts`, `GET /api/bridge/node`, the CLI's Node tab `apps/cli/src/tui/node.ts`). The website is the separate `ensemblework/ensemble-node` repository | [`docs/35`](docs/35_ENSEMBLE_NODE.md), the API table in `docs/02`, `docs/26` for the CLI tab |
| Ensemble Node evals (`eval/node`) | [`docs/42`](docs/42_NODE_EVALS.md), [`eval/node/README.md`](eval/node/README.md) |
| The CLI, its installers and releases (`apps/cli`, `scripts/package-cli.mjs`, `packaging/`, `apps/landing/public/install.*`, `.github/workflows/cli-release.yml`, `routes/cli-auth.ts`, `routes/mcp.ts`) | [`docs/26`](docs/26_CLI.md), the download guide in `apps/landing/lib/download.ts`, and the Connect guides in `apps/hub-web/lib/connect/` |
| Hosting, production config (`infra/deploy`, `lib/production.ts`) | The comments in `infra/deploy/` and `ensemble.env.example`. Deployment runbooks live in the git-ignored `private/` folder, never in `docs/` |
| Caches, perf budgets | [`docs/CACHING.md`](docs/CACHING.md) |
| Seeds and demo data (`prisma/seed.ts`, `prisma/demo-branch.ts`) | [`docs/DEMO_DATA.md`](docs/DEMO_DATA.md), [`docs/03` §11](docs/03_MODULE_CONTEXT_ENGINE.md#11-seed-data-opt-in-only) |
| Prisma schema shape | [`docs/00` §7](docs/00_PROJECT_OVERVIEW.md#7-core-domain-model-shared-across-modules) when a core type changes, and the module doc that owns the table |

New docs go in `docs/` and get a row in [`docs/README.md`](docs/README.md). Everything in `docs/` is published at docs.ensemblework.com, so plans for unbuilt work do not go there: keep them in issues or pull requests. `ROADMAP.md` at the root only indexes the open issues. The site builds only files git tracks, so `git add` a new guide before `pnpm --filter @ensemble/docs build`.

## How to write docs here

- Describe what the code does now, with the file path that does it. Quote real route names, scripts, and env variables.
- Describe only the current state. No history or evolution ("previously", "no longer", "added in 0.3", release notes, PR numbers), no dated audit notes ("Checked 5 Oct 2026"), no plans or "not yet". When behaviour changes, rewrite the statement; do not append what changed.
- Be concise and precise: paths, routes, settings, limits and commands, in short sentences or tables. Do not restate the same fact in several docs; link to the owning doc.
- No personal information: no personal email addresses, private machine paths, or details about individuals beyond a name where it is needed. Example people and companies should be fictional (the demo uses Mira Chen at Fieldnote).
- Keep PR evidence (screenshots, recordings) in the PR, not in the repo. `docs/screenshots/` is git-ignored for that reason.

## UI rules

- **Focus highlight: one edge, always the outer one.** When an input, textarea or select sits inside its own box (an icon, chips or a hidden label beside it, a search box, the date picker's type field), only the box shows focus. In `apps/hub-web`, give the box `compound-field` (or a `border`, with the input `bg-transparent`) and `app/globals.css` draws the edge. The inner control never draws a ring, outline or shadow of its own: no `focus:ring-*`, `focus-visible:ring-*` or outline on it. A standalone `.field` shows the edge on itself. The same holds in Ensemble Node (`.compound-field` / `.search-field`).
- **Notices (toasts) only when they matter.** Show one for a failure, an Undo, a consequence the screen does not show, or the result of a sync or import. Never for saving, copying, moving, assigning, approving, pushing or a toggle the person can see change. Never put ids or hashes in them.
- **No em dashes, no `--`, in anything people read**: labels, notices, empty values, Apply previews, recap text, files Ensemble writes, and the assistant's replies (its prompt says so: `constitution/13-every-part` in `packages/prompts`, which also refuses both in its own sections). Use a period, comma, colon or `·`; an empty value says what it is ("No date", "None", "Not reported"). Parsers keep accepting old text that has one.
- **Settings rows line up.** A setting is a `SettingRow` (title and short description left, one control right); a card's rows sit in `divide-y divide-[var(--line)]`. Controls in a card share a width (`w-32` for selects and `NumberField`, whose unit sits inside its box). Never a sentence with a control in the middle of it.
- **Short copy; the rest goes in the ⓘ.** A card or row says what it does in one line at most. How it works, limits and edge cases go in `info` (`InfoTip`), never in a paragraph under the controls.
- **Few settings.** One switch per feature, with its model picker beside it, not one per step. Behaviour that is simply right is not a setting. Never show the same setting in two cards.
- **No robots.** An agent is drawn with `AgentIcon` (`components/agent-icon.tsx`, Ensemble's mark in the text colour), never lucide `Bot` or another robot.

## Guardrails

- Never run `prisma migrate reset` or anything else that drops data. Schema changes are new migrations under `apps/hub-api/prisma/migrations`.
- Do not commit secrets, `.env`, `.ensemble/`, build output, `*.egg-info/`, or screenshots. Check `git status` before committing.
- Run only one agent-runtime process; `pnpm dev` already starts it.
- Keep code comments about constraints the code cannot show. Do not put change history or "where this came from" in comments.
- Do not hand-edit generated files: `packages/prompts/src/*.generated.ts` (`pnpm prompts:build`), `apps/hub-api/scripts/route-inventory.json` (`route:inventory`), the brand outputs in `design/` and the apps (`pnpm brand:build`), version fields derived from `release.json` (`pnpm version:sync`), `packages/shared-types/src/page-schema.json` (`pnpm --filter @ensemble/hub-web page-schema`) and `workspace-tiles.generated.ts`.
- The testing environment, `production` and `testing-live` are not yours to move: see [Branches, deploys and Vercel's upload limit](#branches-deploys-and-vercels-upload-limit).

## Open work

[`ROADMAP.md`](ROADMAP.md) groups the open GitHub issues by area. It lists what people asked for, not what is planned or promised. Before starting work an issue describes, read the issue itself (`gh issue view <number>`) for the latest comments, and link it from your PR. When a PR closes an issue, remove its line from `ROADMAP.md` in the same PR.
