# Instructions for coding agents

This file is for every agent that works in this repo: Cursor, GitHub Copilot, Claude Code, Codex, and anything else. `CLAUDE.md` and `.github/copilot-instructions.md` point here. Read this file before you change anything.

## The rule that matters most: docs move with the code

The docs in `docs/` and the root `README.md` describe what the code does. They are only useful while they are true.

**If your change affects behaviour, a command, a file path, an API, an env variable, a setting, or a limitation that a doc describes, update that doc in the same change.** Not in a follow-up PR, and not "later". A PR that changes behaviour and leaves a doc saying the old thing is not finished.

Before you finish:

1. Search the docs for the names you touched: `rg -n "<route|script|env var|file name>" README.md docs/ AGENTS.md`.
2. Fix every statement that is now wrong. Delete statements about things that no longer exist rather than leaving them with a caveat.
3. If you added something a reader would look for (a page, a route, a script, an env variable, a package), add it where the table below says.
4. If the change alters what works today, update the capability tables in [`docs/00_PROJECT_OVERVIEW.md`](docs/00_PROJECT_OVERVIEW.md).
5. Mention the doc changes in your PR description. If you checked and no doc needed to change, say so.

Where a change usually needs a doc update:

| You changed | Update |
|---|---|
| Root `package.json` scripts, `scripts/dev.mjs`, `scripts/doctor.sh`, `scripts/agent-dev.sh`, ports, `.env.example` | `README.md`, [`docs/01`](docs/01_TECH_STACK_AND_ENVIRONMENT.md) |
| A new app, package, or top-level folder | `README.md` (Layout), [`docs/17`](docs/17_REPOSITORY_STRUCTURE.md), [`docs/README.md`](docs/README.md) if it has a doc |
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

New docs go in `docs/` and get a row in [`docs/README.md`](docs/README.md). Plans for unbuilt work do not go in `docs/`: keep them in issues or pull requests.

## How to write docs here

- Describe what the code does now, with the file path that does it. Quote real route names, scripts, and env variables.
- Describe only the current state. No history or evolution ("previously", "no longer", "added in 0.3", release notes, PR numbers), no dated audit notes ("Checked 5 Oct 2026"), no plans or "not yet". When behaviour changes, rewrite the statement; do not append what changed.
- Be concise and precise: paths, routes, settings, limits and commands, in short sentences or tables. Do not restate the same fact in several docs; link to the owning doc.
- No personal information: no personal email addresses, private machine paths, or details about individuals beyond a name where it is needed. Example people and companies should be fictional (the demo uses Mira Chen at Fieldnote).
- Keep PR evidence (screenshots, recordings) in the PR, not in the repo. `docs/screenshots/` is git-ignored for that reason.

## Repo map

| Path | What |
|---|---|
| `apps/hub-web` | Next.js 15 Hub UI |
| `apps/landing` | Static landing page for ensemblework.com |
| `apps/docs` | Static public documentation for docs.ensemblework.com |
| `apps/hub-api` | Fastify + Prisma API, scheduler, workspace queue, assistant |
| `apps/agent-runtime` | Python FastAPI service that holds model keys and calls providers (port 5055) |
| `apps/context-bridge` | MCP server for editors and agents (hub-api also serves it at `/mcp`) |
| `apps/cli` | The `ensemble` CLI (npm name `ensemblework`): runner + `ensemble mcp` |
| `apps/desktop` | Tauri desktop app (local sidecar + PGlite) |
| `apps/quick-capture` | Tauri tray app with a global shortcut |
| `packages/*` | `shared-types` (Zod), `block-diagrams`, `drawing`, `ide-theme`, `skill-library`, `prompts` |
| `skills/` | Ensemble's own skills, the one source of their text: `<name>/SKILL.md` and `references/`, each with `metadata.audience` (`node`, `assistant`, `agent`); the Hub assistant's guides are `ensemble/references/`; built by `packages/prompts` into the API's module and each release's `share/skills` ([`docs/04` §2.1](docs/04_MODULE_SKILL_FORGE.md#21-ensembles-bundled-skills)) |
| `packaging/` | CLI release metadata: Homebrew, Scoop, winget, nfpm, AUR |
| `infra/` | Local docker-compose (Postgres + Redis) and `deploy/` for a VM |
| `docs/` | Design and operating docs; start at `docs/README.md` |
| `.agents/skills` | UI/UX skills for coding agents working on this repository (Copilot cloud, Codex), not product skills; sources in `skills-lock.json`, refresh with `npx skills update` |
| `eval/node` | Ensemble Node task suite, harness and results ([`docs/42`](docs/42_NODE_EVALS.md)) |

Details: [`docs/17_REPOSITORY_STRUCTURE.md`](docs/17_REPOSITORY_STRUCTURE.md).

## Commands

### Branches, deploys and Vercel's upload limit

Changes go to `main`: work on a feature branch and open a PR to `main`. The PR runs `ci.yml`'s fast checks; the slower suites are paused until development stabilizes ([`docs/37_PAUSED_CHECKS.md`](docs/37_PAUSED_CHECKS.md)), so run the local checks below for the area you changed, and `full-checks` by hand before a risky change. Merging deploys production: `deploy.yml` advances `production`, the API server pulls it, and the Hub and landing page are published on Vercel when something they are built from changed ([`docs/01` §8](docs/01_TECH_STACK_AND_ENVIRONMENT.md#8-ci-and-deploys)).

The testing environment (`testing`, `testing-live`, the test site, the testing API and the `ensemble-test` CLI) is paused at the last commit synced from `main`. Use it only when the user asks for a test round: fast-forward `testing` to `main` first, as [`docs/36_WEB_TESTING.md`](docs/36_WEB_TESTING.md) describes, and read that guide before changing deployment behaviour.

The Hub, landing page, test site and Ensemble Node sites share one Vercel account on the free plan: 5,000 file uploads a day across all of them, and one website publish uploads hundreds of files. Past the limit every publish fails with `api-upload-free` until the 24-hour window frees up. To stay under it:

- Batch website changes (`apps/hub-web`, `apps/landing` and the packages they use) into fewer merges on busy days. Merges that leave the sites alone upload nothing.
- Don't dispatch `deploy.yml` or `test-web.yml` by hand, or re-run publish jobs, without need: a manual run always publishes.
- A publish that fails with `api-upload-free` is the account's quota, not the code. Wait for the window, then re-run only the failed jobs (`gh run rerun <run id> --failed`).

A release bumps `release.json`, runs `pnpm version:sync` and merges both in one PR to `main`; then the tags `cli-v<version>` and `desktop-v<version>` on the merge commit publish the CLI and the desktop app. Never push `production` or `testing-live` by hand: their workflows advance them after checks. Never copy production users, sessions or connected-app credentials into testing. Keep operator values and runbooks in `private/`, not public docs.

```bash
pnpm install
pnpm infra:up          # Postgres 16 + pgvector, Redis 7 (Docker)
pnpm db:migrate        # prisma migrate deploy; never resets data
pnpm dev               # web :3000, API :4000, agent :5055
pnpm run doctor        # checks Node, pnpm, Python, Docker, .env
```

Checks to run for the area you changed:

```bash
pnpm typecheck                                  # every TS package
pnpm --filter @ensemble/hub-api test
pnpm --filter @ensemble/hub-api test:public        # in-memory API auth/isolation/signup/safety suites
pnpm --filter @ensemble/hub-api route:inventory:check
pnpm --filter @ensemble/hub-api test:inventory:check    # every hub-api test file is in a package script
pnpm --filter @ensemble/hub-web test
pnpm --filter @ensemble/landing build             # landing page (static export to apps/landing/out)
pnpm --filter @ensemble/docs build                # public docs (static export to apps/docs/out)
pnpm --filter @ensemble/docs test                 # docs links, headings, extracts and explicit misses
pnpm --filter @ensemble/shared-types test
pnpm --filter @ensemble/prompts test              # instruction sections: assemble, budgets, generated module up to date
pnpm --filter @ensemble/block-diagrams test
pnpm --filter @ensemble/drawing test
pnpm --filter @ensemble/skill-library test
pnpm --filter @ensemble/ide-theme test
pnpm bridge:verify                              # context bridge
pnpm --filter ensemblework test                 # CLI (builds dist/ensemble.mjs first)
node --test packaging/render.test.mjs           # CLI release metadata
cd apps/agent-runtime && .venv/bin/python -m pytest tests   # install pytest into .venv first
```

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
