# hub-web

The Hub: Ensemble's web app, a Next.js 15 App Router project. It also builds the static export the desktop app ships.

Package name `@ensemble/hub-web`. Port 3000.

## Run

```bash
pnpm dev:web        # next dev --port 3000 (or `pnpm dev` for web, API and agent together)
```

The dev server proxies `/api/*` and `/health` to hub-api (`NEXT_PUBLIC_HUB_API`, resolved in `lib/hub-origin.ts`; locally `http://127.0.0.1:4000`). The API must be running for anything past the sign-in page. `ENSEMBLE_DESKTOP_EXPORT=1` switches `next.config.ts` to a static export; use `pnpm desktop:export` from the root for that.

## Layout

| Path | What |
|---|---|
| `app/(hub)/` | One folder per signed-in page: `today`, `board`, `needs-me`, `tasks`, `pages`, `projects`, `files`, `code`, `runs`, `skills`, `diagrams`, `plots`, `whiteboard`, `nodes`, `settings`, … |
| `app/` | Sign-in, sign-up, recovery, OAuth consent, public links (`p/[token]`), shared items (`shared/[id]`) |
| `components/<surface>/` | One folder per surface; `components/ui.tsx` is the kit, `components/agent-icon.tsx` draws agents |
| `lib/` | API clients (`api.ts`, `api-*.ts`), SSE (`events.ts`), access and presence, export, files, plots, drawing sync (`draw/`) |
| `e2e/` | Playwright scripts run by hand against a running app ([`docs/02`](../../docs/02_MODULE_INTERACTION_HUB_UI.md)); `assistant-tile-catalog.ts` also runs in `test` |
| `scripts/` | `page-schema.ts` (writes `packages/shared-types/src/page-schema.json`), `excalidraw-assets.mjs`, `not-found-check.mjs` |

Every page and its route are listed in [`docs/02`](../../docs/02_MODULE_INTERACTION_HUB_UI.md), with the API each one calls.

## Test

```bash
pnpm --filter @ensemble/hub-web test           # tile catalog check, Excalidraw assets check, then the unit tests
pnpm --filter @ensemble/hub-web typecheck
pnpm --filter @ensemble/hub-web build
pnpm --filter @ensemble/hub-web check:not-found
```

A new test file goes into the `test` script in `package.json`.

## Rules

The UI rules in [`AGENTS.md`](../../AGENTS.md#ui-rules) apply here: one focus edge, notices only when they matter, no em dashes in text people read, settings as `SettingRow`s, `AgentIcon` for agents. UI skills for coding agents are in `.agents/skills/` at the root.
