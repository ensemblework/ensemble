# What Ensemble is today, from the code

Source: `Ensemblework/ensemble` at version 0.9.20, mainly `README.md`, `docs/00_PROJECT_OVERVIEW.md`, `docs/CONTEXT_BRIDGE.md`, `docs/03_MODULE_CONTEXT_ENGINE.md`, `docs/35_ENSEMBLE_NODE.md` and `docs/16_CODE_TAB.md`, plus live calls to the hosted Ensemble MCP.

## The product in one sentence

A workspace for tasks, pages, projects, people, meetings, files and code. Its saved relationships become context for a built-in assistant, for persistent AI teammates (Nodes), and for *your own* coding agents running on *your own* computer. The same context is exposed to any editor or AI app over MCP.

## Size and shape

| Fact | Value |
|---|---|
| Version | 0.9.20 (one version for web, API, desktop, CLI and quick capture) |
| Code | about 630k lines (TS, TSX, Python, Rust) across `apps/` and `packages/` |
| Docs | 43 guides, about 16k lines |
| Licence | FSL-1.1-MIT: free to use except to build a competing product; each release becomes MIT after 2 years |
| Stack | Next.js 15 Hub, Fastify and Prisma API, Postgres 16 with pgvector, Redis, a Python FastAPI model runtime, Tauri desktop and quick capture, a Node CLI |
| Hosting | API on a home server behind a Cloudflare Tunnel; Hub and landing site on Vercel; files in Azure Blob; docs on a Cloudflare Worker |
| Included AI | GPT-5 mini and GPT-4.1 mini, 20,000 credits per account per month, paid from Azure credits |

## Surfaces

| Surface | What it is | Closest competitor |
|---|---|---|
| **Today** | Profession desk: briefing, focus, triage, reminders, calendar, morning-brief routine | Notion home, Sunsama, Motion |
| **Board** | Kanban, custom page boards, labels, live agent status | Linear, Trello, Multica |
| **Tasks and pages** | Block editor, Markdown and LaTeX, co-editing, history, templates, exports | Notion, Craft |
| **Context** | People, identities, projects, repos, deliverables, and a graph view | Notion databases, Capacities, Tana |
| **Meeting notes** | Import from Teams, Meet, Zoom, files or pastes; actions become tasks; prep brief | Granola, Notion AI Meeting Notes |
| **Files** | Originals, previews, text extraction, edits that check the file's hash, PDF and slide annotation | Google Drive, Notion files |
| **Diagrams** | A source DSL that agents can write, visual editing, Mermaid import | Mermaid, Eraser, Excalidraw |
| **Plots** | Datasets, figure specs, code, exports | Observable, Hex (light) |
| **Whiteboard** | Excalidraw-based, up to five people at once (preview) | Excalidraw, tldraw, FigJam |
| **Hub assistant** | Typed tools across everything; Apply and Undo; multi-step workflows | Notion Agent, ClickUp Brain |
| **Runs and Needs me** | Queue, evidence, traces, and decisions waiting on you | Linear agent sessions, Devin |
| **Code tab** | An Orca-style ADE in the browser: threads with your own agent, diffs, terminal, review, team mode with up to 4 roles | Orca, T3 Code, Conductor, Codex app, Cursor Glass |
| **Ensemble Node** | Persistent AI teammates: direct chats, crews of up to 24, rooms shared with other people's nodes, memory, routines, computer use | OpenClaw, Hermes, Dots, Muse, Grok Bot |
| **Context Bridge (MCP)** | Hosted `/mcp` with OAuth or `ens_` keys: briefs, graph, search, files, write actions, connected apps | Notion MCP, Granola MCP, Supermemory |
| **CLI** | Terminal UI: tasks, chat with Claude Code, Codex or Cursor, runner service, `ensemble mcp` | T3 Code CLI, Multica CLI |
| **Desktop** | Tauri app, either the account in a window or fully local with PGlite | Notion desktop, Orca |
| **Quick capture** | Tray app on a global shortcut | Raycast notes, Things quick entry |
| **Phone app** (`ensemble-app`, separate repo) | Expo and React Native, iPhone in Expo Go: pages (TipTap), boards, projects, a `mobile` key. Ink and iPad are planned. | Notion, Linear and Orca mobile apps |
| **Ink (planned)** | Excalidraw-based ink in pages and diagrams, annotation, iPad pencil (`docs/stylus-drawing-*.md`) | Goodnotes, Notability, CollaNote |

## Real strengths

These are visible in the code.

1. **Briefs drawn from a linked work graph.** A task brief says where the work came from, who asked, the people and their roles, and related work. `ensemble_brief` and `ensemble_context` give any MCP agent the same view the assistant gets.
2. **Execution on the user's own machine and subscriptions.** Tasks can be assigned to Ensemble's agent, Claude Code, Codex, Cursor, GitHub Copilot, Grok Build, OpenCode, Gemini CLI, Antigravity, Mistral Vibe, Qwen Code or Kimi Code. Each run has a profile (model, thinking level, sandbox, network, git permissions, budget). Runs use worktrees when folders conflict, continue earlier sessions, and can run in the agent vendor's own cloud on the user's plan.
3. **Versioned turn packets.** A Code-tab session gets the run rules, profile, skills, project, a slice of the Context DB and acceptance criteria. Later turns get only what changed. Ensemble re-runs the checks the agent reports and keeps "finished", "checks passed", "accepted" and "PR opened" as separate states.
4. **Trust layer.** Apply and Undo; connected-app writes always wait for Apply; a hash-linked audit ledger; context fingerprints recorded per run; secrets sealed in the browser for the computer's key so a model never sees them; explicit refusal lists.
5. **Skills.** Versioned personal skills, a Library imported from GitHub or skills.sh with version checks and diffs, skills learned from finished work, and `ensemble_find_skill` for editors.
6. **Honest documentation.** Every surface lists its limits, and the MCP returns a "gaps" list. That is rare and builds trust with technical buyers.

## Gaps and weaknesses

These come from the code and from the live MCP's own gaps list.

| Gap | Why it matters | Evidence |
|---|---|---|
| **No semantic retrieval.** Search is ranked word matching plus graph links; the vector columns exist but are never filled | "Context for agents" competitors (Notion, Supermemory, Mem0) all use semantic and graph retrieval. A brief that misses a synonym looks dumb. | `docs/03` §5; live `ensemble_today` gaps |
| **No recording or transcription** | Notion shipped Notion Notetaker on 1 Dec 2026, and Granola owns this space. Ensemble relies on imports. | `docs/00` §11 |
| **Scheduled fetch is turned off** | Nothing pulls connected apps in the background (except the calendar), so context goes stale unless the user acts | `docs/03` §2 |
| **Production API runs on a home server** | A single point of failure, and a hard sell for teams or for selling into companies | `docs/00` §1 |
| **The phone app isn't publicly available.** `ensemblework/ensemble-app` (Expo SDK 58, iPhone only, portrait) runs in Expo Go: no App Store build and no iPad. A Node mobile app is a proposed task. | Orca, T3 Code, Conductor, Superset, Nimbalyst, Codex, Dots and Muse all have store apps for steering agents | `docs/stylus-drawing-feature-plan.md` (ensemble-app section); live task |
| **Keys can't act in shared spaces** | Weak for team adoption through MCP | `CONTEXT_BRIDGE.md` §4 |
| **Included AI is small models only** | Fine for routing, weak for a first impression | README |
| **Breadth** | 17 surfaces with deep options each. Onboarding cost is high, and every surface invites comparison with a focused leader | overall |
| **Stale landing page** | Visitors judge the product by an old story | you |

## What the live workspace shows

From `ensemble_today` in "Akash's space": open items include *Ensemble Cloud* (your subscription on an Ensemble VM), *importing from AI/agentic apps*, the *Node mobile app*, *Roles: a model per kind of delegated work*, *grouping runs by Context DB project*, and *moving hosting off Vercel to the home server*. Several of these line up with the recommendations in `04-how-to-stand-out.md`, and one (moving more onto the home server) points the opposite way.
