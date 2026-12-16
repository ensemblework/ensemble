# context-bridge

Ensemble's MCP server for editors and AI apps (Claude Code, Codex, Copilot, Cursor, VS Code, Windsurf, Claude Desktop…). It lets an agent read task briefs, search saved work and follow links between records, and, with a key that allows it, make changes and use connected apps. It never holds model keys or opens the database: every call goes to hub-api's `/api/bridge` routes.

Package name `@ensemble/context-bridge`. The same server is reached three ways: hosted at `https://api.ensemblework.com/mcp` (served by hub-api, `apps/hub-api/src/routes/mcp.ts`), through the CLI's `ensemble mcp`, and from this folder. The full guide, tools and grants: [`docs/CONTEXT_BRIDGE.md`](../../docs/CONTEXT_BRIDGE.md).

## Run from source

```bash
pnpm bridge:build                        # tsc -> dist/
export HUB_API_URL=http://127.0.0.1:4000
export ENSEMBLE_BRIDGE_TOKEN=ens_...     # a key from Connect your apps (/connect) in the Hub
pnpm bridge:start                        # stdio
pnpm bridge:http                         # loopback HTTP
```

Editor configurations to copy are in `clients/` (`claude-code.mcp.json`, `codex.config.toml`, `copilot-cli.mcp.json`, `cursor.mcp.json`, `vscode.mcp.json`, `windsurf.mcp.json`, `claude-desktop.mcp.json`, `http.mcp.json`). The repo's own `.mcp.json`, `.cursor/mcp.json` and `.vscode/mcp.json` point at `dist/index.js` here.

## Layout

| Path | What |
|---|---|
| `src/index.ts` | Entry: stdio, or HTTP with `--http` |
| `src/server.ts` | `buildServer`: tools and resources for stdio and ordinary static keys |
| `src/catalog.ts` | `buildCatalogServer`: the named-tool profile hosted OAuth uses |
| `src/hub.ts`, `src/config.ts` | hub-api client and configuration |
| `src/skills.ts` | Skill tools; `src/skills-extension.ts` the MCP skills extension (`skills/list`, `skills/get`) for `ensemble mcp`; `src/files.ts`, `src/git.ts`, `src/spaces.ts` the rest of the reads |
| `clients/` | Sample editor configurations |
| `test/`, `scripts/` | Tests against a mock hub; `smoke.ts`; `live-e2e.ts` against a running API |

## Test

```bash
pnpm bridge:verify      # hub-api's test:bridge, then typecheck, test, build and smoke here
pnpm bridge:e2e         # scripts/live-e2e.ts against a running API
```
