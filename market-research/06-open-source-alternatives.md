# Open-source apps to learn from (and what Ensemble can take)

Written 10 December 2026. Stars and licences are as reported by the sources in `05-sources.md` (mostly September–December 2026). **Check the repo's LICENSE file before copying anything.** Several projects changed licence recently, and directories disagree.

---

## 0. Read this first: what Ensemble's licence allows you to copy

Ensemble is **FSL-1.1-MIT** (source-available, becoming MIT after 2 years). What you can do with another project depends on *its* licence:

| Their licence | Can you copy their code into Ensemble? | What to do |
|---|---|---|
| **MIT, Apache-2.0, BSD, ISC** | ✅ Yes | Keep their copyright notice (in `THIRD_PARTY_NOTICES`, which the repo already has). For Apache-2.0, also keep any NOTICE file and mark changed files. |
| **MPL-2.0, EPL-2.0** (file-level copyleft) | ◐ As a dependency, or by copying whole files | Files you copy or change stay under MPL or EPL and must be published. Don't mix their lines into your own files. |
| **GPL-2/3, AGPL-3** | ❌ Not into the FSL codebase | Copying would force Ensemble under (A)GPL. **Use for ideas only**: read the UX, data model and docs, then write your own code without pasting. Running it as a separate service you talk to over an API is possible, but AGPL obligations then apply to that service. |
| **Source-available** (ELv2, BSL, FSL, PolyForm, the tldraw licence, Anytype's ASAL, the Planka Community licence) | ❌ No | Ideas only. Some forbid exactly what Ensemble does (a competing hosted product). |

*This is a practical guide, not legal advice.* For anything you plan to ship, check the specific file's licence header too, because some repos mix licences (for example an MIT core with AGPL or "EE" folders).

**Legend used below**
- **Take:** ✅ copy or adapt code (permissive) · 💡 ideas only (copyleft or source-available) · 📦 use as a dependency
- **Fit:** where it would land in Ensemble (Node, Pages, Board, Code, Context, Ink, Today)

---

## 1. Persistent agents: models for Ensemble Node

The commercial benchmarks to beat are OpenAI Dots, Meta Muse, xAI Grok Bot, **Claude Duet** (Anthropic, research preview from 21 Oct 2026, proactive and messages you first, US Pro and Max) and Google Gemini Spark. Their open-source counterparts:

| Project | Licence | Size / status | What it does well | Take | What Ensemble Node should learn from it |
|---|---|---|---|---|---|
| **OpenClaw** (`openclaw/openclaw`) | Verify (reported as MIT by most sources; one lists "Other") | The most-starred agent project on GitHub. About 395k stars (22 Nov 2026), 20+ chat channels, native apps on 5 platforms | Lives in WhatsApp, Telegram, iMessage, Slack and Discord; persistent memory; full computer access; a huge skill ecosystem | ✅ if MIT (verify) | **Meet people where they chat.** Add a Node gateway for Telegram, WhatsApp and Slack so people can message their node without opening Ensemble. Copy its *channel adapter* pattern. **Avoid its security model**: OpenClaw's exposed instances leaked keys. |
| **Hermes Agent** (Nous Research) | MIT | About 265k stars (Nov 2026); Nous raised $75M | A closed learning loop: it writes skills from finished tasks, improves them during use, nudges itself to save knowledge, keeps SQLite FTS5 recall across sessions, and models the user with Honcho; cron jobs; subagents; an 8-layer security model | ✅ | **Skill learning** is exactly what Ensemble's "Learned" skills and the stub `apps/skill-forge` aim at. Study Hermes's skill-creation trigger, its self-nudge prompt, and its `memory.md` / `user.md` split. Also look at its six terminal backends (local, Docker, SSH and so on). |
| **NanoClaw** (`qwibitai/nanoclaw`) | Open source (verify) | Small TypeScript rewrite; Docker partnership | Minimal footprint; agents run in containers | ✅ if permissive | A lightweight, container-isolated runner design for Node jobs on a paired computer |
| **IronClaw** (`near/ironclaw`) | Open source (verify) | Rust | No plaintext credentials; tools sandboxed in WASM | 💡/✅ | A **credential vault and WASM tool sandbox**, a model for finishing Ensemble's OS-sandbox beta |
| **Moltis** | Open source (verify) | Rust, about 3k stars | Sandboxed commands, passkey auth, OpenClaw import | 💡 | An "import from OpenClaw" path, so Ensemble Node can win switchers |
| **ZeroClaw, TinyClaw, nanobot, QwenPaw (CoPaw)** | Various | Small | Minimal personal agents; TinyClaw gives each agent an isolated workspace | 💡 | Reference designs for a slim "Node runner" |
| **Goose** (now `aaif-goose/goose`, Linux Foundation) | Apache-2.0 | About 54k stars (Sept 2026), 500+ contributors | General agent with a desktop app, CLI and API; MCP-native with 70+ extensions; recipes; local models | ✅ | **Recipes** (shareable agent workflows) map onto Ensemble routines and skills. The extension manager UX is worth borrowing. Good ACP and MCP reference code. |
| **OpenHands** | MIT (core) | Large | Self-hosted control centre for coding agents; sandboxed runtimes | ✅ (core only) | Docker sandbox runtime and event-stream design for cloud runs |
| **Open Interpreter** | AGPL-3 (verify) | About 64k stars | Natural-language computer control | 💡 | Desktop-control UX |
| **browser-use** | MIT | About 108k stars | Browser automation for agents | ✅/📦 | Could power Node's browsing on a paired computer |
| **Suna (Kortix)** | ELv2 (source-available) | — | Generalist agent | 💡 | UI ideas only |
| **Agent Zero, AutoGen, CrewAI, LangGraph** | Mostly MIT or Apache | — | Multi-agent frameworks | ✅/📦 | Crew and lead-agent planning patterns (Ensemble already has crews) |

**Top features to take for Node:** (1) chat-app gateways (OpenClaw), (2) a self-improving skill loop (Hermes), (3) a credential vault and WASM tool sandbox (IronClaw), (4) recipes and an extension marketplace (Goose), (5) proactive "messages you first" briefs (Claude Duet). Ensemble already has the morning brief, so extend it to event-driven nudges.

---

## 2. Notion-like workspaces: models for Pages, Databases and Context

| Project | Licence | Size / status | Strength | Take | For Ensemble |
|---|---|---|---|---|---|
| **AppFlowy** | AGPL-3.0 | About 70k stars | The closest Notion clone: blocks, **databases** (grid, board, calendar), AI with your own key; Flutter and Rust | 💡 | Ensemble's biggest Notion gap is **databases**: typed properties, views and formulas. Study AppFlowy's database model and view switcher, but don't copy its code. |
| **AFFiNE** (BlockSuite editor) | Reported as MIT by some directories and as custom or open core by others: **verify per package** | About 68k stars | Docs and **edgeless whiteboard on one canvas**, local-first CRDT sync | ✅ if MIT (verify each package) | The "page ↔ canvas" toggle is directly relevant to the stylus plan; so is its Yjs-based local-first sync. |
| **Docmost** | AGPL-3.0 core | About 20–22k stars | Confluence or Notion-style wiki with permissions and real-time editing | 💡 | Space and permission UX, page tree |
| **Outline** | BSL 1.1 (source-available) | About 38–40k stars | Polished team wiki and search | 💡 | Search UX and the slash menu feel |
| **Anytype** | Any Source Available Licence (not OSI) | — | Local-first objects and types, P2P sync | 💡 | **Typed objects and relations**, the closest idea to Ensemble's Context graph. Study its "Types and Relations" UX. |
| **Logseq** (DB version) | AGPL-3.0 | About 46k stars | Outliner, block references, graph | 💡 | Block references and backlinks inside pages |
| **SiYuan** | AGPL-3.0 | — | Block-level references, local-first | 💡 | Block embeds |
| **Joplin** | AGPL-3.0 (server has extra terms) | — | Offline notes, E2E sync | 💡 | E2E-encrypted sync design |
| **Notesnook** | GPL-3.0 | About 15k stars | Private, E2E-encrypted notes | 💡 | Encryption UX |
| **Trilium Next, Zettlr, Obsidian (closed)** | AGPL / GPL / proprietary | — | Knowledge bases | 💡 | Obsidian's plugin ecosystem and local Markdown files are the bar for "your data is yours" |
| **Huly** | EPL-2.0 | — | Linear + Notion + Slack all in one | ◐ (file-level) | Proof that "all-in-one" is hard. Its chat-plus-issues-plus-docs linking is worth a look. |

### Editor and sync building blocks (mostly permissive, so usable)
| Library | Licence | Use in Ensemble |
|---|---|---|
| **Tiptap** core and **ProseMirror** | MIT | Already used by the phone app's page editor. Tiptap Pro extensions are paid. |
| **Lexical** (Meta) | MIT | Alternative editor engine |
| **BlockNote** | MPL-2.0 core (some "xl" packages GPL or commercial; verify) | Notion-style blocks on top of Tiptap. Use the core as a dependency. |
| **Yjs**, **Automerge**, **Loro** | MIT | CRDTs for offline and local-first sync, and for co-editing beyond the current POST-plus-SSE approach |
| **Hocuspocus** | MIT | A Yjs WebSocket server (Ensemble chose SSE; worth revisiting if you need offline merge) |

**Top features to take for Pages:** (1) **databases with views** (AppFlowy and Notion ideas), (2) **typed objects and relations** in the Context graph (Anytype ideas), (3) **block references and backlinks** (Logseq ideas), (4) **local-first CRDT sync** (Yjs or Loro libraries, AFFiNE as reference).

---

## 3. Linear-like issue tracking and agent boards: models for Board and Runs

| Project | Licence | Size / status | Strength | Take | For Ensemble |
|---|---|---|---|---|---|
| **Multica** (`multica-ai/multica`) | Verify | Growing fast; cloud plus self-host; CLI daemon | **Agents as teammates on a board**, Squads with a leader agent, Autopilots, compounding skills; works with Claude Code, Codex, Copilot CLI, OpenClaw, OpenCode, Hermes, Gemini, Pi, Cursor Agent, Kimi and Kiro | ✅ if permissive (verify) | The nearest twin. Study its **Squads routing** ("@FrontendTeam"), how agents comment and raise blockers on issues, and its `multica setup` one-command onboarding. |
| **Plane** | AGPL-3.0 | About 61k stars, monthly releases | The closest Linear clone: cycles, modules, views, pages, triage; now adding AI agents | 💡 | Cycles and modules, keyboard-first UX, triage inbox, an API others integrate with |
| **"It's a Plan"** | AGPL-3.0 | About 2k stars | Projects and **AI agents on one self-hosted board** | 💡 | A small, direct competitor to watch |
| **OpenProject** | GPL-3.0 | About 16k stars | Gantt, portfolio, time tracking | 💡 | Gantt and timeline view |
| **Leantime** | AGPL / GPL | — | Goals and strategy for non-PMs | 💡 | Goal → project → task hierarchy |
| **Taiga, Redmine** | MPL / GPL | Mature | Scrum, issues | 💡 | — |
| **Focalboard** | MIT / AGPL mix | Dormant since May 2026 (moved to the community org) | Trello and Notion board | ✅ MIT parts | Not worth adopting; a warning about maintenance |
| **Vibe Kanban** (Bloop) | Apache-2.0 | Company shut down Apr 2026; community-maintained | A kanban card is an agent run in a worktree | ✅ | Card → agent run → diff review flow. Copyable, but Ensemble already has this. |
| **Macro (Tasks / Docs / Email)** | AGPL-3.0 | About 4k stars | Markdown docs wired into tasks, email and agents | 💡 | Similar thesis to Ensemble. Watch it. |

**Top features to take for Board:** (1) cycles and sprints plus a **triage inbox** (Plane ideas), (2) **squads with a lead agent** visible on the board (Multica), (3) agent **comments and blocker states** as first-class card activity (Multica and Linear), (4) Gantt and timeline (OpenProject ideas).

---

## 4. Agentic development environments: models for the Code tab, Runs and CLI

| Project | Licence | Size / status | Strength | Take | For Ensemble |
|---|---|---|---|---|---|
| **T3 Code** (`pingdotgg/t3code`) | MIT | Over 200k users; 20k+ stars (Aug 2026); alpha | A Node WebSocket server wraps the CLIs of Codex, Claude Code, Cursor, Grok, OpenCode and Antigravity, and serves web, desktop and **mobile** clients; any server reachable from the phone | ✅ | **Its provider event-normalisation layer** (each CLI's stream becomes one event model) and the **remote mobile client** are directly reusable for Ensemble's Code tab and phone app. |
| **Orca** (`stablyai/orca`) | MIT | About 6.3k commits; ships daily | Parallel worktrees, Ghostty-class WebGL terminals, **Design Mode** (click a UI element to send its HTML, CSS and screenshot to the agent), annotating AI diffs, GitHub and Linear native, SSH worktrees, account switching and usage, **mobile companion**, a scriptable CLI | ✅ | Ensemble's Code tab is already modelled on Orca. Next to take: **Design Mode**, **diff-line comments sent back to the agent**, and **account hot-swap**. |
| **Emdash** (`generalaction/emdash`, YC W26) | Apache-2.0 | 20+ agent providers; 60k+ downloads (Mar 2026) | Tickets from Linear, GitHub, Jira, GitLab and Asana go straight to an agent in a worktree; SSH; PR and CI view | ✅ | **Ticket importers** (Linear, Jira, GitHub) into a run, and their provider registry for 20+ CLIs |
| **Vibe Kanban** | Apache-2.0 | Community-maintained | Board over agent runs | ✅ | See §3 |
| **Nimbalyst** (successor to Crystal) | Open source (verify) | iOS app with push-on-input | Session kanban, **visual editors for agent artifacts** (mockups, diagrams, specs, sheets) | ✅ if permissive | Matches Ensemble's "artifacts agents can edit" bet, so study its artifact editors |
| **Claude Squad, Agent Orchestrator, Gas Town, Baton, Bernstein, Agent Kanban, crystl** | Mostly MIT or Apache (verify) | Smaller | tmux, worktree and fleet patterns; CI-failure loops (Agent Orchestrator) | ✅ | Agent Orchestrator's **automatic CI-failure repair loop** fits Ensemble's "checks run again" step |
| **Superset** | ELv2 (source-available) | — | Workspace for any CLI agent, remote hosts, MCP | 💡 | UX ideas only |
| **OpenCode, Kilo Code, Cline, Roo Code, Aider, Zed** | MIT or Apache (mostly) | Large | Coding agents and editors | ✅/📦 | ACP and MCP client code; Zed's agent panel UX |
| **Grok Build** | Open-sourced Jul 2026 (verify licence) | — | xAI's coding-agent harness and TUI | ✅ if permissive | Harness reference |

**Top features to take for Code:** (1) a **mobile remote** for runs (T3 Code client pattern), (2) **Design Mode** and **diff-line comments sent back to the agent** (Orca), (3) **ticket → worktree** importers (Emdash), (4) a **CI-failure repair loop** (Agent Orchestrator), (5) **account and plan hot-swap** (Orca).

---

## 5. Context, memory and knowledge layers: models for the Context Bridge

Ensemble's biggest technical gap is that **there is no semantic retrieval** (the vector columns are never filled). These projects close it:

| Project | Licence | Size | Approach | Take | For Ensemble |
|---|---|---|---|---|---|
| **Mem0** | Apache-2.0 | About 65k stars | Facts pulled from conversations into vectors (graph on Pro); MCP server | ✅/📦 | Simplest path to "remember facts about the user" for Node memory |
| **Graphiti** (Zep) | Apache-2.0 | About 31k stars | **Temporal knowledge graph**: facts with valid-from and valid-to | ✅/📦 | The best match for Ensemble's graph. Adds *when* a relationship was true ("Alice owned this project until March"). Strongly recommended. |
| **Cognee** | Apache-2.0 | About 26–31k stars | Vector plus graph from documents; remember, recall, forget and improve; **Claude Code hooks plugin** | ✅/📦 | Its hook set (SessionStart, UserPromptSubmit, PostToolUse, PreCompact) is a template for **automatic context injection into Claude Code** from Ensemble |
| **Letta** (formerly MemGPT) | Apache-2.0 | About 25k stars | Agents manage their own tiered memory | ✅/📦 | Memory blocks for Node; useful for long-running crews |
| **Hindsight** (Vectorize) | MIT | About 23k stars | Explicit graph; tops benchmarks | ✅/📦 | Benchmark harness to measure Ensemble briefs |
| **Supermemory** | Verify (MCP server stated as open source) | Fast-growing | Memory and context layer; one-command MCP install for Claude Code, OpenCode, OpenClaw and Hermes | ✅ if permissive | **Copy its install UX**: `npx install-mcp … --oauth=yes`. Ensemble's `ensemble mcp setup` should feel that easy. |
| **MemOS, memU, Honcho** | Various | — | Memory OS and user modelling | 💡/✅ | Honcho's user modelling, which Hermes uses |
| **Lore** (Notion) | MIT | — | Shared agent memory in a Notion page via MCP (context, memory, fact, decision, task, procedure) | ✅ | Its **tool vocabulary** is a clean model for Ensemble's MCP: a decisions log, procedures and pinned facts |
| **Basic Memory, Khoj, AnythingLLM, Onyx (Danswer), RAGFlow, LightRAG** | Various (AGPL, MIT, Apache; verify) | — | Local knowledge bases and RAG | 💡/✅ | Khoj (AGPL) is personal AI search; LightRAG (MIT) is a cheap graph-RAG for briefs |
| **Context7** | Verify | — | Up-to-date library docs for agents | 📦 | Already connectable as a vendor MCP in Ensemble |

### Meeting capture (Ensemble has no recorder)
| Project | Licence | Strength | Take | For Ensemble |
|---|---|---|---|---|
| **Meetily** | MIT (community edition) | Local Whisper or Parakeet transcription plus summaries; Windows, macOS and Linux; about 11k stars | ✅ | **Best candidate to embed** for local meeting capture in the desktop app and CLI, so no audio leaves the machine. It fits Ensemble's privacy story. |
| **anarlog** (formerly Hyprnote, YC S25) | Conflicting reports: MIT community app vs GPL-3.0. **Verify.** | On-device "open-source Granola"; no bot joins the call | ✅ only if MIT | UX reference for notes-plus-transcript in one pad |
| **Whisper, whisper.cpp, Parakeet** | MIT / Apache | Speech-to-text models | ✅/📦 | Engines under any capture feature |

**Top features to take for Context:** (1) **hybrid retrieval** (Postgres pgvector plus word search plus graph distance; LightRAG as a pattern), (2) **temporal edges** (Graphiti), (3) **auto-injection hooks for Claude Code** (Cognee), (4) **one-command MCP install** (Supermemory), (5) **local meeting capture** (embed Meetily).

---

## 6. Handwriting and stylus notes: for the planned Ink and Whiteboard work

Ensemble's plan (`docs/stylus-drawing-feature-plan.md`, `stylus-drawing-build.md`) builds on **Excalidraw (MIT)**: ink in pages and `/diagrams`, a Whiteboard tab, annotating PDFs, pictures and slides, and an iPad app later. The commercial bar is **Goodnotes** (whiteboards, text docs, AI with an AI Pass add-on, meeting transcription), **Notability** (audio synced to ink, "Learn" flashcards), **CollaNote** (free, student planning), **Noteshelf 3** (multilingual handwriting recognition), **Nebo** (ink → text), **OneNote** and Apple **Freeform**.

| Project | Licence | Platform | Strength | Take | For Ensemble |
|---|---|---|---|---|---|
| **Excalidraw** | MIT | Web / React | Hand-drawn canvas, collaboration, libraries | ✅ (already chosen) | — |
| **perfect-freehand** | MIT | JS | **Pressure-sensitive stroke outlines** (what tldraw used) | ✅ | Better pen feel than Excalidraw's default freedraw; good for the "notes" tool row |
| **Quickdraw** (`quickdrawjs/quickdraw`) | MIT (new, verify maturity) | React, **React Native**, JS | Infinite-canvas SDK with pressure ink; a tldraw alternative | ✅ | Could be the **native iPad ink engine** for `ensemble-app`, which the plan says is missing |
| **tldraw** | tldraw licence (source-available; production needs a key; watermark or paid) | React | Best-in-class canvas SDK, MCP app | ❌ code / 💡 ideas | Ideas only unless you buy a licence |
| **Saber** | GPL-3.0 | Flutter (all platforms) | A notes app *built for handwriting*; self-hostable sync; highlighter that works with text and equations | 💡 | Notebook and page UX for the iPad |
| **Xournal++** | GPL-2.0 | C++ / GTK | PDF annotation, LaTeX, layers; the most popular OSS GoodNotes alternative | 💡 | PDF-annotation tool set (Ensemble plans annotation) |
| **Rnote** | GPL-3.0 | Rust / GTK | Vector sketching and notes, very smooth | 💡 | Stroke smoothing and rendering ideas |
| **Linwood Butterfly** | AGPL-3.0 (verify) | Flutter | Notes and canvas | 💡 | — |
| **OpenBoard, Lorien, SpeedyNote, Drawpile** | GPL (mostly) | Desktop | Whiteboard, infinite canvas, fast ink on cheap hardware | 💡 | Performance ideas |
| **AFFiNE edgeless** | Verify | Web | Docs ↔ canvas | ✅ if MIT | Page ↔ canvas switch |

**Top features to take for Ink:** (1) **pressure ink via perfect-freehand** (MIT), (2) **handwriting → text and search** (Nebo and Goodnotes ideas; could use the model already attached to a run, since the plan keeps OCR model-side), (3) **audio synced to ink** (the Notability idea, combined with Meetily capture), (4) **notebook paper templates and a planner marketplace** (Goodnotes, CollaNote), (5) an **RN ink engine** for the iPad app (Quickdraw, MIT, verify).

---

## 7. Tasks, boards and planners: for Today, Board and Routines

Commercial bar: Todoist, TickTick, Things, **Sunsama** and **Motion** (AI time-blocking), Akiflow, Amie and Morgen (calendar-first), Reclaim.

| Project | Licence | Size | Strength | Take | For Ensemble |
|---|---|---|---|---|---|
| **Super Productivity** | MIT | About 20–24k stars, very active | Offline-first tasks plus **time tracking**, Pomodoro, a daily planner, **imports issues from Jira, GitHub, GitLab and 9 more trackers** and sends worklogs back | ✅ | **The best copy target for Today.** Take its issue-provider adapters and its daily-planning and timeboxing flow. |
| **Vikunja** | AGPL-3.0 (no CLA) | About 4.5k stars | Lists, Kanban, Gantt, table; full REST API; OIDC | 💡 | View switcher (list, board, Gantt, table) |
| **Planka** | Planka Community licence (source-available; Pro is closed) | About 12k stars | Real-time Trello-like board | ❌ / 💡 | — |
| **Wekan** | MIT | About 21k stars | Trello-like, very active | ✅ | Swimlanes |
| **Kanboard** | MIT | About 10k stars | Minimal kanban, plugins | ✅ | WIP limits, automatic actions |
| **Kan (kan.bn)** | Verify | About 5k stars | Modern Trello alternative | ✅ if permissive | — |
| **Tasks.org, Taskwarrior, todo.txt tools, Planify, WeekToDo** | GPL / MIT | — | Mobile and CLI tasks, weekly planner | 💡/✅ | Taskwarrior's CLI grammar for `ensemble task …`; WeekToDo's weekly view |

**Top features to take for Today and Board:** (1) **timeboxing and a daily planning ritual** (Sunsama ideas, Super Productivity code), (2) **time tracking and worklogs** (Super Productivity), (3) **issue-provider adapters** (Super Productivity, Emdash), (4) **AI auto-scheduling into the calendar** (Motion and Reclaim ideas; Ensemble already reads calendars).

---

## 8. Shortlist: the 12 open-source things most worth taking first

| # | What | From | Licence | Why first |
|---|---|---|---|---|
| 1 | Hybrid semantic retrieval (pgvector plus word search plus graph) | LightRAG, Cognee, Graphiti patterns | MIT / Apache | Fixes the biggest gap in briefs |
| 2 | Temporal edges on the Context graph | Graphiti | Apache-2.0 | "Who owned this, when", which no workspace has |
| 3 | Claude Code hooks that inject the Ensemble brief automatically | Cognee plugin pattern | Apache-2.0 | Brings the context loop to where builders already work |
| 4 | One-command MCP install with OAuth | Supermemory | Verify | Cuts setup friction |
| 5 | Provider event normaliser plus mobile remote client | T3 Code | MIT | Faster to a real phone app for runs |
| 6 | Design Mode and diff-line comments sent back to the agent | Orca | MIT | High-delight Code-tab features |
| 7 | Ticket → worktree importers (Linear, Jira, GitHub) | Emdash | Apache-2.0 | Interop instead of migration |
| 8 | Self-improving skill loop | Hermes Agent | MIT | Finishes Skill Forge, which is a stub today |
| 9 | Chat-app gateways for Node (Telegram, WhatsApp, Slack) | OpenClaw (verify licence) | Verify | Node reachable anywhere |
| 10 | Local meeting capture | Meetily | MIT | Closes the meeting gap privately |
| 11 | Pressure ink | perfect-freehand | MIT | Better stylus feel |
| 12 | Daily planner, time tracking and issue adapters | Super Productivity | MIT | Makes Today a daily habit |

**Ideas only (copyleft or source-available), but important to study:** AppFlowy databases, Anytype types and relations, Plane cycles and triage, Logseq block references, Saber and Xournal++ notebook UX, Vikunja views.
