# Ensemble

A workspace for your tasks, pages, files and connected context, with an assistant and agents that work alongside you. Use the hosted web app, run it locally, or use the desktop app and CLI.

**Website: [ensemblework.com](https://ensemblework.com)** · **App: [app.ensemblework.com](https://app.ensemblework.com)**

Guides live in [`docs/`](docs/README.md); [`docs/00_PROJECT_OVERVIEW.md`](docs/00_PROJECT_OVERVIEW.md) maps what works today and its limits. Coding agents (and people) changing the code should read [`AGENTS.md`](AGENTS.md) first.

## Working with coding agents

- **Codex, Cursor and most agents** read [`AGENTS.md`](AGENTS.md): repo map, commands, conventions, which doc to update with each change, and guardrails.
- **Claude Code** reads [`CLAUDE.md`](CLAUDE.md), which imports `AGENTS.md`. [`.mcp.json`](.mcp.json) connects it to a local Context Bridge (`pnpm bridge:build` first).
- **GitHub Copilot** reads [`.github/copilot-instructions.md`](.github/copilot-instructions.md), a short summary of the same rules.
- Every app and package has a `README.md` with its own commands and layout; start there for a change in that folder.
- [`ROADMAP.md`](ROADMAP.md) lists the open GitHub issues by area. It is an index of open work, not a commitment.

## Run locally

| Tool | Version | Check |
|---|---|---|
| Node.js | 22 | `node -v` |
| pnpm | 12 (repo pins `pnpm@12.6.0`) | `pnpm -v` |
| Docker with Compose | running | `docker info` |
| Python | 3.11 or newer | `python3 --version` |

On macOS: `brew install node@22 pnpm python@3.12` (add `/opt/homebrew/opt/node@22/bin` to `PATH`) and open Docker Desktop. On Linux: Node 22 (for example through nvm), pnpm, Docker Engine and a system or `uv` Python 3.11+. `pnpm run doctor` checks all of them and `.env`.

```bash
cp .env.example .env
pnpm install
docker volume create ensemble_pg
pnpm infra:up      # Postgres 16 + pgvector and Redis 7, loopback only
pnpm db:migrate    # prisma migrate deploy; never resets data
pnpm dev           # Hub :3000, API :4000, agent :5055
```

| Process | Address | Healthy |
|---|---|---|
| Hub | http://localhost:3000 | Next.js "Ready" |
| API | http://127.0.0.1:4000/health | `{"ok":true,"service":"hub-api"}` |
| Agent runtime | http://127.0.0.1:5055/health | `{"ok":true,"service":"agent-runtime"}` |

The first `pnpm dev` creates `apps/agent-runtime/.venv` and installs the Python packages. `pnpm db:migrate` and `pnpm db:seed` start the Docker database themselves when `DATABASE_URL` points at `127.0.0.1:5432` and nothing listens there. Never run `prisma migrate reset`. Port 5055 avoids macOS AirPlay on 5000.

Open http://localhost:3000 and sign up; locally the first account claims the placeholder data and lands on **/start**. For model features, add a key in Settings → Assistant → Models (or `GOOGLE_API_KEY` in `.env`; a key saved in Settings wins). Sign-in providers, hosted limits and included models: [docs/02 §1.6](docs/02_MODULE_INTERACTION_HUB_UI.md#16-accounts-and-public-signup) and [docs/33](docs/33_INCLUDED_AI.md).

Hosted included AI defaults to **GPT-5 mini and GPT-4.1 mini**, served from the operator's Visual Studio Azure credit subscription. The Hub, Node and paired desktop/CLI share their environment's model list and credits. Luna, Sol and Grok are not currently included; their adapters remain available for eligible future deployments. Personal model keys and AI plans are unchanged ([included AI](docs/33_INCLUDED_AI.md)).

Hosted Google data access, productivity use, selected-provider AI processing, storage, sharing and deletion are described in the public [Privacy policy](https://ensemblework.com/privacy#google-user-data) and [Terms](https://ensemblework.com/terms). The Google connector links these disclosures before consent; signing in and connecting Workspace remain separate authorizations.

`pnpm dev:web`, `pnpm dev:api` and `pnpm dev:agent` start one piece each; use them instead of `pnpm dev`, not beside it, or the ports collide (`Address already in use`). If port 5055 is still taken after stopping `pnpm dev`, find the leftover with `lsof -nP -iTCP:5055 -sTCP:LISTEN` and stop it.

| Symptom | Fix |
|---|---|
| `volume ensemble_pg not found` | `docker volume create ensemble_pg`, then `pnpm infra:up` |
| `P1001: Can't reach database server at 127.0.0.1:5432` | Start Docker, then rerun the command |
| `Failed to proxy http://127.0.0.1:4000/... ECONNREFUSED` | The API did not start: read the `apps/hub-api` lines; Postgres and Redis must answer on `127.0.0.1` |
| `agent-runtime needs Python 3.11 or newer` | Install Python 3.12; the script tries `python3.13`, `python3.12`, `python3.11`, Miniconda, then `python3` |
| Chat does nothing | Agent down (check :5055) or no model key |

Checks for the area you change are listed in [AGENTS.md](AGENTS.md#commands); the API baseline is `pnpm --filter @ensemble/hub-api test:public` (in-memory PGlite, mocked providers, no model quota).

Hosted MCP OAuth and client compatibility checks: `pnpm --filter @ensemble/hub-api test:mcp-oauth`. The shared fast CI also checks named catalog/legacy MCP behavior, consent UI and middleware routes, provider returns and Grok editor setup without real model calls.

Optional Resend support forwarding is configured on the API server, separately from signup email. See [inbound email](docs/02_MODULE_INTERACTION_HUB_UI.md#inbound-support-email).

## Other apps

```bash
pnpm desktop:export && pnpm desktop:dev    # desktop app: static Hub + local API on PGlite (docs/DESKTOP.md)
pnpm desktop:dmg                           # ad hoc signed macOS disk image (docs/desktop/MAC_CHECKLIST.md)
cargo run --manifest-path apps/quick-capture/src-tauri/Cargo.toml -- --check   # quick capture (docs/20_QUICK_CAPTURE.md)
pnpm bridge:build && pnpm bridge:verify    # Context Bridge, the MCP server for editors (docs/CONTEXT_BRIDGE.md)
pnpm cli:build                             # apps/cli/dist/ensemble.mjs (docs/26_CLI.md)
pnpm --filter @ensemble/docs build        # public documentation to apps/docs/out (docs/40_PUBLIC_DOCUMENTATION.md)
```

## Ensemble CLI

`ensemble` opens Ensemble in the terminal: a **Tasks** tab with agent runs and everything waiting on you, and a **Chat** tab with Claude Code, Codex or Cursor on your own sign-in (or Ensemble Code with a model key). It runs this computer's runtime in the background, so tasks assigned from the web run here, and `ensemble mcp` connects editors. Install from [ensemblework.com/download](https://ensemblework.com/download):

```bash
brew install ensemblework/tap/ensemble                 # macOS, Linux
curl -fsSL https://ensemblework.com/install.sh | sh    # macOS, Linux
irm https://ensemblework.com/install.ps1 | iex         # Windows PowerShell
```

Editors and AI apps use the same `https://api.ensemblework.com/mcp`: static `ens_` keys remain supported, and hosted OAuth provides browser consent, PKCE, DCR/CIMD and rotating credentials. OAuth uses named tools; legacy editor keys keep their existing profile. `ensemble mcp setup grok` configures Grok Build through its own MCP command. Details: [Context Bridge](docs/CONTEXT_BRIDGE.md), [CLI](docs/26_CLI.md). Open-source plugin packages and automation/client assets: [ensemblework/ensemble-integrations](https://github.com/ensemblework/ensemble-integrations).

Optional `OPENAI_APPS_CHALLENGE` configures the API's plaintext OpenAI plugin domain-verification endpoint; unset returns 404. The vendor-generated value belongs in deployment configuration, not source.

## Layout

```
apps/hub-web            Next.js 15 Hub (Today, Board, pages, Files, Code, Plots, Diagrams…)
apps/landing            static site for ensemblework.com: interactive home page, topic pages, downloads, legal pages (port 3100)
apps/docs               static documentation for docs.ensemblework.com, generated from docs/
apps/hub-api            Fastify + Prisma API: data, assistant, scheduler, workspace queue, SSE
apps/agent-runtime      Python FastAPI: model adapters and plot export (port 5055)
apps/context-bridge     MCP server for editors and agents; hub-api also serves it at /mcp
apps/cli                the `ensemble` CLI, runner and `ensemble mcp` (npm name ensemblework)
apps/quick-capture      Tauri tray app with a global shortcut
apps/desktop            Tauri desktop app with a local API sidecar
packages/               brand, shared-types, block-diagrams, drawing (stored drawing elements: validation, merge, anchors), ide-theme, skill-library (the curated skills catalog and reading skills from GitHub), prompts (the instructions models get)
skills/                 Ensemble's own skills (<name>/SKILL.md, references/), built by packages/prompts
packaging/              CLI release metadata: Homebrew, Scoop, winget, nfpm, AUR
infra/                  local docker-compose; deploy/ (VM), deploy/home/ (production), deploy/testing/ (isolated web testing)
design/                 generated brand assets (pnpm brand:build)
docs/                   current guides
eval/node/              Ensemble Node task suite and results (docs/42)
market-research/        competitor and open-source research notes (not product docs; start at market-research/README.md)
```

Each folder under `apps/` and `packages/` has a `README.md`. More: [docs/17_REPOSITORY_STRUCTURE.md](docs/17_REPOSITORY_STRUCTURE.md).

## CI, deploys and releases

Changes go to `main` through pull requests. The testing environment (`testing`, `test.ensemblework.com` and the separate `ensemble-test` CLI, with a separate API, accounts, database, sessions and file storage) is paused at the last commit synced from `main`; a test round fast-forwards `testing` first. When `testing` is pushed, `test-web.yml` runs focused checks and publishes the testing web app, and `test-cli.yml` then publishes matching test-only CLI packages without changing production CLI/native release channels. PRs targeting `testing` skip production CI. Installation, isolation and test rounds: [docs/36](docs/36_WEB_TESTING.md).

Pull requests to `main` run `.github/workflows/ci.yml`: the same fast checks as testing, in four parallel jobs (about two minutes). The slower suites are paused and run by hand (`full-checks.yml`, [docs/37](docs/37_PAUSED_CHECKS.md)); `desktop.yml` builds on a `desktop-v*` tag (which publishes the installers), a push to the `desktop` branch, or by hand. A pull request that changes desktop control also runs `desktop-windows-smoke.yml` on Windows runners ([docs/01 §8](docs/01_TECH_STACK_AND_ENVIRONMENT.md#8-ci-and-deploys)). After CI passes on `main`, `deploy.yml` moves the `production` branch; the API server (`infra/deploy/home`) pulls it, then the Hub and landing page are published on Vercel, each only when something it is built from changed. The Vercel account allows 5,000 file uploads a day across all its projects ([AGENTS.md](AGENTS.md)). Cloudflare Workers Builds publishes the docs site from the same push. Details: [docs/01 §8](docs/01_TECH_STACK_AND_ENVIRONMENT.md#8-ci-and-deploys).

`apps/docs/out` is the public documentation at `docs.ensemblework.com`, a Cloudflare Worker built from `main`, not a Hub route; the fast checks build it and test its read-only MCP lookup ([docs/40](docs/40_PUBLIC_DOCUMENTATION.md)).

`release.json` is the version for web, API, desktop, quick capture and CLI: change it, run `pnpm version:sync`, commit the derived files together (`pnpm version:check` runs before typecheck and builds). The bump goes to `main` in its own PR; after the merge, a `cli-v<version>` tag runs `cli-release.yml` ([docs/26 §7](docs/26_CLI.md#7-releases)) and a `desktop-v<version>` tag publishes the desktop installers ([docs/DESKTOP.md](docs/DESKTOP.md)), both on the merge commit. A release of the CLI alone sets `desktop` in `release.json` to the last desktop release, so the download page keeps linking installers that exist; a desktop release removes it. A release of the desktop app alone tags only `desktop-v<version>`; the CLI stays on its last release. Brand assets come from `packages/brand` through `pnpm brand:build` / `pnpm brand:check` ([docs/BRAND.md](docs/BRAND.md)).

## License

[FSL-1.1-MIT](LICENSE.md) (Functional Source License, MIT future license). You may use, change and redistribute Ensemble for any purpose, including at work, except to offer a product or service that competes with it. Each release becomes available under the MIT license two years after it is published.
