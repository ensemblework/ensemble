# 17 · Repository structure

Find the application or package responsible for a change before editing. Start with the guide for the product area, then use the ownership map below. Each app and package also has its own `README.md` with its commands and layout. The [overview](00_PROJECT_OVERVIEW.md) explains current capabilities and the domain model. Operator runbooks stay in the git-ignored `private/` folder.



## In the code

### Where a change usually belongs

| Change | Start here |
|---|---|
| Page, component, styling, browser behaviour | `apps/hub-web/` |
| Landing page | `apps/landing/` |
| Endpoint, persistence, connector, scheduled job, assistant tool | `apps/hub-api/` |
| Model provider, plot export | `apps/agent-runtime/`, and `apps/hub-api/src/runtime/` for the in-process path |
| Research tools: papers, a paper's code, GitHub repositories, stock quotes, news search | `apps/hub-api/src/research/` (the services and `http.ts`, the only hosts they call), the tools in `apps/hub-api/src/assistant/tools/research.ts`, news and freshness in `apps/hub-api/src/workspace/research.ts` ([11](11_HOW_THE_ASSISTANT_WORKS.md#reading-the-web)) |
| Shared API or domain shape | `packages/shared-types/` |
| Editor access to context | `apps/context-bridge/`, `apps/hub-api/src/bridge/`, `apps/hub-api/src/routes/mcp.ts` (hosted `/mcp`) |
| AI plans' usage: limits, resets, what a run used | `apps/hub-api/src/subscriptions/` (`readUsage` in `detect.ts`, the sign-in readers `usage-*.ts`, `usage-view.ts`), `apps/hub-api/src/workspace/plan-usage.ts`, `packages/shared-types/src/plan-usage.ts`, `apps/hub-web/components/usage/`, `apps/hub-web/lib/plan-usage.ts` ([30 §8.1](30_ENGINES.md#81-your-plans-usage)) |
| Cloud runs in the agents' own clouds | `apps/hub-api/src/cloud/` (web side: `request.ts`, `routes.ts`; the computer's side: `computer/`), `packages/shared-types/src/cloud-runs.ts`, `apps/hub-web/components/agent/cloud-run.tsx`, `apps/hub-web/components/settings/cloud-runs.tsx` ([43](43_CLOUD_RUNS.md)) |
| Agent sessions: continuing, choosing, project folders, clean-up | `apps/hub-api/src/workspace/` (`sessions.ts`, `session-choice/`, `session-cleanup.ts`, `delete-session.ts`, `agent-projects.ts`, `engines/app-sessions.ts`), `apps/hub-api/src/subscriptions/turn-sessions.ts` ([41](41_AGENT_SESSIONS.md)) |
| Ensemble Node (nodes, rooms, node turns) | `apps/hub-api/src/node/`, the CLI's Node tab in `apps/cli/src/tui/node.ts`; the website is the separate `ensemblework/ensemble-node` repository ([35](35_ENSEMBLE_NODE.md)) |
| CLI, installers, releases | `apps/cli/`, `scripts/package-cli.mjs`, `packaging/`, `apps/landing/public/`, `.github/workflows/cli-release.yml` |
| Spaces | `apps/hub-api/src/spaces/`, the space cookie in `apps/hub-api/src/lib/auth.ts`, `apps/hub-web/components/shell/space-switcher.tsx`, `apps/hub-web/app/(hub)/spaces/` ([28](28_ENSEMBLE_SPACES.md)) |
| Sharing, contacts, presence | `apps/hub-api/src/sharing/` (`policy.ts` classes every route), `apps/hub-web/components/sharing/`, `app/(hub)/shared/`, `app/shared/[id]/`, `app/p/[token]/`, `apps/hub-web/lib/{access,presence}.ts` ([29](29_SHARING.md)) |
| Live co-editing | `apps/hub-api/src/pages/collab*.ts`, `live.ts`, `routes/collab.ts`; `apps/hub-web/components/editor/collab.ts`, `components/pages/use-collab.ts`; schema as data in `packages/shared-types/src/page-schema.json` (`pnpm --filter @ensemble/hub-web page-schema`) ([29 §5](29_SHARING.md#5-live-presence)) |
| Database schema | A new migration in `apps/hub-api/prisma/migrations/` |
| Desktop app: shell, start page, modes | `apps/desktop/`, `apps/hub-api/src/desktop/` (sidecar entry, `mode.ts`, `account.ts`), `apps/hub-api/src/transfer/` (moving local data into an account) ([DESKTOP](DESKTOP.md)) |
| Desktop control: a private agent screen and the owner's real screen for Ensemble Node and coding runs | `apps/hub-api/src/desktop/control/`, the Linux helper in `apps/hub-api/desktop-helper/linux/`, the macOS and Windows drivers (Cua Driver) in `apps/hub-api/src/desktop/control/drivers/` with the macOS pin and launcher's source in `apps/hub-api/desktop-helper/macos/` (`cua-driver.json`, `disclaim.c`) and the Windows pin and session probe in `apps/hub-api/desktop-helper/windows/` (`cua-driver.json`, `probe.ps1`) ([25 §11](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md#11-desktop-control-on-the-computer)) |
| Brand assets | `packages/brand`, then `pnpm brand:build` ([BRAND](BRAND.md)) |
| What the assistant or a node is told (their instructions) | `packages/prompts/sections/`, then `pnpm prompts:build`; which sections a node turn gets: `apps/hub-api/src/node/instructions.ts` ([35 §5.5](35_ENSEMBLE_NODE.md#55-instructions)) |
| Ensemble's bundled skills; what a node turn is given from the workspace, its memories and the skills catalogue | `skills/<name>/SKILL.md`, then `pnpm prompts:build` ([04 §2.1](04_MODULE_SKILL_FORGE.md#21-ensembles-bundled-skills)); `apps/hub-api/src/context/retrieve.ts`, `context/config.ts`, `src/node/memory.ts`, `src/node/skills.ts` ([35 §5.6](35_ENSEMBLE_NODE.md#56-context-db-memory-and-skills-implementation-reference)) |
| Local infrastructure, home-server or VM deploy; isolated web testing | `infra/`, `infra/deploy/testing/` ([36](36_WEB_TESTING.md)) |
| CI, deploys, CLI releases | `.github/workflows/` |
| Documentation | `docs/`, the app or package `README.md`, in the same change ([AGENTS.md](../AGENTS.md)) |
| Instructions for coding agents (Claude Code, Codex, Copilot) | `AGENTS.md` (the shared source), `CLAUDE.md` (imports it), `.github/copilot-instructions.md` (a short summary for Copilot); MCP configs `.mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json` |
| Calendar merge and feeds | `apps/hub-api/src/calendar/` ([03](03_MODULE_CONTEXT_ENGINE.md)) |
| Drawings, whiteboards, handwriting | `apps/hub-api/src/drawings/`, `packages/drawing/`, `apps/hub-web/components/{ink,whiteboard,handwriting,paper}/` ([stylus build notes](stylus-drawing-build.md)) |
| Roles and team turns | `apps/hub-api/src/roles/` ([16](16_CODE_TAB.md), [04](04_MODULE_SKILL_FORGE.md)) |
| Public docs site and search | `apps/docs/`, `apps/hub-api/src/bridge/docs.ts`, `apps/context-bridge/src/server.ts` ([40](40_PUBLIC_DOCUMENTATION.md)) |

`node_modules/`, `.next/`, `out/`, `dist/`, `.venv/`, `__pycache__/`, `*.egg-info/`, `.turbo/`, `target/`, test caches, `docs/screenshots/` and `.ensemble/` are outputs or local state. They are git-ignored; do not put source code there.

### 1. Top level

```text
ensemble/
├── apps/                  Runnable applications (§2)
│   ├── hub-web/           Next.js 15 App Router: the Hub UI
│   ├── landing/           Static landing page for ensemblework.com (Next.js export, no API calls)
│   ├── docs/              Static public documentation from docs/ for docs.ensemblework.com (docs/40)
│   ├── hub-api/           Fastify + Prisma API, scheduler, workspace queue, assistant
│   ├── agent-runtime/     Python model adapters and plot service (port 5055)
│   ├── context-bridge/    MCP server for editors and agents (stdio + loopback HTTP); hub-api also serves it at /mcp
│   ├── cli/               The `ensemble` CLI (npm name ensemblework): runner + MCP
│   ├── desktop/           Tauri 2 desktop app (static Hub export + local hub-api sidecar)
│   └── quick-capture/     Tauri tray app with a global capture shortcut (built with cargo, not a pnpm package)
├── packages/
│   ├── brand/             Woven Chorus artwork, motion controller, CLI identity (docs/BRAND.md)
│   ├── shared-types/      Zod domain types, settings, modules, plots, connectors, files, shortcuts
│   ├── block-diagrams/    Diagram DSL: parse, layout, SVG, Mermaid (docs/21)
│   ├── drawing/           Stored drawing elements (Excalidraw element JSON): types, validation, merge,
│                          z-order keys, anchors (packages/drawing/README.md)
│   ├── ide-theme/         VS Code theme conversion and built-in Code-tab themes
│   ├── skill-library/     The curated skills catalog (catalog.json: skills, categories, template roles)
│                          and its typed lookups; reading skills from GitHub and links (docs/04 §9)
│   └── prompts/           The models' instructions as Markdown sections (constitution, node, assistant),
│                          the bundled skills embedded from skills/, their generated modules and
│                          assemble() (packages/prompts/README.md)
├── infra/
│   ├── docker-compose.yml Local Postgres 16 + pgvector and Redis 7, loopback only
│   ├── sql/init.sql       Extensions: vector, pg_trgm, uuid-ossp
│   └── deploy/            Server installs (docs/01 §8): home/ is the home-server install (Docker,
│                          Cloudflare Tunnel, user units, cron watchdog, observability/); the files
│                          beside it are the alternative Ubuntu VM install (Caddy, system units)
├── scripts/               Dev, build, packaging, release and measurement scripts (§3)
├── packaging/             CLI release metadata renderer: Homebrew, Scoop, winget, nfpm, AUR (docs/26 §7)
├── design/                Generated brand outputs: brand/ (mark, icon, loader, gallery) and icons/
│                          (app and UI icons), written by scripts/build-ensemble-brand.mjs
├── docs/                  Current guides; index in docs/README.md
├── .agents/skills/        Coding agents' UI/UX skills (Copilot cloud, Codex); sources pinned in skills-lock.json,
│                          restore with `npx skills install`, refresh with `npx skills update`
├── .github/               workflows/ (ci, full-checks, deploy, desktop, desktop-windows-smoke, cli-release,
│                          test-cli, test-web), actions/ (fast-checks, vercel-deploy), copilot-instructions.md
├── data/import/           Git-ignored local import drop zone
├── eval/node/             Ensemble Node task suite, harness and results (docs/42)
├── market-research/       Competitor, positioning and open-source research notes (not product docs;
│                          start at market-research/README.md)
├── skills/                Ensemble's own skills: <name>/SKILL.md and references/, built by packages/prompts (docs/04 §2.1)
├── private/               Git-ignored operator runbooks; never publish secrets
├── release.json           Canonical version for every surface
├── ROADMAP.md             Index of open GitHub issues by area (not a plan; refresh from the issues)
├── AGENTS.md              Instructions for coding agents (CLAUDE.md imports it; .github/copilot-instructions.md summarises it)
├── CLAUDE.md              Claude Code entry point
├── .mcp.json              Context Bridge for Claude Code (also .cursor/mcp.json, .vscode/mcp.json)
└── README.md              How to run it
```

Root files: `package.json` (repo commands: `pnpm dev`, `db:*`, `desktop:*`, `bridge:*`, `brand:*`, `prompts:*`, `version:*`), `pnpm-workspace.yaml`, `turbo.json` (TypeScript task graph; `pnpm dev` does not use it), `tsconfig.base.json`, `.env.example` (development configuration, [01 §3](01_TECH_STACK_AND_ENVIRONMENT.md#3-local-development-setup)), `LICENSE.md`.

### 2. Applications

```text
apps/hub-web/
├── app/                      login, signup, forgot, reset, verify, link, p/[token] (public links), shared/[id]
├── app/(hub)/                One folder per page: today, board, needs-me, runs, tasks, pages, projects,
│                             context, meetings, files, skills, workspace, code, plots, diagrams, metrics,
│                             recap, routines, marketplace, connect, settings, spaces, shared,
│                             shared-by-me, completed, trash, welcome, start, …
├── components/<surface>/      One folder per surface (board, editor = TipTap, files = viewers per format,
│                             connectors/brands = logos, …); ui.tsx is the kit
├── lib/                      API clients, SSE, auth, access/presence, connect configs, export, files
│                             (PDF/Word conversion, slide reader, export back), plots
└── e2e/                      Playwright scripts run by hand; assistant-tile-catalog.ts runs in `test`

apps/hub-api/src/
├── app.ts, index.ts          HTTP app factory (used by tests) and server entry; config.ts holds the env schema
├── routes/                   REST + SSE, one module per area
├── assistant/                Hub action layer: loop, registry, tools/; its guides come from skills/ensemble/references (docs/11)
├── bridge/                   Context Bridge resolution and briefs (docs/CONTEXT_BRIDGE.md)
├── connectors/               Google, Microsoft, GitHub, Slack, Linear; OAuth, tokens, ingest, triage, sync,
│                             people sync; mcp/ (remote MCP client); items/ (connected items, docs/31);
│                             meetings/ (meeting-note vendors)
├── imports/                  Importers from other apps, CSV/zip readers, mapping, jobs (docs/27)
├── files/                    File store and caps, extraction worker, pages from files, imports, attachments (docs/32)
├── context/, people/, projects/   Context board order, people views, identities, project links
├── cowork/                   Morning brief, quick capture, nudges, weekly recap, meetings
├── jobs/                     In-process scheduler, retention, claim locks, skill mining, blob sweep
├── workspace/                Agent execution: queue worker, engines/, sandbox/, trust, runner (docs/06)
├── repo/                     Repository reads and mirrors for the Code tab and diagrams
├── remote/, devices/         Remote tasks on a paired computer (docs/25)
├── browser/, capture/        The computer's browser broker and capture service: screenshots and video (docs/25 §10)
├── subscriptions/            Subscription sign-in, detection and assistant turns on paired computers (docs/30)
├── included/                 Included-model catalog, budget and accounting (docs/33)
├── spaces/, sharing/         Spaces (docs/28); sharing policy, gate, links, presence (docs/29)
├── analytics/                Interaction log and Prometheus metrics (docs/07 §1.3)
├── desktop/                  Desktop sidecar entry and helpers
├── runtime/                  In-process model adapters (desktop/CLI) and plot worker
├── plots/, diagrams/         Plot store, service, cache (docs/20); block-diagram revisions
├── pages/                    Page store, history, Markdown, live co-editing
├── marketplace/, layouts/, desk/   Templates, Today layouts, desk entries
├── ensemble/                 @ensemble surfaces, citations, watchers
├── themes/                   Open VSX theme fetch for the Code tab
├── node/                     Ensemble Node: rooms, routing, node turns, approvals, run reports (docs/35)
├── device-tools/, credentials/, logins/, takeover/   The computer's side of node tool calls, sealed secrets,
│                             sign-in cards and the encrypted takeover channel (docs/25, docs/35 §8)
├── evidence/                 Browser and capture tools on a coding run; the run's evidence folder (docs/30 §9)
├── cloud/                    Cloud runs in the agents' own clouds (docs/43)
├── roles/                    Roles and team turns: a lead agent handing steps to its roles (docs/16)
├── routines/                 Routines: assistant turns on a schedule (docs/02)
├── skills/                   Skill library, versions, manifest and hosted find-skill (docs/04)
├── calendar/                 One calendar from Google, Outlook and ICS feeds (docs/03)
├── drawings/                 Drawings, whiteboards, handwriting reading and style learning
├── research/                 Research tools: deep research, papers, GitHub, quotes (docs/11)
├── docs-helper/              Public docs helper answering from the published docs (docs/40)
├── mcp-oauth/                OAuth for the hosted /mcp
├── labels/, notifications/, prompts/   Board labels; Needs me notifications; the prompts registry (`GET /api/prompts`)
├── services/                 Shared task and record writes
├── test/                     HTTP harness, route coverage, temporary folders
└── lib/                      auth, undo, ledger, redis, sse, prisma, secrets, blob store, office, …
apps/hub-api/prisma/          schema.prisma, migrations/, seed.ts, demo-branch.ts, demo/
apps/hub-api/scripts/         migrate-deploy.mjs, route-inventory.ts, test-inventory.ts, assistant-eval.ts, secret and deletion-log tools

apps/agent-runtime/ensemble_agent/
├── main.py                   FastAPI app: health, chat/tools (+ stream), search, complete, models, credentials, plots
├── models.py                 Provider adapters (Gemini, OpenAI, Anthropic, Copilot, Mistral, OpenRouter, Ollama, Kimi, Qwen)
├── credentials.py, vault.py  Per-user encrypted keys; included.py, hosted_access.py, redact.py beside them
├── orchestrator/             Planner, executor and task-type plans; not used by workspace assignment
├── tools/, audit/            Tool catalog and guarded writes; ledger writer
└── plots/                    Matplotlib parse/run worker
apps/agent-runtime/tests/     pytest suite

apps/landing/                 app/ (home with its own home.css, four topic pages, /download, /privacy, /terms, robots, sitemap;
                              fonts/ holds the JetBrains Mono box-drawing and symbol glyphs Google's Latin subset lacks, with
                              their OFL), components/home/ (the home page's interactive parts: the meeting-to-review loop, the
                              product tour with a page visitors can draw on, the role switcher), lib/ (site, topics, download.ts
                              install data), public/ (install.sh, install.ps1, llms.txt, IndexNow key, apps/ logos copied from
                              hub-web's connector brands), scripts/indexnow.mjs, vercel.json (script headers, ensemblework.app
                              redirects)
                              Privacy/terms own the hosted Google-data and Limited Use disclosures linked by the Google connector.
                              lib/site.ts owns the contact addresses used by the footer, legal pages and Organization metadata.
apps/context-bridge/          src/ (MCP server; exports ./server, ./hub, ./config), clients/ (editor configs), test/, scripts/
apps/docs/                    scripts/build.mjs (tracked docs → out/), src/ (Markdown renderer, browser UI,
                              shared search.js and its types), test/; exports @ensemble/docs/search for the API lookup
apps/cli/                     src/ (commands, tui/, login, sidecar, editors, services), tray/ (tray helper, Rust), scripts/build.mjs
                              (esbuild → dist/ensemble.mjs), bin/ensemble (POSIX launcher), launcher/ (Go, Windows)
apps/desktop/                 src-tauri/ (Rust shell: sidecar, site, assets, diagnostics), ui/ (start page: first run, sign-in, offline)
apps/quick-capture/           src-tauri/ + ui/
```

### 3. Scripts

| Script | What it does |
|---|---|
| `dev.mjs` | `pnpm dev`: hub-api, hub-web and agent-runtime together |
| `agent-dev.sh` | `pnpm dev:agent`: creates `apps/agent-runtime/.venv`, starts the agent on 5055 |
| `doctor.sh` | `pnpm run doctor`: checks Node, pnpm, Python, Docker and `.env` |
| `ensemble-hook.mjs` | Sends Claude Code, Codex, Copilot and Cursor permission prompts and questions to Needs me |
| `ensemble-ask-mcp.mjs` | Stdio MCP server for agents Ensemble starts: `ask_person`, the run's Ensemble and skill tools, and assistant-turn tools |
| `build-ensemble-brand.mjs`, `check-icons.mjs` | `pnpm brand:build` / `brand:check` (icons, motion bundles, fallback pages, `design/`); ICO/ICNS validation |
| `build-brand-logos.mjs` | Connector logo modules from `components/connectors/brands` (`--check` in `full-checks.yml`) |
| `build-landrun.mjs` | Builds the pinned Landlock helper for the Linux sandbox |
| `release-version.mjs` | `pnpm version:sync` / `version:check` from `release.json` |
| `export-desktop-web.mjs`, `assemble-desktop-sidecar.mjs`, `fetch-cua-driver.mjs`, `build-disclaim.mjs` | `pnpm desktop:export` (static Hub export); `pnpm desktop:sidecar` (Node + hub-api into Tauri resources, `--dest` for the CLI; on macOS also Cua Driver and its launcher unless `--no-cua-driver`, on Windows `cua-driver.exe`); the pinned desktop driver, macOS's `CuaDriver.app` or Windows' `cua-driver.exe` (`--windows x64|arm64`), checked by its SHA-256 and signature; `ensemble-disclaim`, the launcher that starts it as its own responsible process (built with clang on a Mac) |
| `desktop-*.mjs`, `build-mac-dmg.sh`, `package-mac-dmg.mjs`, `verify-mac-signature.mjs`, `publish-desktop-recovery.mjs`, `verify-desktop-signatures.*` | Desktop API discovery and process spawning, build matrix, signed update manifest, Mac disk images (`pnpm desktop:dmg`) and their code signature checks, recovery publishing, updater signature checks ([DESKTOP](DESKTOP.md)) |
| `package-cli.mjs`, `smoke-cli-package.mjs`, `smoke-install-ps1.mjs` | `pnpm cli:package --target <t>`; smoke test of an extracted archive; `install.ps1` against a Windows archive ([26 §7](26_CLI.md#7-releases)) |
| `measure-*.mjs`, `ui-walk.mjs`, `verify-followup.mjs` | Playwright performance and UI probes ([CACHING](CACHING.md)) |
| `testing-cli.mjs` | Installers that point at the testing CLI release, and `prune`, which picks the old archives that release drops (`test-cli.yml`) |
| `mac-test-app.mjs` | Test helper: a small Mac app bundle for the packaging and signature tests |
