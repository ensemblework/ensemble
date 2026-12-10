# 39 · Ensemble tools: what the assistant, a node and its agent runs can do

Choose the agent that has access to the work you want done. The Hub assistant, Ensemble Node, assigned agents and MCP-connected editors have different tools and permissions.

Use this guide to understand those boundaries. For specific assistant requests, see [Assistant actions](34_ASSISTANT_ACTIONS.md).

## 1. How each one reaches Ensemble

| Who you use | Where it can work |
| --- | --- |
| Hub assistant | The chat's current space, with your access there |
| Ensemble Node | Spaces its owner can open, with the owner's role. A room with other people is restricted to its shared space |
| Assigned agent | Its task brief, allowed run folder and permitted task-space actions. Changes and connected apps require the owner's own space |
| Code tab agent | The folder Code has open, and the space that is open: an assigned agent's actions and connected apps, plus your board's task list. Changes and connected apps require the owner's own space |
| MCP-connected editor or agent | The key's space and other spaces its account owns when explicitly selected. Grants control changes and connected apps |

These agents use Ensemble's tools under their existing identity. They do not need to open Ensemble in a browser or ask you to sign in again.

## 2. The matrix

| Work | Assistant and Node | Assigned agent | MCP-connected editor |
| --- | --- | --- | --- |
| Tasks, context and ordinary records | Read and supported changes | Everyday task and record changes | Wider reads and allowed changes, including supported bulk actions |
| Custom boards | Read and change; deletion waits for Apply | Read and change, without deleting boards | Read and change; may delete a board while keeping its cards |
| Pages and notes | Read, write, move, delete and supported file conversion | Work with one page at a time | Also supports permitted bulk page deletion |
| Files | Find, open, save, edit supported originals, tag and Trash | Use attachments and provide evidence | Read, upload, tag and convert; cannot edit an original or delete a file |
| Skills | Read and manage, with Apply for changes | Uses its task's skills | Read and manage when changes are granted |
| Connected apps | Read and supported writes on the owner's connections | Permitted app tools in the owner's own space | Requires app grants; writes also require changes permission |
| Settings, models and layouts | Supported changes with Apply where required | No settings control | Read only |
| Agent runs | Assign and manage; Node also has its own sessions and plans | Report results, attach evidence and ask questions | Read activity, runs and sessions; cannot start or stop work |
| Web | Assistant reads public pages; Node also controls supported browser tools | Uses the computer's browser tools | Uses the editor's available web tools |

Access still depends on the selected space and role. Node cannot use another person's private connections through a shared space. A run works within its job's scope.

## 3. Gaps and where they stand

Use the product's own controls for these actions:

- Restore page history, save private templates or copy pages.
- Decide an approval, accept agent changes or retry a run.
- Change sharing, members, connections, keys or trusted folders.
- Reorder tasks inside an Ensemble board column by dragging them on the Board screen.

Custom-board changes have no Undo. Board deletion waits for Apply and keeps the cards.

MCP keys cannot change settings, model choices or layouts; start the assistant, agents, workflows or watchers; stop or delete runs; delete routines or files; or edit a file's original. Those controls stay in Ensemble.

Assigned agents have a narrower task-focused set of actions. Skills, reminders, routines, imports, profile lists, bulk deletes and wider reads remain with you, the assistant or Node. A run can read a space shared with its owner, but cannot change Ensemble there.

## 4. Never Ensemble in a browser

Ask a node or assigned agent to use its Ensemble tools for your tasks, boards, pages and other work. It already acts under its owner's identity.

Node refuses attempts to open Ensemble's hosted app, API or Node websites through browser tools. It names the relevant Ensemble tools instead. The public landing page remains an ordinary website.

Testing Ensemble's interface as a product is a separate task. A local development app can be opened for that work.

## In the code

What each of Ensemble's agents can do in Ensemble itself, area by area: the Hub assistant, an Ensemble Node, and agents outside Ensemble: an agent run (a coding agent Ensemble started on the owner's computer) and an editor or agent with an Ensemble MCP key (the Context Bridge). The tool names are in [34](34_ASSISTANT_ACTIONS.md), the node's own tools in [35 §6](35_ENSEMBLE_NODE.md#6-node-tools), the run's MCP server in [30 §9](30_ENGINES.md), the MCP key's actions in [CONTEXT_BRIDGE §5](CONTEXT_BRIDGE.md#5-tools-and-resources).

### 1. How each one reaches Ensemble: implementation reference

| Who | Reaches Ensemble through | Where it acts |
| --- | --- | --- |
| Hub assistant | The registry's Hub tools (`assistant/registry.ts`), routed by playbooks ([11 §3](11_HOW_THE_ASSISTANT_WORKS.md#playbook-routing)) | The space the chat is in, with the person's access there |
| Ensemble Node | The same Hub tools, each with an optional `space` (`node/spaces.ts`), plus the node tools (`node/tools.ts`, `node/device-tools.ts`) | Every space its owner can open, with their current role in each; only the room's shared space where other people read ([35 §5.4](35_ENSEMBLE_NODE.md#54-every-space-its-owner-can-open)) |
| An agent run | Its brief (the task's title, description, page, files and the context around it) and the run's `ensemble` MCP server (`scripts/ensemble-ask-mcp.mjs`) | The run's folder on the computer. The MCP server answers on the computer's loopback (`/api/engine/*`); `ensemble_context`, `ensemble_search`, `ensemble_actions`, `ensemble_act`, `ensemble_apps` and `ensemble_app_call` are answered by Ensemble on the web for a task claimed from there, under the job's lease. Actions and connected apps only in its owner's own space |
| The Code tab's agent ([16 §9](16_CODE_TAB.md#9-the-agent)) | A chat run's `ensemble` MCP server with `ENSEMBLE_CODE_AGENT=1`: an agent run's `ensemble_context`, `ensemble_search`, `ensemble_actions`, `ensemble_act`, `ensemble_apps` and `ensemble_app_call`, Chat's `ensemble_list_tasks` and `ensemble_create_task`, and `ask_person`; no `report_result` or browser tools | The folder Code has open on that computer and the thread's space, answered as for an agent run (on the web, under the job's lease). Actions and connected apps only in its owner's own space |
| An editor or agent with an MCP key | The Context Bridge (`ensemble mcp` from the CLI, or the hosted `/mcp`), with a key's grants: changes, connected apps ([CONTEXT_BRIDGE §4](CONTEXT_BRIDGE.md#4-token)) | The key's own space and, when a call names one, every other space its account owns. The assistant's tools on an allowlist (`bridge/actions.ts`): a run's everyday part and the rest marked `keyOnly`, plus the connected apps |

Each one is already signed in as its owner. None of them opens Ensemble's web app in a browser (§4).

### 2. The matrix: implementation reference

A dash means nothing in that column reaches the area. "Same" means the assistant's tools, in every space the node's owner can open. The Code tab's agent has the agent-run part of the last column. "Allowlist" means the assistant's tool of that name run through `ensemble_act` (agent runs and MCP keys made with changes allowed; [CONTEXT_BRIDGE §5.1](CONTEXT_BRIDGE.md#51-changes-in-ensemble)); "MCP" marks what an MCP key has and a run does not.

OAuth clients use the same Context Bridge grants and allowlist through named `ensemble_action_*` and `ensemble_app_*` tools instead of the legacy catch-alls. The core reads, task writes, file uploads and resources remain; enum operations are fixed per tool and inputs use the original action/app schemas. This is a tool profile, not extra authority. Static keys can opt into the catalog with `x-ensemble-tools: catalog` ([Context Bridge §5.4](CONTEXT_BRIDGE.md#54-named-catalog-profile)).

| Area | Hub assistant | Ensemble Node | Agent runs and MCP editors |
| --- | --- | --- | --- |
| Tasks on the Ensemble board | List, read, create, update, delete, restore; what is due (`hub_list_tasks`, `hub_create_tasks`, `hub_update_task`, `hub_delete_tasks`, `hub_list_due`) | Same | Their brief; allowlist: list, read, create, update any field, delete one to Trash. MCP also deletes many (`hub_delete_tasks`), `ensemble_create_task`, `ensemble_update_task` |
| Context around a record (the graph) | `hub_item_context`, `hub_search_work` | Same | `ensemble_context`, `ensemble_search`; MCP also `hub_item_context`, `hub_search_work` |
| Custom boards (`/board?board=<id>`) | List; read by link, id or title; make, change (title, description, tiles, columns), delete; put, place, move and take off tasks and notes (`hub_list_boards`, `hub_read_board`, `hub_create_board`, `hub_update_board`, `hub_delete_board`, `hub_move_to_board`, `hub_remove_from_board`); `hub_read_surface` reads the open one | Same | Allowlist: all but deleting a board; MCP deletes one too (its cards stay) |
| Board overview and layouts | `hub_read_layout`; `hub_edit_layout` (the space owner's only) | Same | MCP reads them (`hub_read_layout`, `hub_read_surface`) |
| Projects and deliverables | List, create, update, complete, delete | Same | Allowlist: all but deleting; MCP deletes too |
| Pages and notes | List, read, create, append or rewrite, block edits, move, delete, export to a file, file to page | Same | Allowlist: the same, one page at a time (MCP: many with `hub_delete_pages`); a page into a task (`hub_manage_record`) |
| Page history, templates, copies | None | None | None |
| Comments | Read, add, edit, resolve, delete internal comments (`hub_read_record_details`, `hub_manage_record`) | Same | Allowlist: same |
| Meeting notes | List, read, write, change, delete; suggest tasks; import from a meeting app (waits for Apply) | Same | Allowlist: list, read, write, change, suggest tasks; MCP also deletes, and with apps allowed imports |
| People | List, add, change, delete; import an app's people | Same | Allowlist: list, add, change (role, team, relationship); MCP also deletes, and with apps allowed brings in an app's people |
| Repositories | List, link, unlink, describe; read a file or an overview | Same | Allowlist: list, link, unlink, describe; MCP reads a file or overview; a run works in its own checkout |
| Reminders and watchers | Reminders: list, add, change, dismiss, delete. Watchers: add, list, stop (`hub_list_watchers`, `hub_cancel_watcher`). The space owner's own | Same, in its owner's own spaces | MCP: reminders list, add, change, dismiss, delete; watchers listed only |
| Routines | List, add, change, pause, resume, delete (`hub_list_routines`, `hub_create_routine`, `hub_update_routine`) | Same | MCP: list, add, change, pause, resume; never delete |
| Today, recap, profile lists | `hub_list_due`, `hub_weekly_recap`, desk lists, `hub_read_surface` | Same, plus `node_overview` across every space | MCP: `ensemble_today`, `hub_weekly_recap`, `hub_read_surface`, desk lists (list, add, change, remove); allowlist `hub_list_due` |
| Files | List, open, save from a web link, copy from an app, edit an original, tags, Trash | Same, plus `node_share_file` and `hub_save_file` from the computer or its evidence | MCP: `ensemble_files`, `ensemble_get_file` (the file itself, its text when asked, `saveTo` through the CLI), `ensemble_upload_file` from the editor's computer, attached to a task or page, `hub_save_file` from a web link; never an original's edit or a file's deletion. Allowlist: list, file to page, page to a new file, tags. A run: `attach_evidence` for its own result |
| Diagrams | List, read, check, make, edit, explain, copy, delete, restore a version | Same | Allowlist: same |
| Plots and datasets | List, read, make, change; import a dataset; rename, delete | Same | Allowlist: all but deleting a dataset; MCP deletes one too |
| Personal skills | List, read; make or change (waits for Apply) | Same | MCP reads current skills and, with changes allowed, makes, changes, restores a version and deletes (at once) |
| Connected apps | What is connected; search, read, attach, post updates; built-in app tools; MCP tools; whole-board imports | Same, from its owner's account space; none in a space shared with them | MCP reads what is connected; with apps allowed `ensemble_apps`, `ensemble_app_call` (the same app tools; changes also need changes allowed), whole-board imports, app relationships and Fetch now. A run (and the person's own agent in Chat): `ensemble_apps`, `ensemble_app_call`, the same app tools with the person's connections; none in a space shared with them |
| Calendars | Saved events; Google and Outlook events and availability | Same | MCP: `ensemble_meetings`, `hub_list_events`; with apps allowed, the calendar app tools |
| Settings and models | Allowlisted settings and model choice (wait for Apply) | Same | MCP reads them (`hub_get_settings`, `hub_find_setting`, `hub_list_model_choices`); never changes them |
| Spaces and sharing | One space per chat; reads spaces and sharing | Every space its owner can open, with their role there | A run: its job's space. MCP: the key's own space and, named with `space`, the other spaces its account owns (`ensemble_spaces`); never a space shared with it |
| Agent runs | Assign to an agent (waits for Apply), sessions, runs, what is running, stop | Its own sessions (`node_session_*`), runs, stop; plans and helpers | MCP reads runs, activity and agent sessions; never assigns, starts or stops. A run: `report_result`, `attach_evidence`, `ask_person`, `secret_http` |
| Needs me | Reads what waits (`hub_list_approvals`) | Same, and its own cards in the chat | MCP: `ensemble_decisions`, `hub_list_approvals` (read); a run: `ask_person` |
| Code folders and agent changes | Reads them | Same, plus its own hands on the computer | MCP reads them; a run: its own folder |
| Trash and Completed | Read them; restore a trashed record | Same | Allowlist: restore a trashed record |
| The web | `hub_web_search` (with `news` and `freshness`), `hub_read_web_page` (public pages and PDFs, no sign-in or scripts), the research tools `hub_deep_research` (several sources at once), `hub_search_papers`, `hub_paper_code`, `hub_related_papers`, `hub_github_repo`, `hub_stock_quote` | Same (the research tools in their tier), plus the browser and capture tools, `web_task`, `browser_shop` | A run: the computer's browser and capture tools |
| Ensemble Node itself | None | Rooms, crews, nodes, routines, memories (`node_*`) | None |
| Ensemble's web app in a browser | None | Refused (§4) | Told not to (§4) |

### 3. Gaps and where they stand: implementation reference

| Gap | Where it stands |
| --- | --- |
| Reading and changing custom boards | The seven board tools (§2) share `pages/boards.ts` with `routes/page-boards.ts`: the same checks, spaces and sharing as the Board screen. The `boards` playbook routes "my EnsembleWork board", "custom board" and a pasted `/board?board=<id>` link. A node reaches a board in any space its owner can open |
| Listing and stopping watchers | `hub_list_watchers`, `hub_cancel_watcher` (with Undo) |
| A node attempting to open Ensemble's web app | Refused before the computer, with the tools to use (§4) |
| Browser popups and live-view controls | Every acting browser tool and `web_task` say which tab a window opened, and `web_task` goes on there; `browser_tabs` lists popups (`popup`, `openedBy`) and, with `browser_close`, is always offered with the browser tools; `live_view {stop: true}` ends a view and keeps the tab ([35 §8.17](35_ENSEMBLE_NODE.md#817-live-terminal-and-browser)) |

Not offered, and why:

| Not offered | Why |
| --- | --- |
| Changing settings, model choice or layouts, stopping or deleting runs, starting the assistant, agents, workflows or watchers, deleting routines or files, or editing a file's original, from an MCP key | These change how Ensemble behaves or start work: they stay with the person in Ensemble, through the assistant (with Apply) and Ensemble Node |
| Skills, reminders, routines, imports, desk lists, bulk deletes and the wider reads from an agent run | A run works alone on its task: it keeps the everyday record changes, and the person or the node does the rest |
| An agent run changing Ensemble in a space shared with its owner | A run acts only in its owner's own space; in a shared space it reads, and the node or the person acts |
| Chat's board tools reaching a hosted account | `ensemble_list_tasks`, `ensemble_create_task` and `ensemble_search` work on the computer's own Ensemble |
| Undo for custom-board changes | `PageBoard` is not an undo model, and a card's move changes page rows whose Trash undo depends on them. Deleting a board always waits for Apply instead |
| Page history, private templates, page copies | Owner-only routes with their own flows on the page (restore a version, save as a template) |
| Ordering tasks inside an Ensemble board column | A drag on the Board screen (`POST /api/tasks/:id/move`); status changes are `hub_update_task` |
| Deciding Needs me items, accepting agent changes, retrying a run | Approvals and code review are the person's decisions ([07](07_MODULE_GOVERNANCE_AUDIT_METRICS.md)) |
| Spaces, sharing, members, connections, keys, folder trust | Permission and credential changes stay the person's own ([11 §8.3](11_HOW_THE_ASSISTANT_WORKS.md#83-running-work-code-and-settings)) |

### 4. Never Ensemble in a browser: implementation reference

A node and its runs act in Ensemble as their owner already. Opening Ensemble's web app to sign in is never needed.

| Where | What happens |
| --- | --- |
| A node's browser and capture tools, `browser_shop` and `web_task` (`refuseEnsembleApp` in `node/device-tools.ts`, called before anything is sent to the computer) | A `url` (or a store in `browser_shop`) on Ensemble's web app is refused: "… is Ensemble itself, not a website to open or sign in to. Use your Ensemble tools: …", naming the board, task and page tools. A `goto` inside `web_task` is refused the same way |
| The origins (`lib/ensemble-origins.ts`) | `app.`, `test.`, `api.`, `api-test.`, `node.` and `node-test.ensemblework.com`, and the server's `HUB_WEB_ORIGIN` and `ENSEMBLE_NODE_WEB_ORIGIN` unless they are on the computer's own addresses (a Hub in development on `localhost` is an app being built). The landing page `ensemblework.com` is a website like any other |
| The node's rules (`node/11-owner-work` in `packages/prompts`) | One routing row: the owner's work (tasks, boards, Ensemble links) and apps through its tools, never a sign-in to Ensemble in a browser. The sign-in skill (`node/skills.ts`) says the same |
| A node's agent run | The run's MCP server tells the agent when it starts (`instructions` in its `initialize` answer, `instructionsFor`, the shared `MCP_TEXT`): it acts in Ensemble through that server and its brief, and never opens Ensemble's web app to sign in or to read the person's work. Testing Ensemble's web app as a product is a run's work, not a sign-in |

## 5. Tests

| Test | Covers |
| --- | --- |
| `assistant/tools/boards.integration.test.ts` | Reading a board by link, id or title; a long board in one result; columns; placing, moving and taking off cards; a task's status kept; deleting held; a node reading where its owner views and changing boards only where they edit |
| `assistant/spaces.integration.test.ts` | Every board and watcher tool stays in its space |
| `assistant/skills/skills.test.ts` | Board requests and pasted links route to the `boards` playbook |
| `node/web-task.integration.test.ts` | Ensemble's web app refused before the computer; the run's MCP instructions |
| `node/persona.integration.test.ts`, `node/instructions.test.ts` | The routing rows as sections chosen by their conditions, each tier within its budget |
| `browser/broker.integration.test.ts`, `node/web-task.integration.test.ts`, `node/live.integration.test.ts`, `node/skills.test.ts` | A popup reported by the click that opened it, listed, captured, closed and sharing its opener's lease; `web_task` going on in it; a live view following it, ended by `live_view {stop: true}` or by `browser_close`; `browser_tabs` and `browser_close` in every turn with the browser tools |
