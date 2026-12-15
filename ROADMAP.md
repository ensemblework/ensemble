# Open work

This is an index of the **open GitHub issues**, grouped by area, so an agent or a person can see what is being discussed before changing that area. It is not a plan or a promise: an open issue can be dropped, changed or done differently. The issue itself is the source of truth, so read it (`gh issue view <n>` or the link) before building on it.

Snapshot: 2026-12-15. When an issue closes, remove its line in the same change; when you open one, add it under its area. Refresh the whole list with:

```bash
gh api 'repos/ensemblework/ensemble/issues?state=open&per_page=100' --jq '.[] | select(.pull_request | not) | "\(.number)\t\(.title)"'
```

## Ensemble Node, the Nodes tab and the Agents tab

Where it lives: Node's website is the separate `ensemblework/ensemble-node` repository; the Ensemble side is `apps/hub-api/src/node/` ([docs/35](docs/35_ENSEMBLE_NODE.md)) and the Code tab's agents ([docs/16](docs/16_CODE_TAB.md), [docs/41](docs/41_AGENT_SESSIONS.md)).

- [#495](https://github.com/ensemblework/ensemble/issues/495) Desktop app: a Nodes tab (enhancement)
- [#494](https://github.com/ensemblework/ensemble/issues/494) Ask a node from anywhere in Ensemble: records, search, task owners, one attention count (enhancement)
- [#493](https://github.com/ensemblework/ensemble/issues/493) Agents tab: show the agent sessions nodes start, with hand-offs both ways (enhancement)
- [#492](https://github.com/ensemblework/ensemble/issues/492) Nodes tab: render Node natively from shared code instead of an iframe (enhancement, needs design)
- [#491](https://github.com/ensemblework/ensemble/issues/491) Agents tab and Node: browser, terminal, sign-in and computer use both ways (enhancement)
- [#490](https://github.com/ensemblework/ensemble/issues/490) Nodes: take roles and skills from Ensemble (one catalogue for nodes, crews and Agents-tab teams) (enhancement, needs design)
- [#476](https://github.com/ensemblework/ensemble/issues/476) Node: decision questions that time out pick the recommended option and leave a missed decision (enhancement)

## Skills, roles and teams

Where it lives: [docs/04](docs/04_MODULE_SKILL_FORGE.md), `packages/skill-library`, `apps/hub-api/src/skills/`, `apps/hub-api/src/roles/`.

- [#461](https://github.com/ensemblework/ensemble/issues/461) Skills library, roles and find-skill: system design and phases (enhancement)
- [#481](https://github.com/ensemblework/ensemble/issues/481) Teams and skills: follow-ups after the first release (enhancement)
- [#412](https://github.com/ensemblework/ensemble/issues/412) Agents: see and control the skills and MCP tools a thread gets (bundled ensemble-* skills, personal skills, custom MCP)
- [#355](https://github.com/ensemblework/ensemble/issues/355) Skills: import or install skills from common sources (future) (enhancement)
- [#311](https://github.com/ensemblework/ensemble/issues/311) Roles (beta): a model per kind of delegated work, set in run profiles (enhancement, needs design)

## Agent context and tools

Where it lives: [docs/30](docs/30_ENGINES.md), [docs/41](docs/41_AGENT_SESSIONS.md), [CONTEXT_BRIDGE](docs/CONTEXT_BRIDGE.md).

- [#399](https://github.com/ensemblework/ensemble/issues/399) Agents: a thread in an Ensemble project gets that project's working context (open tasks, meetings, decisions)
- [#313](https://github.com/ensemblework/ensemble/issues/313) Runs and Code tab: nest child runs and group by Context DB projects and repos (enhancement, needs design)
- [#304](https://github.com/ensemblework/ensemble/issues/304) Tools: local (stdio) MCP servers on a paired computer and user-defined non-MCP tools
- [#266](https://github.com/ensemblework/ensemble/issues/266) Cursor app support: show Ensemble's sessions in the Cursor app (research and options)
- [#264](https://github.com/ensemblework/ensemble/issues/264) Retest agent app detection, Set up and app filing on Linux and Windows

## Cloud runs and usage

Where it lives: [docs/43](docs/43_CLOUD_RUNS.md), [docs/30 §8.1](docs/30_ENGINES.md#81-your-plans-usage).

- [#451](https://github.com/ensemblework/ensemble/issues/451) Desktop app: catch up with cloud runs (report cloudRuns, local starter in Assign, GUI PATH, Claude hand-off)
- [#450](https://github.com/ensemblework/ensemble/issues/450) Cloud runs: show and check each agent's separate cloud quota (Copilot Actions minutes, Cursor cloud spend)
- [#354](https://github.com/ensemblework/ensemble/issues/354) Usage: show the limits of the person's own AI apps (session, weekly, monthly, credits) (enhancement, needs design)
- [#265](https://github.com/ensemblework/ensemble/issues/265) Cloud runs: let a task run in the agent's own cloud when the plan includes it (later)

## Sandbox and the Judge

Where it lives: [docs/24](docs/24_DESKTOP_SANDBOXING.md), `apps/hub-api/src/workspace/sandbox/`.

- [#482](https://github.com/ensemblework/ensemble/issues/482) Judge: remaining shell-reading limits, and the OS sandbox as the default guarantee (enhancement, needs design)
- [#301](https://github.com/ensemblework/ensemble/issues/301) Investigate sandbox beta denials and plan lightweight cross-platform hardening (needs design)

## Desktop control, tested on real machines

Where it lives: [docs/25 §11](docs/25_REMOTE_TASKS_ON_YOUR_COMPUTER.md#11-desktop-control-on-the-computer).

- [#329](https://github.com/ensemblework/ensemble/issues/329) Test desktop control on a real Windows PC (0.9.1): Notepad, Notion from the Microsoft Store, UAC handoff and the Windows checklist
- [#323](https://github.com/ensemblework/ensemble/issues/323) Test desktop control on a real Mac (0.9.0): Reminders, Clock alarm and the macOS checklist

## Web search

Where it lives: [docs/11](docs/11_HOW_THE_ASSISTANT_WORKS.md#reading-the-web).

- [#453](https://github.com/ensemblework/ensemble/issues/453) Local web search: DuckDuckGo and Mojeek stay paused for hours once they flag a computer

## Hosting, infrastructure and connectors

Where it lives: [docs/01 §8](docs/01_TECH_STACK_AND_ENVIRONMENT.md#8-ci-and-deploys). Operator details stay in `private/`.

- [#287](https://github.com/ensemblework/ensemble/issues/287) Tracking: Vercel upload limit, the test site, the next release and moving the web apps to the home server (chore, blocked)
- [#286](https://github.com/ensemblework/ensemble/issues/286) Host the websites on the home server instead of Vercel
- [#484](https://github.com/ensemblework/ensemble/issues/484) Production API unavailable with Cloudflare Tunnel error 1033; gateway HTML shown in Agents
- [#312](https://github.com/ensemblework/ensemble/issues/312) Ensemble Cloud: run a person's own subscription on an Ensemble VM (design) (enhancement, needs design)
- [#302](https://github.com/ensemblework/ensemble/issues/302) Research a least-privilege Google Workspace connector rollout and maintainer setup (needs design)

## Open pull requests

Not merged yet, so their changes are not on `main`. List them with `gh api 'repos/ensemblework/ensemble/pulls?state=open' --jq '.[] | "\(.number)\t\(.title)"'`.

- [#612](https://github.com/ensemblework/ensemble/pull/612) ci: remove the check workflows; deploy main and testing on push
- [#293](https://github.com/ensemblework/ensemble/pull/293) Self-host the Hub on the home server without dropping Vercel
- [#285](https://github.com/ensemblework/ensemble/pull/285) Plan: host the websites on the home server instead of Vercel
