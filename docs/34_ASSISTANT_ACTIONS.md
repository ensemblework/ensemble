# 34 · Assistant actions

Ask the assistant to work with your tasks, pages, files, calendars and connected apps. Use this guide to choose an action and understand when it needs your review.

## 1. Action map

Describe the result you want in the assistant. Name the records, app or files involved, and review the proposed change when Apply appears.

| To do this | Ask for |
| --- | --- |
| Organize work | Create or update tasks, move cards, edit a board, or delete a selected group of tasks |
| Understand a record | Its linked people, project, meetings, files, dependencies and recent work |
| Act on a meeting | Summarize the work it requested and propose tasks for review on Today |
| Work in connected apps | Find an item, read it, attach it, or post an update to a linked issue |
| Write or edit | Make a precise page edit, change supported file content, or export a page |
| Run an agent | Choose a task, computer, available agent and execution settings |
| Change your workspace | Adjust supported settings, skills, model choices or tile layouts |
| Manage calendars | Check availability, create or update an event, or act on a single occurrence or series |

You can paste a record or board link, or name it exactly. The assistant reads current records and layouts before changing them. For linked changes, it can propose 2–12 ordered actions under one Apply. The full action and tool contracts are [below](#action-tools).

## 2. Writes that always wait for Apply

Review Apply before any connected-app write, including calendar changes, a comment posted back to an issue, or a vendor MCP action.

These Ensemble actions also always wait for Apply: settings and model changes, agent assignment, linked workflows, skill changes, file edits and exports, app relationships, imports, meeting imports, and board deletion.

Other Hub writes follow **Settings → Assistant → Change approval**. The default is **Apply now (with Undo)**, with Undo where supported. Viewers cannot write. Guests cannot use the owner's private connections, imports or layout changes.

The exact tool list is [below](#apply-tool-contract).

## 3. Tiles and layouts

Ask the assistant to read your layout, then describe the tiles to add, remove, move or resize. It keeps tiles you did not ask to change and refuses an edit based on an outdated layout.

| Surface | What you can change |
| --- | --- |
| Profile Today desk and Context panel | A 12-column grid. Tiles are at least 3 × 2, up to 12 columns and 8 rows; some tiles need more space |
| Board overview | Add, remove, move or resize up to four tiles |
| Today's widgets view | Per-tile filters. Board has no widgets view |

## 4. Limits

- **Calendar changes can notify people.** Guest changes, invitations, cancellations and RSVPs can send email. A create or update keeps the event visible in Ensemble; cancel or decline removes the saved copy. Today refreshes other calendar events every 30 minutes and shows each event once.
- **Availability depends on access.** Google needs its free/busy permission; reconnect to grant it. A connection without that permission keeps its other event features. Outlook needs work or school scheduling access. An unknown attendee is never treated as free.
- **Imports run in the background.** Review mapping before starting. A preview expires after 30 minutes. The normal limits, deduplication and Undo rules still apply.
- **Office edits have format limits.** They preserve surrounding content, but do not redesign slides or edit images. Complex spreadsheets are refused.
- **Page exports rebuild the document.** Word and PDF layout can differ. Use Word if a PDF cannot render the characters. Ensemble's text extraction does not read scanned PDFs.
- **Some actions stay with you.** The assistant does not send email, Teams or Slack messages, create arbitrary scheduled routines, run OCR, understand audio or video, or write arbitrary database records. Credentials, elevated permissions, sandbox and folder trust, and destructive account controls remain settings you operate yourself.

Compare access across the assistant, Node and assigned agents in [Ensemble tools](39_ENSEMBLE_TOOLS_AUDIT.md).

## In the code

Tools live in `apps/hub-api/src/assistant/tools/`, with playbooks in `skills/ensemble/references/` (read through `assistant/skills/index.ts`). Turn selection, writes and workflows are described in [11](11_HOW_THE_ASSISTANT_WORKS.md).

### Action tools

| Request | Tools | Behavior |
| --- | --- | --- |
| Create or change tasks | `hub_create_tasks`, `hub_update_task` | Several todos at once, real links, dates and status; detail goes on the task's page |
| Everything around one record | `hub_item_context` (`tools/context.ts`) | One call for a task (its meeting and the words asked, project, people with roles and relationship, dependencies, related open work, done-before, files, runs), a project, person, meeting (summary, decisions, tasks from it, earlier and later meetings of its series), deliverable, repository, file or page. `item` is an `ensemble://<kind>/<id>` handle or a Hub link; `rel` pages one relation (`context/graph/neighbors.ts`, [03 §5](03_MODULE_CONTEXT_ENGINE.md#5-shared-retrieval-and-briefs)) |
| Tasks from a meeting | `hub_suggest_meeting_tasks` (`tools/meetings.ts`) | Reads one meeting with a model in the background and proposes the work it asked for, each with the words it was asked in; proposals wait on Today. Works with the automation off ([03 §4.3](03_MODULE_CONTEXT_ENGINE.md#43-meeting-processing)). `hub_create_meeting_note` and `hub_update_meeting_note` take `projectId`; a new note borrows its series' project, and changing it moves the meeting's open tasks |
| Find work by words | `hub_search_work` | Ranked search across tasks, projects, people, meetings (with transcripts), deliverables, pages, files and saved app items; `near` ranks what links to a record first (`context/graph/search.ts`). Narrowed to `kinds` with no hit, it names up to three records of other kinds titled as the query, exact titles first, with their ids (`otherKinds`): meeting notes kept as a page are found |
| Custom boards | `hub_list_boards`, `hub_read_board`, `hub_create_board`, `hub_update_board`, `hub_delete_board`, `hub_move_to_board`, `hub_remove_from_board` (`tools/boards.ts`) | The person's own boards at `/board?board=<id>`. `board` is an id, a pasted link or the exact title (“EnsembleWork board” finds “EnsembleWork”). A read gives the columns in order and each column's cards top first: tasks with status, due date, priority and owner, notes by page id, fewer per column when a long board would not fit one result (`column` and `offset` read the rest). Column edits apply in order (add, rename, move, colour, remove an empty column); tiles replace the overview. A card is placed after or before another card, or at the top or bottom; a task keeps its status. Shares `pages/boards.ts` with the Board screen's routes. No Undo; deleting a board always waits for Apply and keeps its cards |
| Delete many tasks | `hub_delete_tasks` (one: `hub_delete_task`) | `all: true`, a filter (status, owner, label, project, words) or up to 500 IDs; IDs are fixed before the preview, so later tasks are not swept up; one statement and one Undo entry ("Moved 41 tasks to Trash"); an ID not on the board refuses the whole change |
| Assign a task to an agent | `hub_list_agent_options`, `hub_list_agent_sessions`, `hub_assign_to_agent` | Ensemble's agent, Claude Code, Codex, Cursor's agent, GitHub Copilot (`copilot-cli`), Grok Build (`grok-cli`), OpenCode, Gemini CLI (`gemini-cli`), Antigravity, Mistral Vibe (`mistral-vibe`), Qwen Code (`qwen-code`) or Kimi Code (`kimi-code`), with the model, thinking level and context window the person names; a repository to clone or a folder the computer shared; a named branch and a pull request into any branch, merged on approval or when checks pass; into one of the person's agent sessions, listed with a one-line summary each; profile and computer choice in [11 §8.3](11_HOW_THE_ASSISTANT_WORKS.md#83-running-work-code-and-settings) |
| Current view | `hub_read_surface` | Today, Board (a custom board at `/board?board=<id>` reads as `hub_read_board`), Context, pages/tasks/projects, meeting notes, Files, plots, diagrams, skills, settings (on Connections: the connected apps), Needs me, runs, Code, Completed, Trash, recap, spaces, sharing |
| What is connected | `hub_list_connections` | Each app connected in this space: how, account, tools; failing MCP servers apart; `app` checks one. Never returns a token; empty for a guest ([11 §3](11_HOW_THE_ASSISTANT_WORKS.md#3-context-and-prompt-size)) |
| Find or list items in a connected app | `apps_search`, `apps_read` | `app` is the id from its Connected apps line ("vercel", "todoist"), `kind` narrows; an empty query or one that only names a kind ("all my deployments") lists recent items |
| Post back to a linked issue | `apps_post_update` | Comment on the issue, card or ticket a task came from |
| Tiles | `hub_read_layout`, `hub_edit_layout` | Reads the actual layout first; keeps unrequested tiles; refuses a stale version (§3) |
| Precise page edit | `hub_read_page_blocks`, `hub_edit_page` | Nested block paths, revision and exact expected Markdown; replace text (formatting kept, `find` must occur once), replace or delete a block, insert before/after |
| Linked actions | `hub_run_workflow` | 2–12 ordered writes under one Apply with `$ref` to earlier results ([11 §6](11_HOW_THE_ASSISTANT_WORKS.md#6-apply-undo-and-dependent-actions)) |
| App relationships | `hub_list_app_relationships`, `hub_manage_app_relationship` | Attach, detach or refresh context; app item → source-linked task; import app people; link/unlink project sources; merge People on request |
| Whole-board import | `hub_preview_board_import`, `hub_start_board_import`, `hub_read_import`, `hub_manage_import` | Connected boards or an export in Files; preview containers, samples and mapping; start, check, cancel or undo |
| Original files | `hub_file_edit_info`, `hub_edit_file` | Hash-guarded text changes in Word, PowerPoint, text, code and CSV; spreadsheet cell/row changes (1-based) |
| File ↔ page | `hub_file_to_page`, `hub_export_page_file` | File to page; page to Word, PDF, Markdown or text in Files, optionally replacing a file by its content hash |
| Personal skills | `hub_list_skills`, `hub_read_skill`, `hub_manage_skill` | Create, read in parts, update with `expectedVersion`, enable/disable, restore a version, move to Trash (with Undo) |
| Settings | `hub_find_setting`, `hub_get_settings`, `hub_update_settings` | Keys in `ASSISTANT_SETTING_KEYS` (`packages/shared-types/src/settings-map.ts`) and allowed values; Undo restores them; appearance changes reach the open browser |
| Model selection | `hub_list_model_choices`, `hub_choose_model` | Exact available provider/model for a tier, on existing keys or included credits; credentials unchanged |
| Projects, repositories | `hub_update_project`, `hub_update_repo` | Project fields, People and repository links (`personIds`/`repoIds` replace the list); repository tracking and description |
| Profile lists | `hub_update_desk_item` | Update an existing part, check, objective, timetable, attendance, citation, grade, deploy or similar entry, keeping its ID |
| Other records | `hub_move_page`, `hub_manage_record` | Page nesting with cycle checks; restore one record, convert page ↔ task, diagram/plot/dataset maintenance, file tags, internal comments |
| Calendar changes | `calendar_manage_event`, `outlook_calendar_manage_event` (plus the create/list tools) | Time, title, location, guests, cancel, RSVP, recurrence; one occurrence and the whole series are distinct |
| Calendars and availability | `calendar_list_calendars`, `outlook_calendar_list_calendars`, `calendar_free_busy`, `outlook_calendar_free_busy` | Accessible calendars and provider-reported busy intervals; an unknown attendee is never free |

**Built-in app tools** (shown when granted and the product is on): Gmail `gmail_search`, `gmail_read`; Google Calendar `calendar_list_events`, `calendar_create_event`, `calendar_update_event`; Drive `drive_list_files`, `drive_read_file`; Docs `docs_create`, `docs_append`, `docs_replace_text`; Sheets `sheets_create`, `sheets_read`, `sheets_update_range`, `sheets_append_rows`; Slides `slides_create`, `slides_read`; Outlook `outlook_search_mail`, `outlook_read_message`, `outlook_calendar_list_events`, `outlook_calendar_create_event`; Teams `teams_list_chats`, `teams_read_chat`; OneDrive `onedrive_search`, `onedrive_read_file`; `word_create`, `word_update`, `excel_create`, `excel_read_range`, `excel_update_range`, `powerpoint_create`; Zoom `zoom_list_meetings`, `zoom_list_recordings`, `zoom_get_transcript`, `zoom_get_meeting_summary`; DocuSign `docusign_list_envelopes`, `docusign_get_envelope`; Jira `jira_search`, `jira_get_issue`. Remote MCP tools are named `mcp_<server>_<tool>`.

**Playbooks** (`hub_how_to` takes the name): `tasks`, `boards` (custom boards; a pasted `/board?board=<id>` link routes here), `pages`, `context` (people, projects, repositories, profile lists), `calendar`, `meeting-notes`, `inbox` (mail and chats), `files`, `apps`, `layouts`, `agents` (assignments, runs, Code), `workflows`, `recap`, `settings`, `research` (facts, prices and comparisons: `hub_web_search`, then the source itself with `hub_read_web_page`, with links; news with `news: true` and `freshness`; stock quotes with `hub_stock_quote`; Ensemble Node's `research` skill after a few lines of the assistant's own), `papers` (papers newest first or by relevance, a paper's official code and licence, related papers, a GitHub repository's facts: `hub_search_papers`, `hub_paper_code`, `hub_related_papers`, `hub_github_repo`), `web-files` (a paper or PDF from the web into Files, when the build has `hub_save_file`), and with their module `diagrams` (the `diagrams` skill), `diagram-language` (the full diagram language and worked examples, never routed), `plots` (the `plots` skill), `plot-code` (matplotlib recipes for a plot's Code view, never routed), `personal-skills`. `map` is the `ensemble` skill's own instructions.

Their `tools:` lines cover the remaining tools, including reminders, watchers (`hub_create_watcher`, `hub_list_watchers`, `hub_cancel_watcher`), research and run inspection.

### Apply tool contract

Whatever the write policy, these wait for Apply ([11 §6](11_HOW_THE_ASSISTANT_WORKS.md#6-apply-undo-and-dependent-actions)):

- Every connected-app write (area `apps`): built-in app writes, calendar changes, `apps_post_update`, MCP tools.
- `alwaysHold` tools: `hub_update_settings`, `hub_choose_model`, `hub_assign_to_agent`, `hub_run_workflow`, `hub_manage_skill`, `hub_edit_file`, `hub_export_page_file`, `hub_manage_app_relationship`, `hub_start_board_import`, `hub_manage_import`, `hub_import_meeting_notes`, `hub_delete_board`.

Other Hub writes follow the person's policy (default "Apply now (with Undo)"). Viewers get no write tools. The owner's private connections, imports and layout writes are not offered to guests.

### Layout contract

`tools/native-layouts.ts` implements the layouts; `packages/shared-types/src/desk-layout.ts` is shared with the UI.

| Surface | Stored in | Limits |
| --- | --- | --- |
| Profile Today desk | Preference `desk.layout.<desk>` | 12-column grid; tiles up to 12 columns and 8 rows, at least 3 × 2 (more for some tiles, `tileLimits`) |
| Context panel | Preference `desk.context.<desk>.<tab>` | As desks. Always the tiles the tab shows (without a desk template, the default desk's); Overview, Repos and added tabs have tiles, People, Projects and Graph do not. Context has no widgets view |
| Board overview | Preference `desk.board.insights` | At most four tiles on a 12-column grid of 80 px rows, sized like Today tiles (`sizes`, `insightSize`); a tile without a size shares the row with the others |
| Today's widgets view | `/api/layouts/:surface` | Per-tile filters live here only; Board has no widgets view |

`apps/hub-web/e2e/assistant-tile-catalog.ts` generates `packages/shared-types/src/workspace-tiles.generated.ts` from the UI definitions; `pnpm --filter @ensemble/hub-web test` fails on drift. After changing tile definitions run `pnpm --filter @ensemble/hub-web exec tsx --tsconfig tsconfig.json e2e/assistant-tile-catalog.ts`.

### Action boundaries

- **Calendars.** An explicit create or update keeps that event visible in Ensemble and returns `hubEventId` for meeting-note links (`tools/calendar-receipts.ts`); cancel or decline removes the saved copy. The Today calendar's 30-minute refresh keeps the rest ([03 §2.5](03_MODULE_CONTEXT_ENGINE.md#25-the-today-calendar)); `hub_list_events` reads that merged list, each event once with every calendar it came from. Live tools stay authoritative for changes. Google availability needs the `calendar.freebusy` scope, requested on consent or reconnection; a connection without it keeps event features. Outlook availability needs work/school scheduling access. Guest changes, invitations, cancellations and RSVPs can email attendees.
- **Imports** use the existing bounded job, mapping, deduplication and Undo rules; starting is not finishing. A preview expires after 30 minutes.
- **Office edits** keep surrounding XML and other package files; they do not redesign slides or edit images, and run in the memory- and time-limited worker. Complex spreadsheets are refused.
- **Page export** rebuilds the file, so Word or PDF layout can differ. PDF uses standard fonts and refuses characters it cannot render; use Word for those. Scanned PDFs are unreadable (no OCR).
- **Not offered:** sending email, Teams or Slack messages; arbitrary scheduled routines; OCR; audio or video understanding; arbitrary database writes. Credentials, permission escalation, sandbox and folder trust, and destructive account or data controls stay the person's own settings actions. Area by area, for the assistant, Ensemble Node and a node's agent runs, with why: [39](39_ENSEMBLE_TOOLS_AUDIT.md).

## 5. Tests

`assistant/workspace-actions.integration.test.ts`, `bulk-tasks.integration.test.ts`, `assign-agent.integration.test.ts`, `tools/boards.integration.test.ts`, `tools/calendar-management.test.ts`, plus the connector, import, file, page, skill, settings, schema and space/sharing suites. Automated tests use an isolated database and mocked connector APIs. `apps/hub-api/scripts/assistant-eval.ts` is the opt-in real-model evaluation ([11 §11](11_HOW_THE_ASSISTANT_WORKS.md#11-limits-and-evaluation)).
