# Claude Code in this repo

@AGENTS.md

`AGENTS.md` (imported above) is the shared guide for every coding agent here: what Ensemble is, the repo map, setup, the checks for each area, conventions and the doc that goes with each part of the code. What follows only adds what is specific to Claude Code.

- **Docs move with the code.** If a change affects anything a doc describes, update the root `README.md`, the app's or package's `README.md`, or the matching file in `docs/` in the same change. `AGENTS.md` lists which doc goes with which code.
- **Find the right guide.** `docs/README.md` lists every guide; the table in `AGENTS.md` maps each part of the code to its guide; `ROADMAP.md` lists the open issues by area.
- **Read the area's README first.** Before editing `apps/<name>` or `packages/<name>`, read its `README.md`; it names the guide in `docs/` that describes the area.
- **MCP.** `.mcp.json` registers the local Context Bridge as the `ensemble` server. It runs `apps/context-bridge/dist/index.js`, so run `pnpm bridge:build` first, start the API (`pnpm dev`) and export `ENSEMBLE_BRIDGE_TOKEN` (an `ens_` key from the Hub). Without them the server reports a configuration error; the repo is still usable without it.
- **Skills.** `.agents/skills/` holds UI and React skills for agents working on this repo (not Ensemble's product skills, which are in `skills/`). Claude Code does not load that folder by itself: read the `SKILL.md` that fits before UI work in `apps/hub-web`, `apps/landing` or `apps/docs`.
- **Long commands.** `pnpm --filter @ensemble/hub-api test` runs several hundred test files; run `test:public` or a single file (`pnpm --filter @ensemble/hub-api exec tsx --test <file>`) while iterating.
- **Never** run `prisma migrate reset`, push `production` or `testing-live`, move `testing` unless the person asks for a test round, or dispatch deploy workflows.
