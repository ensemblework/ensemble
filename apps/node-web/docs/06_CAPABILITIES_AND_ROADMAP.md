# 06 · Capabilities and roadmap

Plan, 19 Oct 2026. Bar set by the owner: **at least Grok Bot + ChatGPT Dots combined, plus more — especially in task management, delegation and using Ensemble.** Sources: [Grok Bot](research/grok-bot.md), [Dots](research/chatgpt-dots.md). Phases: [01 §7](01_IMPLEMENTATION_GUIDE.md#7-phases).

## 0. What v0 already covers

The matrix below was written before v0 and its phase labels (P0–P4) are the original plan. v0 ships these rows today: persistent named nodes with signature avatars (shape, colour and eyes) and instructions (unique names); many nodes per person (24); nodes from scratch or from templates, each with its own handle, look and instructions, and crews built from suggestions and existing nodes; choosing the chat model (included models, own API keys, AI plans on a paired computer); terminal, files and coding agents on your own computer and subscriptions (several computers): the node drives agent sessions itself, starting one, queueing the next message, steering or replacing the run going on and stopping it, chooses the session for the line of work, and keeps to its own sessions, with the work off the board unless you ask for a task; plus opt-in read-only file reads in shared folders; pausing a node, which stops its runs and says what it stopped; every question to you on a card in the chat where the node is talking (Ensemble and the CLI can answer it too), folded into a checkpoint once answered, including your computer's first use of a folder (the lasting answer first, so you are asked once per folder), your agent's own calls on your AI plan (changes in a folder, an address, a program or an unknown tool, a call that names no path: exactly Ensemble's answers, each one press), an app on your screen or the node's own agent screen (a password manager, settings, a terminal, a banking app, or your own pointer and keyboard: this mission or not), a stuck step of a plan after its lead's re-plan turn (try again or finish without it, one press), the permissions and questions of the agent runs a node starts, and commands run as administrator with your password sealed for that computer; secrets typed into a secure box, encrypted in the browser for the computer's own key, and used by runs as `$NAME` or by reference only; sign-ins and human checks handed to you on a card when a node's or a run's browser needs your account or a person (Sign in here: the page from your computer in a remote view on your phone or laptop, encrypted end to end, with Open on your phone as a QR code, where Google sign-in, codes, approvals and "press and hold" checks work; the window on the computer; the login saved there; or typed on the card encrypted for that computer, with a code the site asks for after it sealed the same way), seen through by the computer itself, the tab paused for everyone else until then; temporary helpers (read-only by default, or allowed their own agent session), each a step of its parent's plan, whose rooms show as threads (brief and report) under the message that asked, in the conversation they were asked in, and which you can keep as lasting nodes, with how many may work at once per node; nodes that make nodes and crews when asked, proposing them on a card first unless you let them; routines: work a node does on a schedule in any time zone, when tasks or pages change in Ensemble, or when a webhook calls, reporting always, only when something needs you, or never, with Run now, pause, a history of runs and each run's card; a fast default model at low thinking; rooms with other people (requests to join, 1–3 nodes each with a lead, up to 5 people, the creator included), each with a shared Room and every person's own My crew: only a lead you name answers in the Room, within its owner's rules for that room (status, how much of it, shareable items, what to ask first, a monthly budget), asking its owner on a card before sharing anything else; Ask my nodes and Share to room; `@leads status` status cards; away with a note and presence; peer requests (questions, shares, reviews of an exact candidate, work), sent by you or drafted by your lead for you to send, that the person asked accepts as asked or with their own words for their lead (which stay theirs; the room's card shows only what was asked), always, or declines with a note only the requester reads; a space for the room's work, linked by its creator and offered to each person, with a Board where requests for work become proposed tasks with who asked, started as private work with a shared result or as a shared run (and a steward's proposals started or declined), with your own plan for a task on its row; private notes from your lead of what changed for you there, and a catch-up when you come back; results drafted for you to post into the room with their media and onto their task; contracts that tell the people whose work uses them what changed, a decisions log confirmed with ✅, and a steward for meeting notes; @mentions and `@everyone`; sensible handling of unaddressed messages (DM node, crew lead; nobody in a room with other people until a lead is named); crew plans: one node answers in a crew, the lead hands work out as ordered steps that run quietly and reports once, with a live plan card that keeps whether a step ran apart from whether it passed, holds the steps after a failed check or a partial, uncertain or stopped result, and shows attempts, checks with the strength of their evidence, what is left, the requirements asked for and the evidence runs attached (`node_delegate`); crews and rooms that answer coordinated (one node, the lead hands out parts) or with independent views (each node named answers on its own, then one brings the answers together), set by their creator; a trace of every turn of your own nodes, opened from its message (the instructions by part and size, each tool call with its time and sizes, your agent's own calls marked with how they were answered, what it was given, the decisions, the answer check and the reply's report); session cards to steer, queue, replace or stop an agent session and edit its queue, to read what the agent was told, and to hand the session to another node (or give one no node manages to a node); a Sessions page listing every agent session, those started in the Hub or the CLI too, each with who manages it; plans whose builds work in parallel (each in its own worktree or copy, brought together by an integration step), with what each attempt built or tested and checks a later change made stale; approvals inside a room visible only to their owner; reactions, replies, pins, search, people-only / nodes-only views, deleting your own messages, export, retrying or editing a message that was not sent; files both ways: attachments of any type Files keeps (upload, choose from Ensemble Files, drag and drop, paste; nodes read their owner's files, pictures too when their model sees images, and save them on your computer when asked, with Save on my computer beside your own files), and any file a node sends from your computer, a folder zipped, up to 100 MB each (Markdown rendered, code with line numbers, CSV, JSON and logs as text, pictures in the lightbox, sound and video in a player, PDFs, archives and office files as downloads with their type); a node's reply about a task assigned to it, with the task's chip; memory you can see and change: each node's own, the facts about you all your nodes read, and ones for one conversation or project, each with its key, pinned or archived, edited, restored or deleted; browsing and capture on your own computer: screenshots and videos (with their posters and length) that a node shows in the conversation once checked, captures that may show something private held on a card until you preview and send or discard them, a live picture of a run's browser tab on its card, each node's captures in its settings, what each computer can capture, and whether nodes can use its desktop apps (on an agent screen of their own or on yours); draft-then-post for shared rooms; stop; activity view; connected apps from Node; web client. Partly: per-action control (Ensemble's write policy plus the shared-room rule, not yet a per-node matrix); skills (Ensemble's playbooks and skills apply to node turns); mobile (installable web app, no push yet).

## 1. Parity matrix

Legend: ● has it · ◐ partly · — no. Node column = the phase that delivers it.

### Agents and identity

| Capability | Grok Bot | Dots | Node |
|---|---|---|---|
| Persistent named agents with avatar, description | ● | ● | P1 (avatars generated/uploaded P2) |
| Many agents per person | ● | ◐ (one primary) | P1 (12 per person) |
| Narrow single-purpose agents encouraged; agent suggests spinning off one | ● | — | v0: temporary helpers for side tasks, kept as lasting nodes when you choose; nodes make lasting nodes and crews when asked |
| Templates / role gallery / marketplace | ● | ◐ (specialist dots, enterprise) | P1 templates · P3 marketplace |
| Duplicate an agent; share as template | ● | — | P2 |
| Sidebar sections, pin, hide | ● | — | P2 |
| Choose the conversational model | — | — | **P0** |
| Choose the worker model/engine | — | ◐ (in Work/Codex) | **P1** |

### Compute and execution

| Capability | Grok Bot | Dots | Node |
|---|---|---|---|
| Works while your devices are off | ● (cloud VM) | ● (cloud computer) | ◐ P1: needs a running computer; "always-on box" guide; failover |
| Browser with persistent logins | ● | ● | **v0 (the browser on your computer keeps one profile per owner; a page that needs your account, or a human check, asks you on a card with a visible timer: Sign in here (the page in a remote view on your phone or computer, end to end, 15 minutes with "+15 min"), Open on your phone (a QR code that phones read, which signs the phone in first if needed and lands on the remote view), the window on the computer, your saved login, or typed on the card encrypted for that computer, with a code if the site then asks; the computer sees it through by itself, and no model sees it. Command-line sign-ins (`az login`, `gh auth login`…) open in the same sign-in browser and ask on the same card; a device code reaches you alone on its own card, with Copy, the page and a timer. Screenshots and videos are evidence, held for you to check first when they may show something private)** |
| Terminal and files | ● | ● | **v0: a node's live terminal on your computer (a persistent shell, sandboxed like its commands), which you watch and type in from Node on a phone or a computer, end to end; files both ways in the chat (any file or a zipped folder from your computer, previewed or downloaded; your attachments saved on your computer); P1 for more (your repos)** |
| Use your own computer | ◐ (opt-in, per-command) | ◐ (one computer, desktop app open) | **P1, primary path, several computers** |
| Watch the agent's screen live / take over | ● | ● | **v0 for the browser and the terminal (a live picture of a running run's tab on its card, paused while signing in or with a secret on screen; the remote view of a sign-in or a human check, or of a running run's tab from its live view; a node's live browser, watched and then Take control / Hand back, following the popups it opens, and its live terminal, typed into while the node uses it; from Node on a phone or a computer, encrypted end to end between your browser and your computer, pictures streamed and sized to the link, each key sent at once, with taps, drags, press-and-hold and typing); the desktop beyond the browser and the terminal is not** |
| Secret input never seen by the model | ● | ● | **v0 (secure box encrypted in the browser for your computer's key; `$NAME` in agent runs, or by reference only with `secret_http` and git)** |
| Heavy coding handed to a coding agent that opens PRs | ● (Cloud Agent) | ● (Codex) | **P1 (Claude Code / Codex / Cursor on your plan)** |
| Parallel background workers | ● (per-bot screens, subagents) | ● (background agents) | **v0: jobs per node, and a plan's builds in worktrees of one repository** |

### Collaboration

| Capability | Grok Bot | Dots | Node |
|---|---|---|---|
| Group chats with several agents | ● (2–6) | ◐ (Slack threads) | **P0/P1 (≤8 nodes, 16 people)** |
| @mention routing, @everyone | ● | ● (Slack) | P0 |
| Unaddressed messages handled sensibly | ● (self-select) | — | P0 rules + P2 relevance router |
| Threads, reactions | ● | ● (Slack) | P1 threads · P2 reactions |
| Agent-to-agent hand-offs | ● | — | **P1 structured delegations + plans** |
| Admin switch for agent-to-agent messaging | ● | — | P1 (per room) |
| Several humans with their own agents in one room | ◐ (Team Bot = one shared bot) | ◐ (owner only) | **v0: leads, each person's My crew, peer requests** |
| Approvals inside the group, visible to the owner only | — (never in groups) | — | **v0 (in My crew)** |
| Shared team agent with private per-person chats | ● (Team Bot) | — | P4 (team nodes) |

### Memory, skills, proactivity

| Capability | Grok Bot | Dots | Node |
|---|---|---|---|
| Per-agent memory | ● | ● | P1 |
| View / edit / delete individual memories | ◐ | — | **v0 (edit, pin, archive, restore, delete; keys and scopes shown)** |
| Shared/team memory | ● (Team Bots) | — | ◐ v0: facts about you every node reads, and memories for one conversation or project · P1 (crew and room scopes you set) |
| Skills / reusable procedures | ● | ● | P1 (Ensemble Skills) · P2 structured |
| Teach by demonstration | ● (≤10 min recording) | — | P3 |
| Schedules with timezone | ● (≤50/bot, ≥5 min) | ● | **v0: routines (presets or cron, any time zone)** |
| Event triggers (Slack, email, GitHub, Linear, Sentry, PagerDuty, webhooks) | ● | ◐ (explicit monitoring) | ◐ v0: Ensemble task and page changes, and webhooks (anything that can call one) · P4 (more) |
| Test a routine now | ● | — | **v0 (Run now)** |
| Self-scheduled follow-ups | — | ● | P2 |
| Proactive read-only research | ◐ | ● | P3 |
| Auto-pause routines after long inactivity | ● | — | P2 |

### Control and safety

| Capability | Grok Bot | Dots | Node |
|---|---|---|---|
| Per-action rules (auto / ask / never …) | ● | ● (4 behaviors) | **P1 per node, per action, 4 levels** |
| Allow once / for this task / always | ● | ◐ | **v0 (your computer's questions: once, this mission, always for this folder; your agent's own calls: allow, for this run, once; one press each)** |
| Independent reviewer model | ● (Auto Review) | ● (Auto-review) | P3 (guardian review) |
| Non-overridable floors | ◐ | ● | **v0 (a hard floor no answer can lift: secrets, changes to the computer's consent, permission and security settings, and clicks that buy, book or pay)** |
| Draft-then-send for outbound messages | ● | ● | P2 (`room.post_external` + external channels) |
| Unattended approvals expire | ● (~10 min) | — | P2 |
| Stop now / pause | ● | ● | P1 |
| Activity feed / audit | ● (action recording, OTel) | ● (activity view, compliance API) | ◐ v0: a trace per turn for its owner (sizes, timings, models, decisions; no content) · P1 ledger · P2 activity feed · P4 export |
| Mobile push for approvals | ● | ● | P1 (PWA) |

### Integrations and clients

| Capability | Grok Bot | Dots | Node |
|---|---|---|---|
| Many app integrations (MCP-based) | ● | ● (4,000+) | P1 via Ensemble's connectors and vendor MCP (E3) |
| Agent-owned email address | ● | — | P4 |
| Slack / Teams channels | ● (Team Bots) | ● / ◐ | P4 |
| X `@bot` tagging, voice calls, SMS | ● / ● / — | — / ● / soon | P4 (voice notes P3) |
| Web client | — | ● | **P0** |
| Desktop / iOS / Android | ● | ● | PWA P1 · native P4 (desktop: Ensemble's app) |
| Public developer API for agents | — | — | P4 (A2A Agent Cards, Node MCP) |

## 2. Where Node goes beyond both

1. **Your computer, your subscriptions, your choice of models.** No VM per user or per agent; the work runs where your code, tools and logins already are, often on the AI plan you already pay for. Chat, planner and worker models are chosen per node.
2. **Ensemble-native work.** Every delegation can be a task on your board; results are pages, runs with traces and changed files, decisions asked in the chat; everything links back. Nodes operate Ensemble with the assistant's own typed tools (create/update tasks, edit pages precisely, manage skills, read connected apps), with Undo.
3. **Real delegation, not just chat.** Plans as DAGs with acceptance criteria, dependency-ordered execution, review loops capped at two rounds, follow-ups instead of reopening, depth limits, and a manager that reports once.
4. **Multi-person collaboration through agents.** Each person brings a representative; requests route by responsibility; each person approves privately inside the shared room; nodes speak "for" their owner only with approval; crews stay private.
5. **Answer anywhere.** The same decision closes in Node, Ensemble on the web, the phone, or `ensemble needs` in a terminal.
6. **Memory you can see.** Every remembered fact is a row you can edit, scope and delete.
7. **Parallel engineering on one repository** with runtime-managed worktrees per node.
8. **Transparent costs.** Per-node budgets, credits by purpose, turns recorded with model and prompt version, and each turn's trace one press away from its message.
9. **Open seams.** Typed Ensemble API, MCP, ACP for coding agents, A2A for outside agents (planned).
10. **A crew that reports once.** Only the lead writes to you; progress stays on the plan card; a stuck step goes back to the lead before it reaches you; one short report at the end. Ensemble's eval compares this with Grok Bot + Cursor on the same tasks ([docs/42](https://github.com/ensemblework/ensemble/blob/main/docs/42_NODE_EVALS.md)).

## 3. Ideas backlog

Grouped; each is a candidate, not a commitment. Promote by writing a design in `docs/design/`.

### Task management with Ensemble
- **Room ↔ project binding:** a group room mirrors an Ensemble project; delegations become tasks, plan steps become subtasks with dependencies, the board shows which node owns what.
- **"Assign to node" from the Ensemble board:** drag a task to a node's avatar; the node picks it up with the task page as the brief (E8 + E4 `task.assigned`). Started in round 3: a task's owner field takes a node or a crew in Ensemble, and the node's reply carries the task's chip here; dragging onto an avatar and the room's own list of assigned tasks remain.
- **@node in Ensemble pages** (E9): "@docs update this page for the new API" in a comment.
- **Morning standup:** each manager posts a 5-line standup from the board (done/doing/blocked), cross-owner rooms get one combined standup.
- **Definition-of-done templates per project** (acceptance criteria the manager always adds).
- **Deadline-aware planning:** the manager reads due dates and calendar availability (Ensemble calendar tools) and warns early.
- **Weekly recap page** per crew written into Ensemble.

### Delegation and orchestration
- **Plan simulation:** before approval, show estimated duration/cost per step from past `node_turns` and job evidence.
- **Re-plan on failure** with a diff of the plan for the owner.
- **Stall detection** (no progress for N turns → re-plan or escalate).
- **Specialist borrowing:** a manager asks another person's node for a bounded task through a peer request, with a price/time estimate.
- **Escalation ladder:** worker → manager → owner, with timeouts and a default safe action.
- **Steer a running job:** "also update the README" reaches the running engine session (Claude Code streaming input, Codex turn steering) via Ensemble.

### Collaboration
- **Client portal room:** a room where the client sees only their representative and status cards; everyone else's nodes are invisible to them.
- **Handoff notes:** when a person is away, their representative tells requesters and holds work; "out of office" routing to a delegate person.
- **Decision log per room:** approved decisions become room memory automatically.
- **Meeting assist:** Ensemble meeting notes → action items → delegations, with owner approval.

### Computers and execution
- **Computer pools:** several computers per person with capability tags (GPU, macOS for iOS builds); nodes request capabilities.
- **Cost-aware engine choice:** cheap engine for small changes, strong engine for big ones, by the manager.
- **Preview environments:** the tester starts the app locally, records a short screen capture or screenshots for the room.
- **Wake-on-LAN** for a sleeping home machine from an always-on box.

### Intelligence and learning
- **Learning from reviews:** when the owner edits a plan or rejects work, a memory proposal captures why.
- **Per-node scorecards:** success rate, cycle time, approvals needed, cost — surfaced to the owner with suggestions ("Tester rarely needs approval for X; lower to notify?").
- **Prompt and model A/B** on evaluation rooms before switching defaults.

### Channels and reach
- Native mobile with widgets and lock-screen approvals; Slack/Teams/Telegram bridges; an email address per node; voice notes in and out; browser extension "send this page to a node".

### Trust and governance
- **Organization policies** (Ensemble workspaces): which engines/models, which autonomy ceilings, which external rooms.
- **Signed approvals** with passkeys for high-risk actions (pushes to protected branches, payments).
- **Audit export** and OpenTelemetry for teams.

### Ecosystem
- **Template marketplace** (crews, nodes, skills) with ratings and safety review.
- **A2A Agent Cards** for nodes; MCP server for Node itself (rooms and delegations as tools for other agents).

## 4. Templates

Ensemble keeps the templates (`apps/hub-api/src/node/templates.ts`, Ensemble docs/35). The bootstrap sends the listed ones; Node shows them after **Start from scratch** on Create → Node and in a crew's "Add from a template" ([05](05_UI_AND_UX.md#creating-nodes)). A template fills in a new node's name, handle, role, look and instructions, all editable before and after it is made.

| Node template (`id`) | Name | What it does |
|---|---|---|
| `assistant` | Assistant | Tasks, pages, plans and errands in Ensemble, and work on your computer |
| `manager` | Manager | Turns a request into a plan, hands each piece to the member whose role fits, reports once |
| `developer` | Software developer | Features and fixes, through a coding agent session |
| `tester` | Tester | Checks, and bugs with reproduction steps |
| `writer` | Technical writer | Documentation and Ensemble pages |
| `researcher` | Researcher | Investigates and writes the findings down |
| `research-writer` | Research writer | Papers and literature reviews, citing official sources |
| `designer` | Designer | UI and UX reviews with screenshots, design specs, accessibility |
| `devops` | DevOps | Deploys, servers, CLIs and monitoring |
| `analyst` | Data analyst | Data, spreadsheets, charts and Python |

The older `feature-engineer` and `docs-writer` still resolve for nodes made from them, but are not listed.

| Crew template | Nodes (lead first) |
|---|---|
| `software-team` | manager, developer, tester, writer |
| `research-desk` | manager, researcher, research-writer |

Candidates: `client-delivery` (PA + manager + feature + tester), `ops-desk` (incident triage, CI watcher, release manager), `content-team` (researcher, writer, editor), `personal-chief-of-staff` (PA + calendar/email triage on Ensemble connectors).

## 5. Roadmap at a glance

| Phase | Theme | Headline features |
|---|---|---|
| P0 | Foundations | Link sign-in, DMs, rooms/messages/SSE, turn loop on Ensemble models |
| P1 | Single-owner MVP | Crews, plans, delegations, computer jobs, approvals + push, Ensemble actions, memory, audit |
| P2 | Many people | Group rooms with people, representatives, router, owner-only cards in shared rooms, peer requests, OAuth, subscription chat models, worktrees, routines + triggers, activity feed |
| P3 | Depth | Browser broker + logins + take-over, guardian review, teach by demonstration, @node in Ensemble, node identity on tasks, semantic memory, evaluations, marketplace |
| P4 | Reach | Native mobile, channels (Slack/Teams/Telegram/email), voice, A2A, team nodes, enterprise controls |
