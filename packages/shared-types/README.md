# `@ensemble/shared-types`

Types, constants and small pure functions shared by the Hub, the API, the CLI and the context bridge. If two apps need the same shape or rule, it lives here so they cannot drift.

## What is here

| Area | Files |
| --- | --- |
| Core domain and enums | `domain.ts`, `enums.ts`, `assistant.ts`, `personas.ts`, `labels.ts` |
| Optional modules and features | `modules.ts` (the module list the API gates on), `features.ts` |
| Pages | `page-*.ts` (Markdown, highlights, math, LaTeX, blocks, merge, repair, images, boards); `page-schema.json` is generated |
| Plots | `plots*.ts` |
| Models and usage | `included.ts`, `model-efforts.ts`, `claude-models.ts`, `plan-usage.ts`, `subscriptions.ts`, `cloud-runs.ts` |
| Connectors and MCP | `connectors.ts`, `connector-guides.ts`, `mcp-text.ts`, `mcp-oauth.ts`, `app-items.ts` |
| Desktop and CLI | `desktop-discovery.ts`, `cli-channel.ts`, `capture-chord.json` (also read by `apps/quick-capture`), `version.ts` |
| Security helpers | `seal.ts`, `takeover.ts` (each checked against its `*-vectors.json`) |
| Marketplace and templates | `marketplace/`, `templates/`, `widgets.ts`, `desk-layout.ts` |

The root export (`.`) is `src/index.ts`. Some files are reachable only by subpath, for example `@ensemble/shared-types/desk-layout`, `/save-merge`, `/page-schema` or `/workspace-tiles`; check `exports` in `package.json` before importing, and add a subpath there when an app needs a file the root leaves out.

## Generated files

- `page-schema.json` comes from the page editor: `pnpm --filter @ensemble/hub-web page-schema` after changing an editor extension.
- `workspace-tiles.generated.ts` comes from `apps/hub-web/e2e/assistant-tile-catalog.ts`.

Do not edit either by hand.

## Test

```bash
pnpm --filter @ensemble/shared-types test        # node:test through tsx
pnpm --filter @ensemble/shared-types typecheck
```

The `test` script lists its files one by one. A new `*.test.ts` here does not run until you add it to that list.
