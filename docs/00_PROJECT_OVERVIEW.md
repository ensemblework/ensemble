# 00 · Ensemble overview

Bring your tasks, pages, projects, people, files, meetings and code into one workspace. Use the web app, desktop app, CLI or editor bridge to work with the same context, alongside your agents.

Choose how to work below, then follow the guide for the task you want to do. Each feature lists its current limits.

The [public docs](40_PUBLIC_DOCUMENTATION.md) include local search and a docs-only helper with linked sources. Guests leave no saved history; optional sign-in keeps a separate docs-chat history without workspace access.

## 2. How work flows

1. Add a task or page, or explicitly import content from another app.
2. Link the files, people, projects and other context the work needs.
3. Ask the Hub assistant to act in Ensemble, or assign research or code work to an agent.
4. Review the result, choose Apply, or answer Needs me when required.
5. Use the saved result, run evidence and history to check what happened.

The scheduler runs product jobs (reminders, retention, device leases) and the person's assistant routines. Morning brief is one editable built-in routine ([05 §2](05_MODULE_TASK_ORCHESTRATOR.md#2-scheduled-work)).

## 1. Where Ensemble runs

### Local development

**Storage and execution.** `pnpm dev`: Hub :3000, API :4000, Python model/plot runtime :5055; Postgres and Redis in Docker

**Guide.** [README](../README.md), [01 §3](01_TECH_STACK_AND_ENVIRONMENT.md#3-local-development-setup)

### Hosted web

**Storage and execution.** Public signup, per-account data. The API runs on a home server behind a Cloudflare Tunnel (`infra/deploy/home`); file originals and plot tables are in private Azure Blob storage (`ENSEMBLE_FILE_STORAGE=azure-blob`). Code and the terminal run on the person's paired computer

**Guide.** [01 §8](01_TECH_STACK_AND_ENVIRONMENT.md#8-ci-and-deploys), [32 §8](32_FILES.md#8-where-files-live)

### Desktop

**Storage and execution.** Tauri app for macOS, Windows and Linux: the account's web app in a native window with this computer as its runner, or local only (static Hub export on a local Node API with embedded PGlite, no Ensemble servers); a local-only app can move its data into an account once. The window has no OS title bar: Ensemble's top bar is the title bar, with the traffic lights on macOS and Ensemble's own window buttons on Windows and Linux. While Ensemble's runs are active the computer stays awake, lid closed included, and sleeps once they finish (the app and the CLI runner alike)

**Guide.** [DESKTOP](DESKTOP.md)

### CLI

**Storage and execution.** Terminal UI on the same local runtime: tasks, chat, a read-only Ensemble Node tab, pairing, profiles, runner service, updates, editor MCP setup, and `ensemble capture` for the runtime's browser and screenshot and video capture

**Guide.** [26](26_CLI.md), [25 §10](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md#10-browser-and-capture-on-the-computer)

### Ensemble Node

**Storage and execution.** A separate website (`ensemblework/ensemble-node`, `node.ensemblework.com`; testing `node-test.ensemblework.com`) for persistent AI teammates in direct chats, crews of the person's own nodes, and rooms with other people and their nodes, also shown inside Ensemble on the web as its Nodes tab.

Its backend is hub-api's `node` module: same account, workspace tools, included models and credits. A node acts for its owner in every space they can open, their own and those shared with them, with their current role in each, and lists their work across them.

Before each turn's model call, code (no model) gives a node what fits the message: in a chat only its owner reads, their overdue and due-today tasks, today's calendar and the workspace records the words are about, as information with links; the memories that fit, pinned ones always (a memory is revised by its key and archived rather than deleted, one about the owner outlives the node that wrote it, and the owner lists, edits and pins them); and a short catalogue of skills, Ensemble's bundled ones (the repository's `skills/` folder) and the owner's own, with the best one in full when the message has its words; the node reads any other in full when it starts that kind of work.

Nodes run the owner's own coding agents on their paired computer as agent sessions they start, queue, steer and stop, each node only its own; that work stays off the board unless the owner asks for a task.

In a crew one node answers its person (the one they mention, else the lead); the lead hands work to the others as one plan whose steps run in order without chat between nodes, and reports once. A plan names every requirement and, for each criterion that must pass, an independent check (a review by another node for what people use or follow); a failed check repairs the build and checks it again before anything that depends on it, a stuck step gets one re-plan by the lead and then one card for its person, and the lead reports once with the checked screenshots and videos. A node does quick work itself, takes Ensemble tasks its person gives it or its crew from a task's owner field (deciding itself how to do them, a crew's lead by its members' roles), brings in temporary helpers for side tasks, makes nodes and crews when asked, runs routines on a schedule or an event, and hands an agent session to another node.

Secrets and sign-ins are typed into a secure box, sealed in the browser for the computer's own key, and used there without a model seeing them; the owner can sign in on the computer or take the browser over from the web, end to end encrypted. A command-line sign-in a node starts (`az login`, `gh auth login`) reaches the owner too: its code on a card only they see, or its page in that remote view. A node keeps terminals open on the computer, and its owner watches a node's terminal or browser tab live from the web, types in it and takes control. A node and its coding agents browse and capture screenshots and video on the owner's computer, static page files in the folders they work in too, without starting a server; a model checks a picture shows what was asked before it is sent, and a capture the computer cannot clear waits for the owner's preview. On Linux they also use desktop apps: on a private agent screen of their own that never shows on the owner's screen, or on the owner's real screen once the owner allowed it at the computer, there through accessibility only unless the owner allows their pointer and keyboard for that work; on a Mac, through Cua Driver, the desktop driver the Ensemble app carries, on the owner's screen the same way, once the owner turned on Accessibility and Screen Recording for Cua Driver (never for Ensemble, whose grants everything it starts would inherit); on Windows, through Cua Driver as well, carried by the Ensemble app and the command line, on the owner's screen through UI Automation, handing User Account Control prompts to the owner: one conversation at a time on each screen, pausing whenever the owner uses the computer, asking before a password manager, terminal, settings or banking app, and never acting in Ensemble's own windows or typing a secret as text. A node sends files of any kind and whole folders (zipped, up to 100 MB) into the chat, and puts files its owner attaches onto the computer.

In a room each person's lead answers within that person's sharing rules and asks before sharing anything else; a room can link a shared space whose board, events, contracts and decisions log the leads follow. Needs me is in the Node chat, in the CLI and in the Hub, which also lists what a node asks you for (its computer questions and its cards, answered there or opened in the chat); an answer anywhere clears it everywhere, and a reply in the chat answers a session's request.

Each node turn keeps a trace only its owner reads (its instructions' and tools' sizes and hashes, each tool call's time and size, the models, tokens and credits, where it ran and how it ended), and each routed message a record of which nodes it woke and why, with the version of the numbers used (`GET /api/node/turns/:turnId/trace`; messages name the turn that posted them).

**Guide.** [35](35_ENSEMBLE_NODE.md)

### Context Bridge

**Storage and execution.** MCP over stdio, local HTTP or hosted `/mcp` with an `ens_` key or OAuth consent, in every space the key's account owns: a task's brief with where it came from and who is involved, the context graph around any record, ranked search, reads of everything the assistant reads, and files themselves (inline up to 20 MB, or saved into the editor's folder through the CLI); editors find and load the owner's skills that fit a task (`ensemble_find_skill`: through the CLI from a copy kept on the computer, on the hosted `/mcp` from the database); a key made with changes allowed also runs Ensemble's changes from the assistant's own tools (tasks, pages, boards, diagrams, plots, new files, projects, people, deliverables, meeting notes, comments, skills, routines, reminders, desk lists, imports), and one made with apps allowed uses the person's connected apps through Ensemble.

Settings, model choice and layout changes, stopping or deleting runs, starting the assistant, agents, workflows or watchers, deleting routines or files and editing a file's original stay with the person; agent runs Ensemble starts get the everyday changes under their job's lease

**Guide.** [CONTEXT_BRIDGE](CONTEXT_BRIDGE.md)

### Quick capture

**Storage and execution.** Tauri tray app with a global shortcut; needs a running local API and capture authentication

**Guide.** [20_QUICK_CAPTURE](20_QUICK_CAPTURE.md)

### Public documentation

**Storage and execution.** Static site built from tracked `docs/` for `docs.ensemblework.com`, readable without an account; the existing Context Bridge's `ensemble_docs` read tool searches its published pages with an `ens_` key

**Guide.** [40](40_PUBLIC_DOCUMENTATION.md)

Hosted MCP OAuth is authorization-code/PKCE with DCR/CIMD, one-hour access tokens, refresh rotation by default and account-owned-space consent. Its catalog offers the same allowed capabilities through named tools; legacy editor keys and stdio retain their existing names. **Connect your apps** shows OAuth connections separately from manually created keys and disconnects the entire token family.

Client/plugin distribution assets are in `ensemblework/ensemble-integrations`; vendor approval is separate ([Context Bridge §4.1](CONTEXT_BRIDGE.md#41-oauth-for-ai-apps)).

- The desktop app with an account shows the account itself, so it and the web are always in sync. Pairing a desktop or CLI does not replicate the hosted database into the computer: the paired computer claims jobs, answers Code and terminal requests and runs subscription calls; its included-model calls go through the hosted account ([25](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md)). A local-only desktop app keeps its own database and never contacts Ensemble's servers ([DESKTOP](DESKTOP.md) §1).
- Original source files are read from the computer and relayed without being kept as cloud originals. Code/Node editor buffers stay in browser memory; file lines a person explicitly quotes and sends are part of their chat history ([16](16_CODE_TAB.md), [35 §8.18](35_ENSEMBLE_NODE.md#818-original-files-in-the-node-workspace)).
- Node's session inventory includes exact recorded node/crew usage and original-file references across each session's run chain. Its compact list opens originals beside the session without a work-description feed ([35 §8.9](35_ENSEMBLE_NODE.md#89-session-control-from-the-card)).
- Owner-confirmed session deletion stops active work and removes the underlying coding agent's saved history on its computer before hiding it from session inventories. Project files stay; nodes request deletion through an owner-only chat confirmation ([35 §8.9](35_ENSEMBLE_NODE.md#89-session-control-from-the-card)).
- Root `release.json` sets the version of every surface. Desktop updates are signed; OS code signing is not configured.

## 4. Work surfaces

What each part of Ensemble does today, and its limits.

### Navigation and the web

| Surface | What works | Limits | Guide |
| --- | --- | --- | --- |
| Web navigation | Resizable shelf, paired Pages and board shortcuts (and Whiteboard under them with the `drawings` module), pinnable All tools, a profile-gated Agents shortcut and the Nodes tab | Pins stay in this browser; the packaged desktop shell keeps its own layout | [Hub](02_MODULE_INTERACTION_HUB_UI.md#customize-the-web-shelf) |
| Nodes tab | Ensemble Node inside the Hub, below Agents: chats with deep links (`/nodes/r/<room>`), Node settings in Settings › Nodes, shared Routines, links to Ensemble records and the Hub's light or dark mode; one frame kept alive across these surfaces; Ask a node on tasks, pages, files, meetings and the board, node chats in ⌘K, task owners and room requests linked to their chats, one attention count with Node | Hosted web and the desktop app with an account: not local-only nor in a space shared with you; Node is live in one window at a time, here or on its own site | [02](02_MODULE_INTERACTION_HUB_UI.md#the-nodes-tab) |
| Search and navigation | Compact search, Jump to, shortcuts, phone navigation | Bounded, access-scoped results | [02](02_MODULE_INTERACTION_HUB_UI.md) |
| Landing site | Home page with an interactive walk from a meeting note to a reviewed agent change, a product tour (a page visitors can draw on), Ensemble Node, connected apps, roles and trust; topic pages, downloads and hosted policies with a support contact | Public, no sign-in; the home page says only what this table says works | [ensemblework.com](https://ensemblework.com) |
| Testing | Isolated live Hub/API and `ensemble-test` CLI, open signup, fast checks and `testing` → `main` promotion | Test CLI uses only the test backend with separate state/updates; no testing native, landing or Node website | [36](36_WEB_TESTING.md) |

### Planning and writing

| Surface | What works | Limits | Guide |
| --- | --- | --- | --- |
| Today | Profession desk with a day-at-a-glance header, briefing, focus and triage, reminders; pins in a horizontally scrollable row above every native desk; add, move, resize and remove tiles from each tile's menu (including Focus now, Your week, Agents at work, Diagrams) | Profile desk and alternate widget layout are separate systems | [02 §3.1](02_MODULE_INTERACTION_HUB_UI.md#31-today-morning-briefing) |
| Board | Collapsible Ensemble Kanban with live agent-start status updates; custom page boards with named columns and board-scoped overview tiles, using the Ensemble board's cards, drag motion, hover delete and side peek; overview tiles on every board support drag, resize and removal | 1–20 columns per custom board; at most four overview tiles per board | [02 §3.2](02_MODULE_INTERACTION_HUB_UI.md#32-board-kanban) |
| Labels | Each board keeps its own coloured labels; tasks, pages and deliverables pick them from a searchable picker, Enter on a new name adds it to the board, and each label is renamed, recoloured or deleted for its whole board. Cards show them in the board's colours | Up to 20 per item, 40 characters each; items on no board use the Ensemble board's labels | [02 §3.2](02_MODULE_INTERACTION_HUB_UI.md#labels) |
| Tasks and pages | Structured editor, text highlights in four theme-aware colours (selection bar, right-click menu, Ctrl/Cmd+Shift+H, kept in page Markdown and downloads), raw-code copying with a short green tick in editable and read-only/shared views, TeX equations (`$…$`, `$$…$$`) drawn with KaTeX and read from Markdown, Markdown, equations and LaTeX documents pasted as plain or code-editor text become blocks, older plain notes with Markdown open formatted, nested notes, board/column assignment, collapsed board groups in Pages, mentions, links, compact comment overlays, AI blocks, embeds, co-editing, downloads (PDF, Word, Markdown, web page, text) with plots, diagrams and images drawn in | One custom board per page; custom columns do not change task execution status; embedded resources keep their own access rules | [02 §13](02_MODULE_INTERACTION_HUB_UI.md#13-document-style-pages) |
| Page history and templates | Blank-page creation, checkpoints, restore and duplicate; private templates through the API | 30 checkpoints per page, five-minute coalescing; 50 API templates per space and profile; owner-only | [02 §13](02_MODULE_INTERACTION_HUB_UI.md#13-document-style-pages) |
| Images in pages | `/image`, drop and paste (screenshots, HTML with `data:` images) with upload progress; resize handles with a keyboard slider, alignment, width presets, alt text, remove; kept as Files and shown on shared pages and public links; read by agents and kept through Markdown rewrites | 2 MB (2,097,152 bytes) per image, PNG, JPEG, GIF or WebP; no SVG; nothing is compressed; left out of Download | [32 §4](32_FILES.md#images-in-pages) |

### Context, meetings and routines

| Surface | What works | Limits | Guide |
| --- | --- | --- | --- |
| Context and projects | People and identities with their relationship to you and a side panel of everything linked to them, projects created like pages (untitled, names may repeat) with a block-editor body, members with roles, and in-place tasks, deliverables and meeting notes, shared by full pages and peeks; repositories, preferences, profession records; a workspace-filling graph with search, kind filters, focus within one or two links and a panel that walks from record to record | The graph shows saved data only | [03](03_MODULE_CONTEXT_ENGINE.md), [02 §3.5](02_MODULE_INTERACTION_HUB_UI.md#35-context) |
| Meeting notes | Notes linked to calendar meetings, their people and a project; transcripts from files, pastes, Teams, Google Meet, Zoom and meeting-notes apps, searchable by speaker and time; decisions and action items to tasks; a model's read of each meeting proposing the work it asked for with the words it was asked in; meetings of a series share a project, and Today shows last time and a prep brief before the next one | Only work whose words are found in the meeting is proposed; imported notes are read-only apart from their project; Teams transcripts download only with the organizer's account; no recording or transcription | [03 §7](03_MODULE_CONTEXT_ENGINE.md#7-meeting-context), [§2.4](03_MODULE_CONTEXT_ENGINE.md#24-meeting-transcripts-files-pastes-teams-google-meet-and-zoom) |
| Routines and morning brief | One hosted-web list and creation flow for the assistant and nodes, with explicit assignment; assistant schedules, node schedules/events/webhooks and saved plans, pause, delete and results; Today reads the latest morning brief | At most 50 assistant routines including the brief; assistant uses its default model, each node its own configuration; native and servers without Node keep assistant-only routines | [02 §3.10a](02_MODULE_INTERACTION_HUB_UI.md#310a-routines) |
| Weekly recap | One Monday–Sunday week: figures against last week, daily rhythm, highlights, active time, projects moved, agent work, what is ahead and the week item by item; Markdown export; tiles moved, widened or narrowed and removed as on Today, and added back from the recap’s Tiles menu | Active time is screen time in Ensemble, not hours worked; tiles take the height of their content | [02 §3.11](02_MODULE_INTERACTION_HUB_UI.md#311-weekly-recap) |

### Files, diagrams and plots

| Surface | What works | Limits | Guide |
| --- | --- | --- | --- |
| Files | Private originals, previews, text extraction, hash-checked text/Office/sheet edits, conversion to pages, page export into Files, save a copy to Google Drive, and pen annotation of PDFs, pictures and slide decks (with the `drawings` module) | Edits are format-specific; annotation on PDF, raster pictures and .pptx only | [32](32_FILES.md) |
| Node original files | Chat-side editor, independent list, direct-change cards, owned agent-session changes, hash-checked autosave, account-persistent editor themes, Markdown/document previews and floating selected-line questions routed to the last node or directly into its editing session | Online Code API 3 runtime; text up to 1 MB; safe downloads up to 100 MB; original access stays owner-only; precise last-editor metadata needs runtime 0.6.5 | [35 §8.18](35_ENSEMBLE_NODE.md#818-original-files-in-the-node-workspace) |
| Diagrams | Source language, layout, visual editing that changes only the statements it touched (comments and order stay), one undo history for text and canvas, several lines between two blocks, loops, labels that wrap and slide along their line, Mermaid import, SVG export | Editing needs a 1024 × 640 CSS-pixel window; smaller windows get a read-only preview | [21](21_BLOCK_DIAGRAMS_DSL.md) |
| Plots | Datasets, figure specs, code, exports; browser runtime on the web, server/native worker elsewhere | Uploads up to 20 MB | [20](20_PLOTS_DESIGN.md) |
| Whiteboard | Excalidraw boards in a space: list with thumbnails, rename, archive, shared background colour and pattern, pictures, pen first on a stylus, fonts served by Ensemble; up to five people draw at once and see each other's cursors and strokes in progress | A preview: only spaces with the `drawings` module; one page per board; a sixth person watches read-only | [stylus plan](stylus-drawing-feature-plan.md#whiteboard) |
| Handwriting | Settings › Handwriting: letters, numbers, punctuation and common words written with a pen in boxes become the account's style profile, with a preview in the person's own hand; save, discard, delete | A preview: only spaces with the `drawings` module, and saving needs the "read and learn my handwriting" switch (off deletes it). The assistant writes in the taught hand only when asked, after Apply (`hub_write_like_me`) | [stylus build D6](stylus-drawing-build.md#d6-ai-reading-drawings-and-drawing-like-the-person) |
| Drawing tools on this device | Settings › Appearance › This device or a page's ••• menu (with an Undo notice): hide Draw buttons, pen ink, writing spaces, Annotate, diagram ink and Settings › Handwriting on one device; ink made elsewhere still shows, and the Whiteboard moves to All tools | Kept in that browser only; the assistant's like-me requests are unchanged | [stylus build](stylus-drawing-build.md#drawing-tools-on-this-device) |

| Backgrounds | Eleven paper patterns (dots, grids, graph paper, ruled, Cornell, isometric, hexagon, music staff) behind ink on pages, task and project pages, meeting notes, whiteboards and diagrams, chosen per item and the same on every device | With the `drawings` module; not on files; ruled papers line up paragraphs and headings, not pictures, code or tables | [stylus build](stylus-drawing-build.md#backgrounds) |

### Agents, skills and settings

| Surface | What works | Limits | Guide |
| --- | --- | --- | --- |
| Runs, Code, Needs me | Runs combines Up next, Working now and Needs you above run history and evidence; history nests each run under the run that started it and groups by project or repository. Web [activity marks](BRAND.md#motion) distinguish a reply wait, active work and a running Code thread. Task-named, unique run checkout folders; Code agent first (the shelf's Agents), laid out as Orca's: threads with the person's own coding agent on the left, in Ensemble projects made or used there and in the folders they work in, threads, files, diffs and terminals as tabs, and a right panel with what the agent did (changes, checks, pull requests, model calls), files, search and source control; code picked in a file goes to the thread (Add to chat, Ask); the agent sessions Ensemble Node nodes start, under Nodes with the node's face (read and stop them, or continue one as a thread), and a thread handed to a node to take over or watch, with Runs naming the node too ([35 §8.19](35_ENSEMBLE_NODE.md#819-sessions-in-the-agents-tab)); review with accept and reject per change, quick open and a command palette, a terminal for the signed-in person only; threads also make pages, boards, diagrams and plots, with replies kept on pages as the agent's; a neutral default theme with Orca's fonts (Geist, the system monospace) and a font choice; stacked phone queues, wrapping answers, full-width run sheets and overlay Code panels on phones | §9 | [06](06_MODULE_WORKSPACE_AND_SURFACES.md), [16](16_CODE_TAB.md), [02 §4](02_MODULE_INTERACTION_HUB_UI.md#4-interaction-patterns) |
| Skills | Versioned personal instructions with completed-work learning (Learned), a copy on each paired computer and `ensemble mcp` that editors find skills in, and a Library of skills added from GitHub, skills.sh links, `SKILL.md` addresses or files, read on the person's side (`packages/skill-library`): a curated catalog, a preview with flags before adding, a daily check for newer versions and a line diff before updating, source-pinned versions; the assistant, learning and Node use learned skills only | Delete has no confirmation (it goes to Trash, with Undo); learning writes validated versions after a notice, with no review-first flow. The browser reads public GitHub repositories only; private ones need the CLI | [04](04_MODULE_SKILL_FORGE.md) |
| Completed and Trash | Review, reopen, restore, pin; retirement and purge | Separate retention windows | [07 §1.1](07_MODULE_GOVERNANCE_AUDIT_METRICS.md#11-completed-and-deleted-data-retention) |
| Metrics | Model calls, credits and recorded events, filtered by provider and date; model and purpose lists show the top five with independent Show all toggles; *Your AI plans*: each AI plan's session, weekly and monthly limits with reset times and how much went through Ensemble | Calls without token reports stay visible; Gemini CLI, Antigravity, Mistral Vibe and Qwen Code report no plan usage ([30 §8.1](30_ENGINES.md#81-your-plans-usage)) | [07](07_MODULE_GOVERNANCE_AUDIT_METRICS.md) |
| Connect and Settings | App grants, MCP connections, models, run profiles, automations (each with a switch and model tier), appearance, devices, data controls; Settings search that jumps to a row and highlights it, grouped tabs and an On this page list | Guarded saves merge disjoint fields; overlapping saves keep both values and ask which to save | [02](02_MODULE_INTERACTION_HUB_UI.md), [31](31_CONNECTORS_IN_USE.md) |

## 3. Accounts, spaces and profiles

| Area | What works | Boundary |
| --- | --- | --- |
| Accounts | Signup, password and social login, email verification, recovery, profile, export, deletion; the phone app's sign-in through `/link` (a `mobile` key, listed and signed out in Settings, [26 §4](26_CLI.md#sign-in-the-phone-app)); independent place limits: three for Ensemble, with a fourth-window chooser, and one for Ensemble Node, with Use here | Ensemble's web and hosted desktop windows share one pool; Node, on its own site or in the Nodes tab, has its own. CLI, editor and phone keys are uncapped. Hosted model, app and agent features need a verified email ([02 §16](02_MODULE_INTERACTION_HUB_UI.md#16-accounts-and-public-signup)) |
| Support email | Optional Resend inbound forwarding to a deployment inbox, separate from account email | Shared Resend quota for incoming and outgoing mail | [02](02_MODULE_INTERACTION_HUB_UI.md#inbound-support-email) |
| Google data | Public access/use/storage/sharing/deletion and Limited Use disclosure; notice in Google connector details | Separate Workspace grants; selected providers/settings must honor Limited Use ([07](07_MODULE_GOVERNANCE_AUDIT_METRICS.md)) |
| Spaces | Separate owned spaces, switching, settings copy/sync, export, deletion | Each space is its own content scope ([28](28_ENSEMBLE_SPACES.md)) |
| Sharing | Space and item roles, shares, public links, live presence, page co-editing | Settings, credentials and reminders stay private ([29](29_SHARING.md)) |
| Profiles | Onboarding sets a profession profile, desk and modules. Engineer and Builder profiles can turn on Code, Runs (the agent queue and run history, one switch) and Skills, and start with Runs on; every profile keeps Diagrams, Plots and Metrics (`packages/shared-types/src/modules.ts`). Queue and history share the Runs page | The onboarding profile is set once; Settings cannot switch it. Hiding a module keeps its data |
| Appearance | Brand assets, light/dark/system, fonts, text scale, reduced motion, circular pixel avatars shared by every profile, backgrounds; contextual AI motion, structural loading and static waiting-for-you states | [BRAND](BRAND.md) |

## 5. Assistant

Ask the Hub assistant to find information or make a change in Ensemble. It acts through typed tools. Its instructions stay the same through a chat; each message brings only its own context (date, view, open item, mentions), and records, playbooks and app details come from tools when needed.

Built-in playbooks (the `ensemble` skill's guides, `skills/ensemble/references/*.md`) route each request to a small toolset; saved personal skills add instructions. On the person's own AI subscription, one chat is one session of that agent. Settings → Prompts shows every prompt Ensemble sends. [11](11_HOW_THE_ASSISTANT_WORKS.md) explains the loop; [34](34_ASSISTANT_ACTIONS.md) maps every tool.

| Capability | What works |
| --- | --- |
| Tasks and records | Create and update tasks, people, projects, repositories and profession records; comments, Trash, conversions, history. Clearing the board or a filtered set is one `hub_delete_tasks` call with one Undo |
| Custom boards | List and read a board by its link, id or title; make, change and delete boards and their columns; put, move and take off tasks and notes. Deleting a board always waits for Apply |
| Agent assignment | Assign to Ensemble's agent, Claude Code, Codex, Cursor's agent, GitHub Copilot, Grok Build, OpenCode, Gemini CLI, Antigravity, Mistral Vibe, Qwen Code or Kimi Code on a paired computer or this server, with a run profile and its saved working folder unless a place is named; unavailable saved places block; waits for Apply, then queues |
| Open workspace | Reads surface IDs, selected and visible records, filters and document selection |
| Layouts and documents | Today desks, Context panels, Board overview, widget layouts; block-level page edits after revision and schema checks |
| Dependent actions | `hub_run_workflow`: 2–12 ordered writes, one Apply, references to earlier results, durable per-step receipts |
| Connected apps | Each prompt names the space's connected apps; `hub_list_connections` lists them without tokens; naming an app loads its tools. Guests in a shared space see none. *Tools* switches apps or single tools off per chat, Code thread, run profile, run or AI app, enforced on every path ([Context Bridge §5.5](CONTEXT_BRIDGE.md#55-choosing-which-apps-an-agent-may-use)) |
| Connected items and imports | Search, read, attach, refresh, make tasks, import or merge people, link project containers; preview, start, follow, cancel or undo board imports |
| Files | Read text, hash-checked original and sheet edits, convert to pages, export pages into Files |
| Skills, settings, models | Versioned skill edits; allowlisted settings; provider, model and effort choice |
| Calendars | Google and Outlook: list, create, update, cancel, RSVP, invites, recurrence, availability |
| Web and research | Web search (news with dated stories, results from the past day, week or month), public pages and PDFs read; papers on arXiv and Semantic Scholar newest first or by relevance, a paper's official code with how sure and its licence, related papers, public GitHub repositories, and stock quotes (quotes only, no advice). Ensemble Node gets the same; nothing runs on a paired computer ([11](11_HOW_THE_ASSISTANT_WORKS.md#reading-the-web)) |

- Hub writes run at once by default (Settings → Assistant → "Apply now (with Undo)"); Preview makes them wait. Connected-app writes, settings, workflows and agent assignments always wait for Apply.
- An interrupted workflow step with an unknown outcome is not replayed. Starting an import is not finishing it.
- There is no native email, Slack or Teams send. Calendar invitations can notify guests; some connected-item updates and vendor MCP tools write after Apply.
- Surface context is structured app state, not screenshots or DOM access. Neither the assistant nor Ensemble Node ever opens Ensemble's own web app in a browser ([39](39_ENSEMBLE_TOOLS_AUDIT.md)). Credentials, account deletion, sharing permissions and folder trust are human-only.
- Connected-app content is read only when the person asks for remote content or gives an item link (`assistant/apps.ts`). The attachment button uploads into Files or lists saved Files and searches no connector.
- Files attached in chat, in Ensemble Node or to a task go to the model as the files themselves, whatever their kind; a provider that refuses one gets the request again without it. A person's own subscription agent gets them in its own input form. Ensemble's extracted text of a file is not given to models; plots on a task page arrive as settings and data ([38](38_AGENT_READABLE_FILES.md)).
- Replies, receipts and previews name records by title and link to them; ids stay in tool data and link targets, and show only when the person asks ([11 §4.1](11_HOW_THE_ASSISTANT_WORKS.md#41-records-by-title-ids-for-machines)). In the Hub, links to records (in replies and in agents' output: `ensemble://` handles and Hub addresses) show as chips with the record's title and a task's status and open in the same window ([02 §8](02_MODULE_INTERACTION_HUB_UI.md#8-visual-style)).

## 6. Connected apps and imports

| Path | What works | Guide |
| --- | --- | --- |
| Connect an account | Saves the person's grant or token; imports nothing. The store lists connected apps first and guides each way of connecting | [31 §3](31_CONNECTORS_IN_USE.md#3-ways-to-connect) |
| Sync people | Bounded contact metadata from Gmail, Outlook, calendars, Slack, Teams and GitHub; filters service identities; no bodies, no tasks | [03 §2](03_MODULE_CONTEXT_ENGINE.md#2-connectors) |
| Scheduled fetch | Reads nothing: `fetchAll(…, "schedule")` in `connectors/sync.ts` returns at once | [05 §2](05_MODULE_TASK_ORCHESTRATOR.md#2-scheduled-work) |
| Today calendar | Google Calendar, Outlook (Teams meetings included) and calendar links (ICS) as one calendar, read every 30 minutes; the same event from several calendars shows once (fixed rules, no model) | [03 §2.5](03_MODULE_CONTEXT_ENGINE.md#25-the-today-calendar) |
| Native connected items | Explicit search/read, attach, add task, people, supported write-backs (for example Zotero notes) | [31](31_CONNECTORS_IN_USE.md) |
| Vendor MCP | The vendor's enabled tools with schema, approval and access checks. A server holding personal data needs sign-in or a token; one that answers without an account shows "Connected · public data only". AWS Knowledge, Context7 and Exa need no account | [03 §2.2](03_MODULE_CONTEXT_ENGINE.md#22-remote-mcp-connectors) |
| Board imports | Native board sources and uploaded exports; preview, mapping, background progress, rerun, undo | [27](27_IMPORTS.md) |
| Meeting imports | API-key adapters or vendor tools; transcript files and pastes read without a model; one meeting at a time from Teams, Google Meet and Zoom; source attribution; bounded batches | [03 §2.3](03_MODULE_CONTEXT_ENGINE.md#23-meeting-notes-sources), [§2.4](03_MODULE_CONTEXT_ENGINE.md#24-meeting-transcripts-files-pastes-teams-google-meet-and-zoom) |

A catalog entry is a connection option, not a promise of native search, an importer or sync.

## 8. Models and credits

- Personal API keys are checked and stored encrypted per account. Provider discovery is cached with explicit refresh. Provider and model are always named together; effort levels are validated.
- Included AI defaults to **GPT-5 mini and GPT-4.1 mini**, with **20,000 credits per account per UTC month** (`DEFAULT_MONTHLY_CREDITS`), within each environment's operator ceiling and a per-call reservation. Hosted dev/test uses Visual Studio Azure credits. Luna, Sol and Grok are not currently included; eligible deployments can be explicitly enabled later. Azure paid grounding is opt-in; free web search remains available ([33](33_INCLUDED_AI.md)).
- Included models work on the web, on Ensemble Node and on a paired desktop or CLI, from one list and one allowance per account. A local-only desktop app has none (it uses the person's own keys and AI subscriptions); no Azure key is ever copied to a computer.
- Subscriptions on paired computers are a separate source. External coding engines use their own local sign-in. An agent's app that comes without the agent, the Cursor app or VS Code with Copilot, shows its plan with **Set up**, which installs the agent there with the vendor's installer and signs in ([30 §8](30_ENGINES.md#8-your-ai-subscriptions-for-the-assistant)).
- Run details group agent and model settings, then available tokens, Ensemble credits, estimated prices and vendor plan deltas with distinct units. Missing readings remain explicit.

Details: [01 §6](01_TECH_STACK_AND_ENVIRONMENT.md#6-model-usage-policy), [30](30_ENGINES.md), [33](33_INCLUDED_AI.md).

## 9. Assigned agents and Code

- Assignment creates a durable workspace job that the API or a paired computer claims and runs. The person picks only the agent (or Auto, the agent their Settings → Models names for the task's complexity) in one picker with model, thinking level and context window; where it runs decides the rest: work in a folder or checkout, or research and writing on the server. Branch, Git, instructions, sandbox and limits sit under More options. Continuing an earlier task resumes the coding agent's own session (one conversation across the tasks continued in it); the assistant lists sessions and assigns into one. A new task may continue a session that fits it, a project's tasks share one folder, the agents' own apps list Ensemble's sessions in their projects, and the sessions of retired work are deleted from the agents ([41](41_AGENT_SESSIONS.md)). Engines: Ensemble, Claude Code, Codex, Cursor, GitHub Copilot, Grok Build, OpenCode, Gemini CLI, Antigravity, Mistral Vibe, Qwen Code, Kimi Code ([30](30_ENGINES.md)).
- Run profiles hold model, thinking level, context window, mode, sandbox, network and git permissions, computer, optional working folder and budgets. Assign and Settings reuse Code's folder picker; saved folders apply to Quick assign, the assistant, node and crew runs and the CLI, with explicit assignment places taking precedence ([06 §1](06_MODULE_WORKSPACE_AND_SURFACES.md#1-assigning)). Engines: Claude Code, Codex, Cursor, GitHub Copilot, and through one ACP runner Grok Build, OpenCode, Gemini CLI, Google Antigravity (installed by Ensemble), Mistral Vibe, Qwen Code and Kimi Code. Each coding agent's menus list the models its computer reports, with that model's own levels, windows and fast mode (Claude's 1M window and fast mode, Codex's levels and fast tier, Copilot's long context), and each AI plan's usage (session, weekly and monthly limits with their reset times, read from Claude Code, Codex and Copilot themselves and, with the sign-in they keep on the computer, from Cursor's, Grok's, Kimi's and OpenCode Go's vendors) shows above the foot of the Agents sidebar, on Metrics, in Settings and, for what one run used, inside the run ([30 §8.1](30_ENGINES.md#81-your-plans-usage)). Conflicting jobs run one at a time, and a run that starts changing a folder another run on that computer is changing waits for it, works in a git worktree or goes alongside, as the person chooses (Run unattended waits). Needs me holds exact pending decisions; no mode needs a trusted folder, reading never asks, Review only asks once per other folder it changes, Run unattended never waits and works across the workspace (a coding agent's program that runs as the administrator or changes the computer is asked about in every mode), and only keys, system files, Ensemble's own code and limits the person chose are refused. A run has no minutes or turn limit unless the person sets one. A folder the person trusts is trusted in the engine too. Publishing uses saved approvals.
- Codex, GitHub Copilot, Cursor and Claude Code can run a task in their own cloud on the person's plan (Codex cloud, Copilot cloud, Cursor cloud, Claude Code cloud): a paired computer starts it with the agent's own sign-in, the run goes on while that computer is off, and the computer syncs its state, log and result whenever it is online. It is chosen in Assign, run profiles, a model tier (Settings → Models), the Agents tab and by the assistant and its routines. Settings → Agents → Your agents' clouds shows which clouds each computer can start and how the plan counts them; the other agents have no cloud runs ([43](43_CLOUD_RUNS.md)).
- A stop or restart keeps partial work and marks the interruption instead of claiming success; a paired computer that comes back reattaches a run that kept going and carries on one it lost to a restart, at most twice. Runs keep Results, Files (including those changed outside the run's folder) and Traces, with readable tool JSON, an exact raw view and copy, and incomplete-content warnings ([02 §3.4](02_MODULE_INTERACTION_HUB_UI.md#34-runs-agent-timeline--trace)). Workspace agent runs also record their instruction version, supplied skill signatures and a linked context-fingerprint pack before dispatch ([06 §4](06_MODULE_WORKSPACE_AND_SURFACES.md#4-evidence-and-review)).
- On the web, code review, editing, source control and the terminal go through a paired computer; ordinary accounts cannot reach the server's filesystem or terminal.
- Code's **Agent** view holds threads with the person's own coding agent, in a folder on one of their computers or in no folder: each message is a chat run that continues the agent's session, @mentions point it at tasks, people and files, its questions are Needs me cards in the thread, its changes open in the review, a reply can be kept on a page with no model involved, and through Ensemble's tools it also reads and changes tasks, pages, boards, diagrams, plots and connected apps. A new session gets Ensemble's versioned turn packet (the run's rules, the run profile, the skills it may need, pointed to by path, the project, the Context DB slice, acceptance criteria) and later messages only what changed; Ensemble runs the checks the agent reports again and shows each state of a turn apart (finished, files changed, checks passed, accepted, pull request); switching agent or forking a thread starts a new session with a handoff record ([16 §9](16_CODE_TAB.md#9-the-agent)).
- A Code thread can work as a team: its own agent leads, hands each step to a role the person chose (a child thread on the same computer with the role's agent, model and skills, in the folder or a worktree of it, never in a broader mode), ends its turn and is woken with the roles' reports, sending findings back to the same role until the work settles. At most four roles work at once and the lead is woken at most 30 times per message ([16 §9](16_CODE_TAB.md#work-as-a-team)). Assigning a board task with its team on starts such a thread in a folder the person chose, linked to the task, whose outcome moves the task once when the team settles ([06](06_MODULE_WORKSPACE_AND_SURFACES.md#with-a-team)).
- OS sandbox, in beta and off by default ([24 §1](24_DESKTOP_SANDBOXING.md#1-the-os-sandbox-is-in-beta)): Seatbelt (macOS), bubblewrap or Landlock (Linux), the sandbox-runtime account (Windows). With it off, the run mode, folder trust, the floor and the judge still apply to every run.

Details: [05](05_MODULE_TASK_ORCHESTRATOR.md), [06](06_MODULE_WORKSPACE_AND_SURFACES.md), [16](16_CODE_TAB.md), [24](24_DESKTOP_SANDBOXING.md), [25](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md).

## 10. Data controls and measurement

- Settings → Data → Danger zone: type a scope-specific phrase, then confirm again. Deletion and its receipt are one transaction. Everything erases usage details, metrics, baselines and audit payloads; used credits stay charged ([07 §6](07_MODULE_GOVERNANCE_AUDIT_METRICS.md#6-data-erasure)).
- `IncludedCreditBalance` is keyed by an HMAC of the account email, so erasing a workspace or recreating the account does not renew the allowance.
- Metrics uses recorded events and says when observations are too few. Included credits are metered apart from provider cost estimates.
- The Hub logs how signed-in people use it (screens, active time, named actions; never content) for the operator's dashboards ([07 §1.3](07_MODULE_GOVERNANCE_AUDIT_METRICS.md#13-the-operators-interaction-log-and-dashboards)).
- Each person's AI activity (model calls with prompts and answers, automations included, tool-call inputs and outputs, errors with their stacks, server and runner logs) is kept for 30 days, then deleted ([07 §1.4](07_MODULE_GOVERNANCE_AUDIT_METRICS.md#14-the-ai-activity-log)).

## 11. Not supported

| Area | Boundary |
| --- | --- |
| Recurring workflows | Fixed product schedules only |
| Semantic retrieval | Vector fields are unused; retrieval is ranked word search plus links between saved records ([03 §5](03_MODULE_CONTEXT_ENGINE.md#5-shared-retrieval-and-briefs)) |
| Skill learning | Learned only from completed work as it moves to Trash ([04 §4](04_MODULE_SKILL_FORGE.md#4-completed-work-learning)); older work is not mined |
| Audio, video, scans | Ensemble performs no OCR or transcription; the selected model or agent reads the attached original within its own format support ([38](38_AGENT_READABLE_FILES.md)) |
| File redesign | Format-specific edits only |
| Record and settings control | Registered operations and allowlisted settings only; no SQL, secret or permission changes |
| Audit hardening | Hash-linked ledger only: no INSERT-only role, full content-hash verifier, OpenTelemetry export or `eval/` corpus |

## Principles

1. **Work keeps its context.** A task links a project, repositories, people, files, meeting notes and skills; its page and run history stay with it.
2. **The person chooses what comes in.** Connecting an app imports nothing. Content arrives only through explicit search, attach, upload or import.
3. **Several ways to work.** The Hub assistant operates the app, assigned agents do research or code work, and the CLI and editors read the same context.
4. **Model choice is explicit.** Personal API keys, subscriptions on a paired computer, or included models with a monthly allowance.
5. **Changes are reviewable.** Apply and Undo, run permissions, publishing approvals, revision checks and run evidence each have a job. A chat reply is not proof that an action succeeded.

## In the code

The repository’s current license is [FSL-1.1-MIT](../LICENSE.md).

### 7. Core domain model (shared across modules)

`apps/hub-api/prisma/schema.prisma` and `packages/shared-types/src/` are authoritative. Roles:

| Records | Role |
| --- | --- |
| `User`, `Session`, `ActivePlace`, `AuthIdentity`, `EmailToken`, `AuthFlow` | Account and profile, hashed sessions, account window leases (three Ensemble places and one Node place independently, three-minute expiry, same window renews while its pool has room), login identities, recovery and verification |
| `InboundEmailReceipt` | Resend IDs for deduplicating successful support forwards, no addresses or mail content |
| Extra `User` rows with `ownerId` | Spaces. Request `userId` is the open space; `accountId` is the signed-in person |
| `SpaceMember`, `Share`, `Contact`, `SpaceTransfer`, `PublicLink` | Membership, item shares, contacts, ownership transfer, public links |
| `Task`, `TaskPage`, `PageBoard`, `BoardLabel`, `PageRevision`, `PageTemplate` | Work and its documents, page-board/column membership, board-specific overview tiles, each board's labels (items keep the names), nesting, revisions, private templates |
| `Person`, `PersonIdentity`, `Project`, `Repo`, `Deliverable`, project links | Saved context; external identities are separate from display names |
| `Artifact`, `ArtifactChunk`, `Extraction`, `ContextSuppression` | Saved source content, extracted metadata, deletion suppressions. Vector/tsvector columns are unused |
| `Skill`, `SkillVersion`, `AgentRole` | Current personal instruction (authoritative), versions; agent roles (instructions, skills, agent and model) |
| `WorkspaceJob`, `Run`, `RunStep`, `Approval`, `AgentDecision`, `SessionHandoff` | Assignment, attempts, evidence, exact continuations; a Code tab turn's packet and completion states on its `Run`, and the handoff record a new agent session starts from; a team role's child thread names its lead's thread (`Task.parentTaskId`) and its runs the lead's turn that sent them (`WorkspaceJob.parentJobId`); a lead's thread started by assigning a board task names that task (`Task.forTaskId`) and the lead's turn whose settle it last reported to it (`Task.teamSettledJobId`) |
| `AssistantConversation`, `AssistantMessage`, `AssistantWorkflow` | Chat, tool proposals and receipts, dependent-write checkpoints |
| `AssistantRoutine` | Scheduled assistant work, instruction, cadence, latest status and conversation; nullable `builtInKey` is unique per owner |
| `ModelCredential`, `ConnectorApp`, `McpConnection`, `ApiToken`, `Device`, `DevicePairing` | Encrypted keys and grants, API tokens, paired computers |
| `McpOAuthClient`, `McpOAuthRequest`, `McpOAuthGrant`, `McpOAuthRefreshToken` | Hosted MCP client metadata, browser-bound consent/codes, account-owned-space grants and rotating credentials; OAuth access keys reference their grant in `ApiToken` |
| `Document`, `MeetingNote`, `PlotDataset`, `Plot`, `BlockDiagram`, `WidgetLayout`, desk records | Feature content; storage and limits are in the owning guide |
| `AuditLedger`, `MetricEvent`, `InteractionEvent`, `IncludedUsage`, `IncludedCreditBalance`, `IncludedPeriod` | Action history, observations, interaction log, included-model usage and allowance |

Content is scoped by the open space's `userId`; sharing policy limits what a guest may read or write. Credentials, reminders and personal settings never become shared with an item ([28](28_ENSEMBLE_SPACES.md), [29](29_SHARING.md)).

Migration `20261006010000_account_data_lifetime` adds SQL foreign keys that stop writes after account deletion. They are `NOT VALID` (existing rows are not checked) and absent from Prisma's relation model. Never accept generated migrations that drop them; `src/workspace/constraints.integration.test.ts` checks the allowed difference. This is not row-level security.

### 12. Source map

| Area | Main implementation | Guide |
| --- | --- | --- |
| Hub | `apps/hub-web/app`, `components`, `lib` | [02](02_MODULE_INTERACTION_HUB_UI.md) |
| Context and connected apps | `apps/hub-api/src/context`, `connectors`, `people`, `projects` | [03](03_MODULE_CONTEXT_ENGINE.md), [31](31_CONNECTORS_IN_USE.md) |
| Personal skills, library skills, Ensemble's bundled skills | `apps/hub-api/src/routes/skills.ts`, `skills/library.ts`, `jobs/skill-mining.ts`, `cowork/morning-skill.ts`; reading sources in `packages/skill-library`; bundled `SKILL.md` files in `skills/`, embedded by `packages/prompts` | [04](04_MODULE_SKILL_FORGE.md) |
| Agent execution | `apps/hub-api/src/workspace`, `devices`, `remote` | [05](05_MODULE_TASK_ORCHESTRATOR.md), [06](06_MODULE_WORKSPACE_AND_SURFACES.md) |
| Access, audit, retention | `apps/hub-api/src/lib`, `sharing`, `spaces`, `jobs` | [07](07_MODULE_GOVERNANCE_AUDIT_METRICS.md) |
| Assistant | `apps/hub-api/src/assistant` | [11](11_HOW_THE_ASSISTANT_WORKS.md) |
| Ensemble Node | `apps/hub-api/src/node`, `apps/cli/src/tui/node.ts`; the website in `ensemblework/ensemble-node` | [35](35_ENSEMBLE_NODE.md) |
| Files | `apps/hub-api/src/files`, `apps/hub-web/components/files` | [32](32_FILES.md) |
| Editor context | `apps/context-bridge`, `apps/hub-api/src/bridge` | [CONTEXT_BRIDGE](CONTEXT_BRIDGE.md) |

Directory map: [17](17_REPOSITORY_STRUCTURE.md). Configuration, development and CI: [01](01_TECH_STACK_AND_ENVIRONMENT.md). Setup: root [README](../README.md). Which docs move with which code: `AGENTS.md`. All guides: [index](README.md).
