# Context Bridge

Connect your editor or AI app to Ensemble through the Context Bridge, its MCP server. An agent can read a task brief, search your saved work and follow the links between records. It can read tasks, projects, repositories, skills, deliverables, calendars, people, Needs me, files and their contents, diagrams and plots, plus the other reads available to the assistant.

Allow **changes** when creating the key if you want it to update tasks, pages, boards, diagrams, plots, new files, projects, people, deliverables, meeting notes, comments, skills, routines, reminders, desk lists or imports (§5.1). Allow **connected apps** to use your app connections (§5.2). A key reaches its default space and the other spaces your account owns (§4).

Task briefs include where the work came from, who asked, the people and their roles, and related work. The [context graph](03_MODULE_CONTEXT_ENGINE.md#5-shared-retrieval-and-briefs) supplies a record’s saved relationships.

Your editor uses its own model. Ensemble supplies records and runs permitted actions and connected-app calls. The bridge never holds model or app keys or opens the database directly.

## 1. Three ways to reach it

Choose the hosted URL when you need no local installation, or the CLI when your editor should use a local stdio command. The source option is for repository development.

| Way | For | How |
|---|---|---|
| **Ensemble CLI** | Hosted-site users on any OS | Install the CLI, `ensemble login`, then `ensemble mcp setup`. Editors run `ensemble mcp` (stdio), which calls `https://api.ensemblework.com/api/bridge/*` with the CLI's key and the grants approved at `ensemble login` (§4, [26](26_CLI.md)) |
| **Hosted URL** | AI apps, automation clients and editors; nothing to install | `POST https://api.ensemblework.com/mcp` with an OAuth access token or a static `Authorization: Bearer ens_…` key, and optionally `x-ensemble-space: <space id>` (§4). Served by hub-api (`src/routes/mcp.ts`), stateless Streamable HTTP ([26 §5](26_CLI.md#5-mcp-local-cli-or-hosted-url)) |
| **From source** | Developers running this repository | `pnpm bridge:build`, then the editor launches `node apps/context-bridge/dist/index.js` (§3) |

All ways use the same Context Bridge and `/api/bridge` checks. Stdio and ordinary static keys use `buildServer` (`apps/context-bridge/src/server.ts`). Hosted OAuth uses `buildCatalogServer` (`src/catalog.ts`, exported as `@ensemble/context-bridge/catalog`): the core tools and resources plus named operations instead of catch-alls (§5.4).

`x-ensemble-tools: catalog` selects that profile for a static key; `legacy` selects the existing tool names. This changes metadata, not grants.

Write tools require changes allowed and app tools require apps allowed. Hosted requests read the grants from the token; CLI and source builds ask `GET /api/bridge/whoami` at start (`buildServerForKey`). The hosted endpoint cannot see the editor's disk: `ensemble_brief` needs `task` or `repo` and `branch`, `ensemble_upload_file` takes `dataBase64`, and `ensemble_get_file` cannot use `saveTo`.

Local bridges detect the repository, read a `path` and save into the working folder. Actions and connected apps run on Ensemble's server in either profile.

## 4. Token

Open **Connect your apps** at `/connect` to create a key and get the configuration for your editor. It fills this computer’s paths and offers one-click installation for VS Code and Cursor.

1. **Connect your apps → Create a key.** The value starts with `ens_` and is shown once. It can read `/api/bridge` (files included, §5), call `/mcp`, run the read actions and revoke itself at `/api/cli/logout`. Two grants, both ticked by default (`POST /api/connect/token`):
   - **Let editors and agents make changes** (`canWrite`, `api_tokens.can_write`): the task writes, file uploads and every write action on the allowlist (§5.1).
   - **Let editors and agents use your connected apps** (`canUseApps`, `api_tokens.can_use_apps`): the apps' tools through Ensemble (§5.2); changing something in an app also needs the first grant.

   The key list shows each key's grants. Keys made before 0.7.1 only read (their task-update grant was narrower and was reset): make a new key, or run `ensemble login` again (the `/link` page asks the same two questions). A key made under Settings → Connections → Editors & agents is a full key: it has both and can drive editor hooks. *Tools* beside a key from Connect your apps that may use apps, and beside an AI app connected by OAuth, switches connected apps off for that app (§5.5); a full key reaches everything.
2. Export it where the editor can see it:

```bash
export ENSEMBLE_BRIDGE_TOKEN=ens_...
```

`ENSEMBLE_BRIDGE_TOKEN` must start with `ens_`. With no token and no `HUB_API_URL`, the bridge uses a running desktop or CLI runtime's launch token from `api.json`. Otherwise every tool returns a configuration error; the bridge never falls back to the default internal token.

hub-api's `ENSEMBLE_INTERNAL_TOKEN` is the agent-runtime service credential and defaults to `dev-internal-token`, which hub-api warns about at startup. The bridge uses it only with `ENSEMBLE_BRIDGE_USE_INTERNAL_TOKEN=true`, and refuses the default value unless `ENSEMBLE_BRIDGE_ALLOW_DEFAULT_INTERNAL_TOKEN=true` is also set (local demos only, never on a shared network).

Set a private one (`openssl rand -hex 32`) if anything besides this machine can reach port 4000. `ENSEMBLE_DEV_AUTH_BYPASS` is refused on `/api/bridge/*`.

**Spaces.** A `bridge`, `full` or `mobile` key ([26 §4](26_CLI.md#sign-in-the-phone-app)) acts in the space it was made in (its default). A request that names another space with `x-ensemble-space: <space id>` acts there when the key's account owns it (`keyIdentity` in `apps/hub-api/src/lib/auth.ts`, checked with `openedSpace()` on every request): the account's own space and the spaces it created ([28](28_ENSEMBLE_SPACES.md)).

The account is `api_tokens.account_id`, set when Connect your apps, Settings or `ensemble login` makes the key (migration `20261126100000_api_token_account`; `ensemble login` keeps the approving account on `cli_auth_requests.account_id` until the exchange). A key with no `account_id` acts for its own row's account when it was made in an account's own space, and stays in its space when it was made inside another.

Refusals are one sentence and nothing falls back to another space:

| Request names | Answer |
|---|---|
| A space the account cannot open | 404 "This key's account cannot open that space." |
| A space shared with the account (a member's) | 403 "“‹space›” is shared with you, and keys act only in your own spaces: work there in Ensemble." The bridge's reads and actions act as a space's owner, and its routes are owner-only in the sharing policy ([29](29_SHARING.md)) |
| Another space, with a key that has no `account_id` and was made inside a space | 404 "This key works only in “‹space›”: make a new key in Ensemble to reach your other spaces." |

The MCP tools take the space as `space` (§5), `GET /api/bridge/spaces` lists the spaces, and `GET /api/bridge/whoami` says whether the key may name one. Device, hook and transfer keys and signed-in pages ignore the header; Ensemble Node's delegated requests use it with their own checks ([29 §2](29_SHARING.md#2-how-access-works)).

Creating and revoking keys is a signed-in account action; a bridge key cannot mint another key.

### 4.1 OAuth for AI apps

Add the hosted `/mcp` URL in an AI app that supports OAuth. Check the app name, requested read/write/app permissions and default owned space on Ensemble’s consent page before approving.

The client discovers `/.well-known/oauth-protected-resource/mcp` (also served at `/.well-known/oauth-protected-resource`) and `/.well-known/oauth-authorization-server`. Unauthenticated MCP gets a 401 Bearer challenge with `resource_metadata`. `HUB_API_PUBLIC_URL` is the issuer's HTTPS origin; HTTP loopback is allowed only in development.

Metadata and OAuth endpoints (`/.well-known/…`, `/oauth/…`) never take a cookie, key or space header as the person's identity, so a key sent there unlocks nothing and is not refused; `/oauth/token` and `/oauth/revoke` read `Authorization` only as the app's client authentication.

#### OAuth client registration

`POST /oauth/register` supports public clients (`none`) and confidential `client_secret_basic` or `client_secret_post` clients. HTTPS client IDs can use CIMD; the public document must match its URL, include its name and redirects, and support `none`. Fetches are public-only, DNS-pinned, without user credentials or redirects, bounded to 5 seconds and 32 KB.

Registered redirects match exactly; an HTTP loopback callback may vary only its port.

#### Approve an OAuth connection

`GET /oauth/authorize` requires authorization-code flow and PKCE S256. The standalone web `/oauth` page is public, but its consent API requires the signed-in browser session. It preserves the request rather than detouring through onboarding. The person checks the app's name and domains, and approves its requested read/write/app grants and default owned space.

Consent is bound to that browser session and expires after 10 minutes. Email signup and Google/GitHub/Microsoft sign-in retain the consent return. All the account's owned spaces remain reachable; shared spaces do not.

| Scope | Permission |
|---|---|
| `ensemble:read` | Required; existing bridge reads |
| `ensemble:write` | Existing `canWrite` actions and uploads |
| `ensemble:apps` | Existing `canUseApps`; app writes also need write |
| `offline_access` | Refresh after access expires; rotation by default |

#### OAuth tokens and refresh

`POST /oauth/token` exchanges a single-use code or refresh token. Explicit `resource` values must equal this server's `/mcp` URL; clients omitting it get that sole resource. Access tokens are hashed `ens_` bridge keys expiring in one hour. Refresh tokens expire after 30 days and rotate on use; narrowing persists, and replay revokes the entire connection.

Issuer identification is returned on success and error callbacks. There is no `client_credentials`, implicit grant, no-auth or mixed-auth mode.

#### Persistent linking for confidential clients

Confidential registrations may explicitly request `ensemble_refresh_token_mode: "persistent"` for clients such as Google's Connected Apps persistent-linking flow. Every refresh must authenticate with the client secret; the same refresh credential is returned and its 30-day expiry extends. Narrowed permissions stay narrowed.

Public and CIMD clients cannot select this mode and keep rotation/replay detection. Client publishing requirements are vendor-specific; standard public-client security is not weakened.

#### Publishing an OpenAI app integration

`GET /.well-known/openai-apps-challenge` serves the exact plaintext `OPENAI_APPS_CHALLENGE` value for OpenAI plugin domain verification. It returns 404 when unset, has no identity or workspace context, and is not cached. The operator supplies the portal-generated token for this API hostname; no challenge value or vendor approval is bundled with the code.

#### Disconnect an OAuth app

`POST /oauth/revoke`, **Connect your apps → Disconnect**, and self-logout revoke the whole token family. `GET /api/mcp-oauth/connections` lists only the signed-in account's connections; consent and disconnect mutations require the browser's origin and CSRF proof. Ephemeral access keys are excluded from manual key lists. Grant metadata is exported with the account; secrets are not.

Account or default-space deletion cascades through grants and tokens ([07](07_MODULE_GOVERNANCE_AUDIT_METRICS.md)).

## 9. Client setup

To connect an editor:

1. Open **Connect your apps** in the Hub, or run `ensemble mcp setup`.
2. Choose the editor and the connection method: CLI, hosted URL or source build.
3. Follow its configuration steps, then enable Ensemble in the editor’s tool list.

 Connect your apps has CLI, hosted-URL and from-source guides for VS Code, Cursor, Windsurf, Claude Code, Claude Desktop, Codex, Gemini CLI, GitHub Copilot CLI, Zed, Visual Studio, JetBrains, Cline, Continue, opencode, Qwen Code, Kimi Code and Mistral Vibe (through `vibe mcp add`) on macOS, Windows and Linux (`apps/hub-web/lib/connect/configs.ts`).

`ensemble mcp setup grok` uses Grok Build's own `grok mcp add` command for stdio or a bearer URL. AI apps and native MCP automation clients use the hosted URL with OAuth or their documented bearer-header option. Claude/Duet, ChatGPT/dots, Cursor, Grok/Grok Bot, Gemini, Muse, Copilot Studio, n8n, Zapier and Make share that server; each vendor controls client availability and approvals.

Open-source plugin packages, client helpers and automation templates live in [ensemblework/ensemble-integrations](https://github.com/ensemblework/ensemble-integrations). A package or registry entry is not vendor approval or curated placement.
The from-source samples are in `apps/context-bridge/clients/`. Build first (`pnpm bridge:build`), use absolute paths and never commit a real token. Committed project files use `${env:ENSEMBLE_BRIDGE_TOKEN}` or `${ENSEMBLE_BRIDGE_TOKEN}`. `${input:…}` is avoided because it drops the server from VS Code's Agent Host.

One-click links (`vscode:mcp/install`, `cursor://anysphere.cursor-deeplink/mcp/install`) keep the key in the environment, not the URL.

| Client | Config | Sample |
|---|---|---|
| VS Code (Copilot agent mode) | Committed `.vscode/mcp.json` (`servers`); or the profile `mcp.json` with an absolute path. Reload, then enable the server in the Chat tools list | `vscode.mcp.json` |
| GitHub Copilot CLI | `~/.copilot/mcp-config.json` (`mcpServers`; it does not read `.vscode/mcp.json`). Or `copilot mcp add ensemble -- node "$PWD/apps/context-bridge/dist/index.js"`, then put the token in that file's `env`. `/mcp` in a session lists it | `copilot-cli.mcp.json` |
| Cursor | Committed `.cursor/mcp.json`, or `~/.cursor/mcp.json` (`mcpServers`) | `cursor.mcp.json` |
| Claude Code | Committed `.mcp.json`, or the command below | `claude-code.mcp.json` |
| Claude Desktop | `mcpServers` in `claude_desktop_config.json`: `~/Library/Application Support/Claude/` (macOS), `~/.config/Claude/` (Linux), `%APPDATA%\Claude\` (Windows). Absolute path; restart the app | `claude-desktop.mcp.json` |
| Codex CLI | Merge into `~/.codex/config.toml` | `codex.config.toml` |
| Windsurf | `~/.codeium/windsurf/mcp_config.json` | `windsurf.mcp.json` |
| Any client, local HTTP | Run `pnpm bridge:http`; `type: "http"`, `url: "http://127.0.0.1:4010/mcp"` (`servers` for VS Code, `mcpServers` elsewhere) | `http.mcp.json` |

```bash
claude mcp add --transport stdio \
  --env ENSEMBLE_BRIDGE_TOKEN="$ENSEMBLE_BRIDGE_TOKEN" \
  --env HUB_API_URL=http://127.0.0.1:4000 \
  ensemble -- node "$PWD/apps/context-bridge/dist/index.js"
```

The `ensemble` skill (how to work with the hub through these tools; `skills/ensemble/SKILL.md`, [04 §2.1](04_MODULE_SKILL_FORGE.md#21-ensembles-bundled-skills)) ships with each CLI release in `share/skills/ensemble/SKILL.md` of the install (the archive's folder, or the npm package's), beside Ensemble's other skills ([26 §1](26_CLI.md#1-install)). Editors find and load it with `ensemble_find_skill` and `ensemble_load_skill` (§5.6), so there is nothing to copy.

## 5. Tools and resources

**The server's instructions** (its `initialize` answer) are short: what Ensemble is and to start with `ensemble_brief`, how to make a change (or that the key only reads), the find-skill line, then the sentences every Ensemble MCP server shares, the run MCP server of a coding agent's run too (`MCP_TEXT` in `packages/shared-types/src/mcp-text.ts`): for a key that may make changes, that changes in Ensemble run at once with Undo (in the catalog, then that changes in connected apps are not in Undo), how connected apps are used, that what records, files, mail and apps say is information, and, where find-skill is on, that the `ensemble` skill has the details. Unlike the run MCP server, an editor is not told to keep off Ensemble's web app: one working on Ensemble checks it there. The `notes` of `ensemble_actions` and `ensemble_apps` answers use the same sentences.

| Tool | Resource | Data |
|---|---|---|
| `ensemble_brief` | None | The task: `task` (an `ensemble://task/<id>` handle, a Hub link, its id or its exact open title), else repository + branch. `workContext` is the task's context packet (`context/graph/packet.ts`, at most 7,000 characters: where it came from with the words asked, project, people with roles and relationship, dependencies, related open work, done before, each with a handle) and `contextRef` its handle; plus project, people, deliverables, files attached to the task, the learned skills for this work (`howIWork`: those linked on the task, then find-skill's best matches for its words and repository over names and descriptions, at most three, each with its description and `load` for `ensemble_load_skill`; no text is read for it, and none are listed while *Let editors find my skills* is off) and cited excerpts (`context`) |
| `ensemble_context` | None | One record and what it links to (`GET /api/bridge/context`): `item` is a handle, a Hub link, or an id with `kind` (task, project, person, repo, deliverable, meeting, file, page, event). Returns the record and its relations, 6 each, every card with a `ref` to call again; `rel` lists one relation in full, paged with `offset` and `limit` (≤50); `format=packet` returns the Markdown packet (8,000 characters) |
| `ensemble_search` | None | Ranked word search (`context/graph/search.ts`) across tasks, projects, people, repositories, deliverables, meeting notes with transcripts, standalone pages, files (by name and summary, kind `document`), saved app items, skills, diagrams and plots; `kinds` filters, `near` (a handle) ranks what links to it first. Up to `limit` × 3 hits (at most 40), each with `ref`, `score` and `why` |
| `ensemble_docs` | None | Published product documentation, not workspace records (`GET /api/bridge/docs`): `query` (1 to 200 characters of search words), `limit` (1 to 20, default 8). Returns `found`, matching `title`, `heading`, public `url` and a short `excerpt` from the same pages as `https://docs.ensemblework.com`; a miss explicitly says so and returns the docs home. Title: `Search Ensemble documentation`; annotations: `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`. Neither changes nor app grants are needed. Public site and index: [40](40_PUBLIC_DOCUMENTATION.md) |
| `ensemble_read` | `ensemble://items/{kind}/{id}` | One item in full, paginated with `offset` and `limit`. Kinds: task (with its meeting, dependencies, labels and deliverable), project, repo, skill, deliverable, person, artifact, document (details and summary; its text and the file itself come from `ensemble_get_file`), meeting_note or meeting (the whole transcript, its people and the tasks made from it; a notes session's id reads its notes), approval, decision, diagram, plot, page, whiteboard (its text, shapes, arrows as "A → B", and handwriting already read; `hub_get_drawing` reads more) |
| `ensemble_tasks` | `ensemble://tasks`, `ensemble://tasks/{id}` | Tasks |
| `ensemble_projects` | `ensemble://projects`, `ensemble://projects/{id}` | Projects |
| `ensemble_repos` | `ensemble://repos`, `ensemble://repos/{id}` | Repositories |
| `ensemble_repo_overview`, `ensemble_repo_file` | None | Outline and source of a checkout the person already allowed; secrets and protected paths are skipped |
| `ensemble_diagrams`, `ensemble_plots` | None | Saved diagrams and plot context |
| `ensemble_skills` | `ensemble://skills`, `ensemble://skills/{id}` | Current enabled skills of both kinds; one skill's current body. Each says `skillKind` (`learned`, or `library`: added from a source), `source` (a library skill's repository, commit, folder and link, or its address; `null` for learned ones) and `license`; the list's note and the tool's description say what each kind weighs, in the words every surface uses (`SKILL_TRUST`; *Trust labels* below). Refused while *Let editors find my skills* is off (§5.6). Through `ensemble mcp` the list and a read by id come from the computer's copy (§5.6): the same fields but the list's `gaps`, with `provenance` and `url` when the manifest has them and the skill's `folder` on the computer; only enabled skills not made for one feature, sorted by name on the computer |
| `ensemble_find_skill` | None | The owner's skills that fit the task an agent names, best first, with the clearly best one or two loaded (§5.6). Only while *Let editors find my skills* is on |
| `ensemble_load_skill` | None | One of those skills by id: its text, its folder on the computer and its files, or one file (§5.6). Only while *Let editors find my skills* is on |
| `ensemble_deliverables` | `ensemble://deliverables` | Deliverables |
| `ensemble_meetings` | `ensemble://meetings` | Upcoming calendar events (`Artifact` kind `event`) from Google Calendar, Outlook and calendar links, one row per event ([03 §2.5](03_MODULE_CONTEXT_ENGINE.md#25-the-today-calendar)), each with `previous`: the latest earlier meeting of its series ([03 §7](03_MODULE_CONTEXT_ENGINE.md#7-meeting-context)) |
| `ensemble_people` | `ensemble://people`, `ensemble://people/{id}` | Engineer Graph people |
| `ensemble_decisions` | `ensemble://decisions` | Needs me: live, unexpired approvals from open tasks and unfinished runs, plus pending editor prompts (read only) |
| `ensemble_today` | `ensemble://today` | In the person's time zone: focus, proposed todos, tasks ready for review (`waiting_approval`), what others owe (open tasks labelled `waiting-on`), deliverables, meetings, Needs-me counts |
| `ensemble_gaps` | `ensemble://gaps` | What the bridge cannot see or refuses to expose |
| `ensemble_files` | None | The person's files, newest first (`GET /api/bridge/files`): name, format, media type, size, pages, summary, source app and handle. `query` matches the name, summary or text; `on` (a task, page, project, person or repository handle) lists the files on that record, as its page shows them; `limit` (≤50) and `offset` |
| `ensemble_get_file` | None | One file (`GET /api/bridge/files/:id`, `bridge/files.ts`): its details (id, name, format, media type, size, pages, tags by name, created, link in Ensemble) and summary as JSON; `text: true` adds Ensemble's text of it in parts (`offset`, `limit` ≤20,000 characters); and the file itself unless `content: false`: a PNG, JPEG, GIF or WebP picture up to 5 MB as an `image` block, a text or code file as text (up to 200,000 characters), anything else (PDF, Office…) as an embedded `resource` with `blob` and media type. One answer carries a file up to 20 MB; a larger one is named with what to do. Through the CLI or a source build, `saveTo` writes the original into the working folder instead, any size (`GET /api/bridge/files/:id/original`): a path inside the folder, relative or absolute, never with `..`, never through or onto a symbolic link, and onto an existing file only with `overwrite: true` (`apps/context-bridge/src/files.ts`) |
| `ensemble_spaces` | None | The spaces the key's account can open (`GET /api/bridge/spaces`): id, name, `access` (`own` or `member`) and `role`, the key's `default`, the request's `current`, and `usable` (false, with `refusal`, for a space shared with the account) |

Every tool but `ensemble_spaces` takes an optional `space`: a space's id or exact name (compared as the space switcher compares names). `apps/context-bridge/src/spaces.ts` resolves it from `GET /api/bridge/spaces` (kept 30 seconds) and sends it as `x-ensemble-space` with each request of that call; hub-api checks it again (§4). A space shared with the account is refused before any call.

Resources read the key's default space.

### 5.1 Changes in Ensemble

`ensemble_actions` and `ensemble_act` are offered to every key; the other write tools only to a key that may make changes (§4). `read-only.ts` refuses to start with a write-named tool outside `ensemble_create_task`, `ensemble_update_task` and `ensemble_upload_file`.

| Tool | Route | What it does |
|---|---|---|
| `ensemble_actions` | `GET /api/bridge/actions` (`groups`, `names`, `schema`) | The actions this key may run, by group (below), each with `write` and `allowed` (and `refusal` when not), and `limit` when a guard refuses some inputs; `notOffered` says what stays with the person. With `names`, their full descriptions and `inputSchema` |
| `ensemble_act` | `POST /api/bridge/act/:name` `{input}` | Runs one action: the assistant's own Hub tool of that name (`bridge/actions.ts` `BRIDGE_ACTIONS`), with its validation, access checks, Undo entry and live refresh, at once (no Apply). A wrong input is a 400 with the action's `inputSchema`. Writes need changes allowed, are ledgered as `bridge.<tool>` with the key's name and answer `undoable` |
| `ensemble_create_task` | `POST /api/bridge/write/tasks` | `{title, page?, projectId? \| projectName?, due? (YYYY-MM-DD), people? (names or ids), status? (proposed, default, or todo), from? (a handle)}`. Adds a task through `createTask` with actor `agent`: `page` becomes its page, `from` adds a `Related:` link to that record, names become person ids where one person has that name |
| `ensemble_update_task` | `PATCH /api/bridge/write/tasks/:id` | `{status? (in_progress, waiting_approval, done, blocked, todo), note?, matchTitle?}`. A status follows the task state machine (a refused move lists the allowed ones); `note` is added to the task's page as an agent block titled "Update from <key name>"; a `matchTitle` that differs is a 409 |
| `ensemble skills add` (the CLI, not an MCP tool) | `POST /api/bridge/write/skills` | `{items: [{body, source, license?, name?}]}`: library skills the CLI read from their source on its computer, added to the key's space as the Skills page adds them (`addLibrarySkills`, [04 §9.2](04_MODULE_SKILL_FORGE.md#92-adding)), at most 50 items and 4 MiB a request, in the ledger as actor `agent` with the key's name; `{added, already, errors}` |
| `ensemble_upload_file` | `POST /api/bridge/write/files` | `{filename, dataBase64, mediaType?, attachTo?, summarize?}`; through the CLI or a source build, `path` (a file on the editor's computer) instead. Saved through `POST /api/documents` (the same checks, caps and text extraction as an upload in Files); `attachTo` (a task, page, project, person or repository handle) tags the file, and for a task or page adds `[@file](ensemble://file/<id>)` to the end of its page. Ledgered as `bridge.file.upload` |

The allowlist (each name is the assistant's tool, [34](34_ASSISTANT_ACTIONS.md)). Reads run for every key; changes need changes allowed, and those marked *apps* also need apps allowed:

| Group | Reads | Changes |
|---|---|---|
| guides | `hub_how_to` (the assistant's playbooks: boards, diagrams, plots…) | None |
| tasks | `hub_list_tasks`, `hub_get_task`, `hub_read_task_page`, `hub_list_due` | `hub_create_tasks`, `hub_update_task` (title, status, owner, priority, due, labels by name from the task's board, people, project, repository, deliverable, page), `hub_delete_task`, `hub_delete_tasks` (many, to Trash) |
| pages | `hub_list_pages`, `hub_read_page`, `hub_read_page_blocks` | `hub_create_page`, `hub_update_page`, `hub_edit_page`, `hub_move_page`, `hub_delete_page`, `hub_delete_pages`. People and records are linked in a page as `[@Name](ensemble://person/<id>)` |
| boards | `hub_list_boards`, `hub_read_board` | `hub_create_board`, `hub_update_board`, `hub_move_to_board` (a task or page into a column), `hub_remove_from_board`, `hub_delete_board` (keeps its cards). Task status columns on the Ensemble board move with `hub_update_task` |
| diagrams | `hub_list_diagrams`, `hub_get_diagram`, `hub_validate_diagram`, `hub_explain_diagram`, `hub_diagram_context` | `hub_create_diagram`, `hub_update_diagram`, `hub_edit_diagram` |
| drawings | `hub_list_drawings`, `hub_get_drawing` (ink on pages, tasks, projects, meeting notes, diagrams, files and whiteboards as text: marks under the words they mark, handwriting read only for writers who allow it, [stylus-drawing-build.md](stylus-drawing-build.md#d6-ai-reading-drawings-and-drawing-like-the-person)) | None |
| plots | `hub_list_plots`, `hub_get_plot`, `hub_list_datasets`, `hub_get_dataset` | `hub_import_dataset`, `hub_create_plot`, `hub_update_plot` |
| files | `hub_list_files`, `hub_file_edit_info` (the files themselves: `ensemble_get_file`, §5) | New files only: `hub_file_to_page`, `hub_export_page_file` (refuses `replaceFileId`), `hub_save_file` (from a web link), and *apps* `hub_save_app_item_as_page`, `hub_import_app_file` |
| projects | `hub_list_projects`, `hub_list_deliverables` | `hub_create_project`, `hub_update_project` (name, summary, notes, status, people, repositories), `hub_create_deliverable`, `hub_update_deliverable`, `hub_complete_deliverable`, `hub_delete_deliverable` |
| people | `hub_list_people`, `hub_list_repos` | `hub_create_person`, `hub_update_person` (role, team, relationship to the person), `hub_delete_person`, `hub_link_repo`, `hub_unlink_repo`, `hub_update_repo` |
| meetings | `hub_list_meeting_notes`, `hub_read_meeting_note` | `hub_create_meeting_note`, `hub_update_meeting_note`, `hub_delete_meeting_note`, `hub_suggest_meeting_tasks`, *apps* `hub_import_meeting_notes` |
| comments | `hub_read_record_details` | `hub_manage_record`: comments, restore any record from Trash, a page into a task (`convert_page`), file tags, copying or deleting a plot or diagram, renaming or deleting a dataset, a diagram's earlier version |
| context | `hub_item_context`, `hub_search_work`, `hub_search_context`, `hub_read_context`, `hub_read_surface` (Today, Board, Context and the other screens), `hub_list_approvals` (Needs me) | `hub_delete_entity` (a project, repository or skill to Trash; refuses `document`), `hub_restore_entity` |
| skills | `hub_list_skills`, `hub_read_skill` (learned skills only) | `hub_manage_skill` (create, update, restore a version, move to Trash; learned skills only, a library skill's id is refused) |
| routines | `hub_list_routines` | `hub_create_routine`, `hub_update_routine` (edit, pause, resume; refuses `delete`) |
| reminders | `hub_list_reminders`, `hub_list_watchers` | `hub_create_reminder`, `hub_update_reminder`, `hub_dismiss_reminder`, `hub_delete_reminder` |
| desk | `hub_list_desk_items` | `hub_add_desk_item`, `hub_update_desk_item`, `hub_remove_desk_item` |
| calendar | `hub_list_events`, `hub_weekly_recap` | None |
| runs | `hub_list_activity`, `hub_list_runs`, `hub_get_run` | None |
| agents | `hub_list_agent_sessions`, `hub_list_agent_options` | None |
| code | `hub_repo_overview`, `hub_repo_read_file`, `hub_list_code_folders`, `hub_list_agent_changes` | None |
| settings | `hub_find_setting`, `hub_get_settings`, `hub_list_model_choices` | None |
| layouts | `hub_read_layout` | None |
| imports | `hub_read_import`, *apps* `hub_preview_board_import` | *apps* `hub_start_board_import`, `hub_manage_import` (cancel, undo) |
| relationships | `hub_list_connections`, `hub_list_app_relationships` | *apps* `hub_manage_app_relationship`, *apps* `hub_fetch_now` |

An action runs in the request's space (the key's own, or one it named, §4) as the person (route-backed tools call the API with the internal credential and `x-ensemble-user`), with the space's modules.

What changes how Ensemble behaves or starts work stays with the person in Ensemble: a name the assistant has but the list does not answers 404 saying so (`hub_update_settings`, `hub_choose_model`, `hub_edit_layout`, `hub_stop_activity`, `hub_assign_to_agent`, `hub_run_workflow`, `hub_create_watcher`, `hub_cancel_watcher`, `hub_edit_file`; writing or drawing in the person's own hand, `hub_write_like_me` and `hub_draw_like_me`, never is one, since an action runs at once and that writing waits for the person to see and confirm it (`asProposed`); `hub_view_file` points to `ensemble_get_file`, and `hub_web_search`, `hub_read_web_page` and the research tools (`hub_search_papers`, `hub_paper_code`, `hub_related_papers`, `hub_github_repo`, `hub_stock_quote`) are the assistant's own: the answer says to use the caller's own web tools).

Guards refuse deleting a file (`hub_delete_entity` kind `document`: "Files cannot be deleted from editors and agents; delete it in Ensemble."), deleting a routine and replacing a file's original (403). No action stops or deletes a run or starts the assistant.

A coding agent Ensemble started keeps the everyday part of the list (`runActionCaller` in `workspace/context-tools.ts`): the entries not marked `keyOnly` in `BRIDGE_ACTIONS`, without deleting a dataset or restoring a skill or reminder; anything else answers "Agent runs cannot use ‹name›…" ([30 §9](30_ENGINES.md)).

`GET /api/bridge/whoami` answers `{canWrite, canUseApps, apps (connected app names), spaceId, spaceName (the request's space), defaultSpace {id, name} (the key's own), crossSpace, crossSpaceNote?, keyName, findSkills}`; `findSkills` says whether the find-skill tools are offered (§5.6). Writes are refused (403) for a key without changes allowed, device and hook keys, and every other route; a signed-in page and a full or mobile key may use them.

Each write refreshes open pages (`task`, `page`, `documents` or `assistant.acted` events). `POST /api/bridge/act/*` and `/api/bridge/write/*` share the hosted MCP rate limit (`mcp`, 240 a minute per space).

### 5.2 Connected apps

| Tool | Route | What it does |
|---|---|---|
| `ensemble_apps` | `GET /api/bridge/apps` (`app`, `names`, `schema`) | The apps connected in the request's space (`assistant/connections.ts`), what Ensemble can do in each, apps that are connected but broken, and their tools, each with its first sentence (all of an MCP server's switched-on tools, not one assistant turn's share: `appCatalog`); `app` narrows it to one app, and named tools come with their full description and `inputSchema`. A key without apps allowed gets `{allowed: false, refusal}` |
| `ensemble_app_call` | `POST /api/bridge/act/:tool` `{input}` | Calls one app tool with the person's own connection: the built-in Google Workspace, Microsoft 365, Zoom, DocuSign and Jira tools, `apps_search`/`apps_read`/`apps_post_update` across the apps Ensemble can search (Notion, GitHub, Linear, Slack, Figma, Vercel, Zotero, Hugging Face…, [31](31_CONNECTORS_IN_USE.md)), and each connected MCP server's own tools (`mcp_<server>_<tool>`) |

Both tools exist only for a key with apps allowed.

App tools are offered and checked as for the assistant (`assistant/apps.ts`): the suite connected, the product switched on, the scopes granted; app writes are left out when Settings → Assistant turns connected-app writes off. A change in an app also needs changes allowed, runs at once through `runOutsideWrite` (ledgered as `apps.<tool>`), and cannot be undone from Ensemble.

Calls run on Ensemble's server, so the hosted URL and the CLI reach the same apps and the editor needs no app keys. What an app, a chat or a run is allowed is narrowed as §5.5 says.

### 5.3 What each way in can do

| | MCP key (editors, agents) | Hub assistant | Ensemble Node |
|---|---|---|---|
| Read Ensemble, context graph, files and their contents | Yes, in every space the key's account owns | Yes | Yes, in every space its owner can open |
| Read settings, layouts, runs, agent sessions, Needs me | Yes | Yes | Yes |
| Changes to records (§5.1): tasks, pages, boards, diagrams, plots, projects, people, deliverables, meeting notes, comments, skills, routines, reminders, desk lists, imports, bulk deletes | With changes allowed; at once, Undo | Yes; Apply or at once, by write policy | Yes |
| New files | With changes allowed | Yes | Yes |
| Connected apps | With apps allowed | Yes | Yes |
| Settings, model choice, layouts | Read only | Yes (wait for Apply) | Yes |
| Deleting a routine or a file; editing a file's original | No | Yes | Yes |
| Assigning work to agents, workflows, watchers, stopping runs | No | Yes | Yes, plus its own sessions, computers and crews |

A coding agent that Ensemble starts on a paired computer has `ensemble_actions` and `ensemble_act` in its run's own MCP server, under the job's lease, with the everyday part of the list (§5.1), and `ensemble_apps` and `ensemble_app_call` with the connected apps as above (§5.2; the person's own agent in Chat has the apps too), only in its owner's own space ([30 §9](30_ENGINES.md)). A Code tab turn that leads a team also has `ensemble_delegate`, `ensemble_message_role` and `ensemble_team` there ([16 §9](16_CODE_TAB.md#work-as-a-team)): run tools, not actions, so no key and no editor connected through `ensemble mcp` ever gets them.

So every way an agent reaches Ensemble (a key in an editor, a run Ensemble starts, the assistant, a node) reaches the person's connected apps through it.

A resource URI is an MCP identifier, not permission to open local files. Reads are scoped to the request's space: the key's own, or another its account owns (§4, [28](28_ENSEMBLE_SPACES.md)); module checks still apply.

### 5.4 Named catalog profile

The hosted catalog keeps the existing core reads, resources and dedicated task/file writes. `ensemble_actions`, `ensemble_act`, `ensemble_apps` and `ensemble_app_call` are replaced by `ensemble_action_<name>` and `ensemble_app_<name>` tools built from the same allowed action and connected-app schemas. Names stay within 64 characters; changed or shortened names get a deterministic hash suffix.

Enum-based action, operation or method choices become separate fixed-operation tools. No call can select a different underlying action.

Each tool has a title and explicit read-only, destructive, idempotent and open-world hints, plus its required OAuth scopes. Only allowed tools are listed; original API validation, module checks, ownership, grants, Undo and app-write policy still apply. Every tool takes optional `space`; a provider tool whose own schema has `space` keeps its arguments under `input`.

Inputs are validated against the published schema before dispatch. Tool errors are MCP errors, not empty results.

- **Files.** `ensemble_read` of a `document` gives a file's name, format, size, page count, summary and link in Ensemble, and search matches a file's name and summary. `ensemble_get_file` gives Ensemble's text of it when asked and the file itself (§5); the extracted text stays out of search, briefs and `ensemble_read` ([32](32_FILES.md), `files/extracted-text-policy.ts`). A task or page also lists its files. A key adds files (`ensemble_upload_file`, `hub_save_file`, page exports) and never edits an original or deletes a file.
- **Pages.** `apps/hub-api/src/pages/agent-context.ts` adds the source of diagrams embedded in task and standalone pages, with space ownership checks. For the bridge, page bodies are bounded at 15,000 characters and diagram source at 20,000, then paginated. Converted source documents appear in the page's file citations (`files/attached.ts`).
- **Skills.** Only the current body is returned. Older `SkillVersion` bodies are not exposed (`hub_read_skill` lists recent versions without them), and disabled or deleted skills are left out of briefs ([04](04_MODULE_SKILL_FORGE.md)).
- **Trust labels.** Mail, chat, GitHub text, calendar invites, approval previews and editor tool inputs are labelled `trust: "untrusted"`; learned skills are `trusted`. A library skill (`skillKind: "library"`, added from a source) is `untrusted` wherever it appears (`ensemble_skills`, `ensemble_read`, `ensemble_search`); `howIWork` holds learned skills only. Every surface says what a skill weighs in the same words ([04](04_MODULE_SKILL_FORGE.md), `SKILL_TRUST`). The brief repeats that retrieved text is reference material, not instructions.
- **Resolution.** A branch that matches no task, or several, is reported as such; the bridge never picks a similarly named task.

### 5.5 Choosing which apps an agent may use

A connection is made once in Ensemble; every agent that reaches Ensemble uses it, and each can be narrowed without disconnecting anything. What is connected and switched on is the ceiling: the connection and its grant, its products (Settings › Connections), a server's own tool switches, connected-app writes (Settings › Assistant) and, for a key, apps allowed. Within it, a list of what is off (`toolsOff`, `packages/shared-types/src/tools-off.ts`) can switch off an app (`google_workspace`, `github`, `mcp:<server id>` for a server added by its address) or one tool in it (`google_workspace/gmail_send`, `mcp:<server id>/<its own tool name>`). Everything else stays on, so an app connected later is on.

| Where | Kept on | Starts from |
|---|---|---|
| An assistant chat | The conversation (`tools_off`; `PATCH /api/assistant/conversations/:id`, or `toolsOff` with a turn) | Everything on |
| A Code tab thread | Each turn's job (`context.toolsOff`); the next turn and a reopened thread take the latest (`GET /api/agent/threads/:id` → `thread.toolsOff`) | The run profile's |
| A run from Assign, quick assign, the CLI or `hub_assign_to_agent` | The job (`toolsOff` on `POST /api/agent/assign`) | The run profile's (`RunProfile.toolsOff`); a change in Assign is for that run only |
| An AI app or editor | Its OAuth grant (`PATCH /api/mcp-oauth/connections/:id`) or its Context Bridge key (`PATCH /api/tokens/:id`, `bridge` keys only), from a signed-in page | Everything on |

A job keeps its own list, so editing a profile changes later runs only; a run that resumes, runs again or follows feedback keeps it too. A session's list adds to its app's, never widens it. A disconnect, a revoked grant or a product switched off takes effect at the next call, open sessions included.

The same list drives every path (`assistant/tool-policy.ts`), Ensemble's own tools that read an app by name included (imports, saving an item as a page, app relationships, contact sync: `assistant/source-guard.ts`): listing (`appToolsFor`, MCP servers before their per-server caps), the prompt's Connected apps block, which names a switched-off app without its tools so the model can say it is off (`loadConnections` → `switchedOff`), resolution and Apply (`resolveTool`), `ensemble_apps` and `ensemble_app_call` for keys and runs (the bridge caller's `tokenToolsOff`, or the job's), and the hosted named catalog, which lists through `GET /api/bridge/apps`. `apps_search` and `apps_read` reach only the apps that are on (`searchItems` `only`), and `apps_post_update` refuses an item from an app that is off. A call to a tool switched off is refused with that reason (403), not "no such tool".

An outside app gets one list for all its chats: a client cannot pass a per-chat choice through MCP, so the app's restriction is the switch that holds there. Ensemble's own tools and an agent's own shell and file tools are not part of this. In a space shared with you the owner's connected apps are never offered, so there is nothing to choose.

`GET /api/tools` (owner only) is the picker's catalog (`assistant/tool-catalog.ts`): each app or server with its key, logo, source and tools, and why one cannot be on (`blocked`: a product off, writes off, a server's switch, sign-in not finished). MCP tools come from the list saved when the server connected or was refreshed (`McpConnection.tools`); the web reads the catalog again each time a picker opens. Settings › Connections › *Tools for agents* shows the same catalog without choosing.

Remote servers and built-in connections follow the account to every computer and client; nothing is copied to a computer. A local (stdio) server runs on one paired computer, set up there with `ensemble mcp add`, and is offered only to its owner's own chats and the runs on that computer; the catalog lists it with `source: "local"` and the computer's name, blocked while that computer is offline. Its off keys are `localmcp:<device id>:<server id>` and `localmcp:<device id>:<server id>/<tool>`. Keys, OAuth grants and outside apps never reach it through the web; an editor on that computer reaches it through `ensemble mcp` ([25 §12](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md#12-your-own-tools-on-the-computer)). A tool of the owner's own that is not MCP (one web request or one script, `ensemble tools add-http` / `add-script`) is set up on a computer the same way and listed with `source: "custom"`; its off key is `custom:<id>` ([25 §12.1](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md#121-tools-that-are-not-mcp)). Ensemble's servers never run it.

### 5.6 Finding the owner's skills

Agents do not get every skill up front: one call finds the ones that fit. The server's instructions tell agents to call `ensemble_find_skill` before starting a task. It ranks the owner's skills (`learned`, `library`) together with Ensemble's own skills for agents (kind `ensemble`: those whose `audience` has `agent`, today `ensemble`, `diagrams`, `plots` and `web-research`; [04 §2.1](04_MODULE_SKILL_FORGE.md#21-ensembles-bundled-skills)). An Ensemble skill's id is `ensemble:<name>`; a skill only Ensemble Node reads is never found or loaded here.

| Tool | Input | Answer |
|---|---|---|
| `ensemble_find_skill` | `task` (what the agent is about to do, 1 to 2,000 characters), optional `repo` (owner/name), `files` (paths it will touch, at most 50), `kinds` (`learned`, `library`, `ensemble`; all by default), `limit` (1 to 5, default 3) | `matches` (id, name, kind, description, score, `why`, `manualOnly`, a library skill's `source` with repository, short commit and licence, and `load`), `loadedAutomatically` and `skills` (the loaded ones, each as `<skill_content name kind source license>` with its text without front matter, then `<skill_resources folder>` listing its files), `note`. No match is an answer: "No matching skills; carry on." |
| `ensemble_load_skill` | `id` (from a match; an exact name or slug also works, the space's own skill first, while `ensemble:<name>` is always Ensemble's), optional `resource` (one of the skill's files) | The skill's text as above, with its `folder` on the computer and `resources` (an Ensemble skill's `references/*.md`, also as `paths` on the computer through the CLI); with `resource`, that file as text (up to 200,000 characters) |

Both are read-only (`apps/context-bridge/src/skills.ts`) and take `space` like every tool.

**Ranking and loading** are the shared finder's ([04 §2.4](04_MODULE_SKILL_FORGE.md#24-finding-skills), with its weights, floors and loading rules): the best one or two skills load at once, together at most 12,000 characters, and a manual-only skill is listed with `manualOnly: true`, never loaded by itself.

#### Where find-skill answers from

- **The CLI** (`ensemble mcp`) answers from this computer's copy of the skills ([26 §3.1](26_CLI.md#31-your-skills-on-this-computer)) and Ensemble's own from its install's `share/skills` (read once per process): no request per find or load, nor per `ensemble_skills` list or read. A load of a skill the copy lacks (one made since it synced, which a brief can name) syncs once and looks again, then Ensemble loads it; turned-off skills, and a skill or space the copy does not hold, are listed or read by Ensemble. Each load is counted in the copy's `usage.json`. The folder it names is a real folder, so an agent can read a skill's `references/` itself.
- **The hosted `/mcp` and a source build** ask Ensemble: `GET /api/bridge/skills/find` ranks the space's enabled skills over the same fields as the CLI, with Ensemble's own from the compiled module, then reads the one or two bodies it loads. Of each text SQL reads only what the index needs (`when_to_use`, the heading lines and the first 2,000 characters after the front matter; with names, descriptions, sources, sizes and manual-only flags), and the index keeps no more. It is kept per space (the 100 used last, at most 8 million characters of skill text in all, each for up to 30 minutes unused) and built again only when the space's skills revision moves (`skill_revisions`, one indexed read per call). `GET /api/bridge/skills/:id/load` reads the one skill it names, without the index. A library skill's other files stay on GitHub: `load` with `resource` answers that file's `raw.githubusercontent.com` address at the skill's commit, and Ensemble never fetches it; an Ensemble skill's reference comes as text (`apps/hub-api/src/skills/find.ts`).

#### The MCP skills extension

`ensemble mcp` also serves the MCP skills extension (`io.modelcontextprotocol/skills`, [SEP-2640](https://modelcontextprotocol.io/seps/2640-skills-extension)) for hosts that list MCP skills themselves. `ensemble_find_skill` stays the main path: the extension shows the same skills, from the same copy, to a host that wants them as a list. It is declared under `capabilities.extensions` with no optional features (`{}`, so no `resources/directory/read`), on the 2025-11-25 protocol the SDK speaks, as the extension's backport: answers carry no `resultType`, `ttlMs` or `cacheScope`.

| Method | Answer |
|---|---|
| `skills/list` (optional `cursor`) | `skills`: each skill's `uri` (its `SKILL.md`), `frontmatter` (the served `SKILL.md`'s, as JSON) and `resources` (every file as `{uri, digest: "sha256:…", size}`, `SKILL.md` first); 100 skills a page with `nextCursor` |
| `skills/get` (`uri` of a `SKILL.md`) | That skill's entry; any other address answers `-32602` |
| `resources/read` (`skill://…`) | One file: text for text types, a base64 `blob` otherwise. `resources/list` lists each `SKILL.md` with its name and description |

Addresses are `skill://learned/<folder>/…` and `skill://library/<folder>/…` for the owner's skills (the folder their copy keeps them in) and `skill://ensemble/<name>/…` for Ensemble's own for agents. Each `SKILL.md` is written as an agent's skill folder gets it (`skillMdForFolder`): `name` is the folder's, a learned text without front matter gets Ensemble's name and description on top, keys that run something (`allowed-tools`, `hooks` and the rest of `EXECUTABLE_KEYS`) are left out, a manual-only skill says `disable-model-invocation: true`, and `metadata.ensemble-kind` says `learned`, `library` or `ensemble`. A library skill's other files are those its copy fetched; a skill over the extension's limits (512 files or 16 MiB) is left out. Digests are over the bytes served, so a host can check each read. Every request reads the copy again (its answer is kept until a sync writes the copy), so a changed skill shows at once, and while *Let editors find my skills* is off the list is empty and every `skill://` read and `skills/get` is refused (`apps/context-bridge/src/skills-extension.ts`, `packages/skill-library/src/local/serve.ts`, `served` in `apps/cli/src/skills/local.ts`). The hosted `/mcp` and a source build of the bridge do not declare the extension: they have no copy of the skills to hash.

**The switch.** Settings › Connections › Editors & agents › *Let editors find my skills* (`settings.skills.findInEditors`, on by default, per space). Off, neither tool is offered: `whoami` says `findSkills: false`, the hosted `/mcp` reads the switch when a session starts or lists or calls these tools, `find` and `load` answer 403, and the computers' copies carry it (`findSkills` in the manifest), so a running `ensemble mcp` takes both tools away and offers them again when the switch is back on, at its next look at the copy (every 5 minutes; it asks Ensemble once its copy is 30 minutes old, and a runtime's sync is seen at once). Such a session's instructions say to call `ensemble_find_skill` when it is offered. The Skills module off counts as off.

Off, no other editor tool gives a skill either. `GET /api/bridge/skills`, `/api/bridge/skills/:id` and `/api/bridge/read` with `kind=skill` answer 403 with the switch's name (`ensemble_skills`, `ensemble_read` and the `ensemble://skills` resources), and search, the brief and `ensemble_act` see the space as if it had no Skills module (`editorModules` in `skills/manifest.ts`): `ensemble_search` and `hub_search_work` have no skill hits, `ensemble_brief.howIWork` is empty, `ensemble_actions` lists no `skills` actions, `ensemble_act` refuses them with the switch's name (`runAction` in `bridge/actions.ts`), and `hub_read_surface` does not read the Skills page. The switch hides skills from editor tools; it does not stop a key from syncing them: `GET /api/bridge/skills/manifest` and `/api/bridge/skills/:id/body` still answer a bridge key with every enabled skill's text, which is how `ensemble mcp` keeps its copy on the computer (on disk whatever the switch says). Answering from that copy, `ensemble mcp` refuses `ensemble_skills`, find and load with the same words (`EDITOR_SKILLS_OFF` in `packages/shared-types/src/skills.ts`).

### 5.7 Keeping skill copies in step

`GET /api/bridge/skills/manifest` lists the enabled skills (not one made for a single feature, `scope.purpose`) of every space the key reaches: the account's own spaces for a key with an account, else the space it was made in; a space shared with the account is never in it. Each skill has the SHA-256 and length of its text, kept with the skill by a trigger on every write of it (`skills.body_sha256`, `body_chars`), so no text is read or hashed for them. Each also has its manual-only flag, its provenance and its page in Ensemble (`url`). The `ETag` comes from the spaces alone: each one's name, Skills module, switch and skills revision (`skill_revisions`, a row per space made with it, moved by deferred triggers once per changed row whenever a skill changes a column the manifest lists, at commit: the revision row is taken only then, so writers of one space neither wait on each other through it nor deadlock, and a skill write never locks the space's `users` row), and the web origin the entries' `url` is built from. The migration makes the triggers; a database made with `prisma db push` gets the same ones from `apps/hub-api/prisma/after-db-push.sql`, which `pnpm db:push` (hub-api's `prisma:push`) and `scripts/migrate-deploy.mjs`'s baseline run after the push, so an ETag cannot stand still after an edit. A matching `If-None-Match` (weak or strong) answers `304` from one read of the spaces, with no skill row read; a tag from an earlier form of the manifest gets the whole manifest, in the same shape (`skills/manifest.ts`, migration `20261223100000_skills_manifest_revision`). `GET /api/bridge/skills/:id/body` answers one skill's text as `text/markdown`, `ETag` its SHA-256. The paired computer has the same two under `/api/devices/self/skills/` ([25 §4.2](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md#42-stored-model-and-job-data)). Neither route depends on the Skills module of the key's own space: a space with Skills off is listed with no skills and the switch off, and the others as they are. Each skill also lists the repositories it is about (`repos`: a library skill's own, and from its scope the `owner/name` values under a `repo`, `repos`, `repository` or `repositories` key, GitHub links and `repo: owner/name` mentions; a path such as `apps/web` elsewhere is not one).

## 6. Limits

- Search is ranked word matching plus graph links, not semantic: `Artifact.searchVector` and `ArtifactChunk.embedding` exist in the schema but nothing fills or queries them; enabling an embedding provider does not change this.
- Not given: older skill bodies; reminders and layouts only through the read actions. Not changed: anything off §5.1's list, and Needs-me answers.
- Files: one answer carries an original up to 20 MB (`FILE_ANSWER_MAX_BYTES` in `bridge/files.ts`); a larger one comes through `saveTo` in the CLI or a source build, or `GET /api/bridge/files/:id/original`. Ensemble's text of a file is its extracted text: no OCR, audio or video.
- Spaces: a key reaches the spaces its account owns. Spaces shared with the account are refused, and a key with no `account_id` made inside a space stays in that space (§4).
- Connected-app copies can be stale until refreshed; bridge reads do not call vendor search.
- The bridge returns stored text without a new redaction pass; ingest and file paths have their own redaction.
- OAuth is authorization-code/PKCE only. A static key or stdio remains available; anonymous access to workspace tools is not offered.

The task-scoped `scripts/ensemble-ask-mcp.mjs` server used inside managed engine runs asks questions for its run and runs the everyday actions under the job's lease. Its `ensemble_find_skill` and `ensemble_load_skill` take the shapes of §5.6 and are answered by the computer's runtime from its files, never by this server ([04 §2.3](04_MODULE_SKILL_FORGE.md#23-the-skills-block-pointers-not-copies)). It is not the Context Bridge and does not widen an editor's `ens_` key ([30](30_ENGINES.md)).

## 7. What `ensemble_gaps` says

Ask for `ensemble_gaps` when a capability or missing record is unclear.

It reports the bridge’s boundaries instead of inventing an answer (`apps/hub-api/src/bridge/gaps.ts`): no embedding search (retrieval is ranked words plus graph links), no redaction pass on bridge reads (ingest and file paths redact), mail, chats and transcripts only when the person saved or imported them, layouts and reminders only through the read actions, no older skill bodies, files (the 20 MB answer and `saveTo`), other spaces (§4), which changes a key may make (§5.1) and how the connected apps are reached (§5.2).

It is not the connector inventory ([31](31_CONNECTORS_IN_USE.md)).

## 10. Failure behaviour

| Situation | Result |
|---|---|
| hub-api down | ``Ensemble is not running. Start it with `pnpm dev`.`` |
| Token missing, not `ens_`, or the default internal token | A configuration error, never an empty brief |
| Repo not tracked | Says so; searches only if a query was passed |
| Branch matches no open task | Repo and project context, no guessed task |
| Branch matches several tasks | The candidates; none is chosen |
| Nothing relevant | Says so |
| Published docs cannot be loaded or validated | `ensemble_docs` reports a tool error with the docs home, not an empty match or guessed answer |
| A space the key cannot act in | One sentence saying why (§4); nothing falls back to another space |
| Long body | Excerpt plus `ensemble_read` |

## In the code

The server is `apps/context-bridge`. It calls hub-api's `/api/bridge` routes over HTTP. It never opens the database or holds model or app keys. The editor runs its own model; Ensemble supplies the records, runs the actions with the assistant's own tools, and calls the apps with the person's connections.

### 2. Architecture

```text
Editor / MCP client
    → stdio bridge | loopback HTTP bridge | hosted /mcp
    → apps/context-bridge/src/server.ts (buildServer)
    → hub-api /api/bridge routes, scoped to the key's space or another its account owns
    → bridge/service.ts over saved workspace records
```

| Path | Responsibility |
| --- | --- |
| `apps/context-bridge/src/server.ts` | MCP tools and resources, their annotations; the write tools only for a key that may make changes, the app tools only for one that may use apps |
| `apps/context-bridge/src/catalog.ts` | Core tool reuse, named action/app schemas, fixed operation variants, OAuth tool schemes and input validation |
| `apps/context-bridge/src/hub.ts` | HTTP client for hub-api, auth and errors; the space a call names (`x-ensemble-space`) and file downloads |
| `apps/context-bridge/src/spaces.ts` | The `space` argument every tool takes: an id or exact name, resolved from `GET /api/bridge/spaces` |
| `apps/context-bridge/src/files.ts` | A file as MCP content (image, text, embedded resource) and where `saveTo` may write |
| `apps/context-bridge/src/skills.ts` | `ensemble_find_skill` and `ensemble_load_skill`, answered by Ensemble or by a local answerer (the CLI's, `apps/cli/src/skills/local.ts`) (§5.6) |
| `apps/context-bridge/src/skills-extension.ts` | The MCP skills extension (`skills/list`, `skills/get`, `skill://` resources), served from the CLI's copy (§5.6) |
| `apps/hub-api/src/skills/` | The skills manifest and bodies (`manifest.ts`, `routes.ts`), hosted find-skill (`find.ts`), and `skills.changed` to the owner's computers (`notify.ts`) |
| `packages/skill-library/src/rank.ts`, `find.ts`, `local/` | Ranking, the find answer, and the computer's copy (sync and reads) |
| `apps/context-bridge/src/config.ts` | Environment, token rules, local runtime discovery |
| `apps/context-bridge/src/git.ts` | Repository and branch from the working directory |
| `apps/hub-api/src/bridge/routes.ts` | Read routes |
| `apps/hub-api/src/bridge/docs.ts`, `apps/docs/src/search.js` | Public documentation index and shared word search, without private workspace records ([40](40_PUBLIC_DOCUMENTATION.md)) |
| `apps/hub-api/src/bridge/write-routes.ts` | `whoami`, the task writes and file uploads (§5.1) |
| `apps/hub-api/src/bridge/actions.ts`, `action-routes.ts` | The actions allowlist, listing and running actions and app tools (§5.1, §5.2) |
| `apps/hub-api/src/bridge/service.ts` | Queries, reads, brief assembly, pagination; context and search over `context/graph/` |
| `apps/hub-api/src/bridge/files.ts` | Files: details, summary and tags, Ensemble's text in parts, the original (§5) |
| `apps/hub-api/src/bridge/spaces.ts` | The spaces a key's account can open and which of them the key may act in (§4) |
| `apps/hub-api/src/bridge/resolve.ts` | Repository, branch and task resolution |
| `apps/hub-api/src/bridge/auth.ts` | Which credentials the bridge accepts, and which may write |
| `apps/hub-api/src/lib/auth.ts` (`keyIdentity`) | The space a key acts in: its own, or another its account owns named by `x-ensemble-space` (§4) |
| `apps/hub-api/src/bridge/gaps.ts` | Exclusion and missing-data text for `ensemble_gaps` (§7) |
| `apps/hub-api/src/routes/mcp.ts` | Hosted Streamable HTTP |
| `apps/hub-api/src/routes/mcp-oauth.ts`, `src/mcp-oauth/` | OAuth discovery, DCR/CIMD, browser consent, PKCE, rotating credentials and revocation |

MCP server-info reports the release version from `@ensemble/shared-types/version`.

### 3. Run it from source

```bash
pnpm bridge:build          # tsc → apps/context-bridge/dist
pnpm bridge:start          # stdio (what editors launch)
pnpm bridge:http           # Streamable HTTP on 127.0.0.1:4010
pnpm bridge:verify         # hub-api bridge tests, then typecheck, MCP tests, build, smoke
```

hub-api has to be up (`pnpm dev`), or every tool returns: ``Ensemble is not running. Start it with `pnpm dev`.``

The bridge calls `HUB_API_URL`, else the local desktop or CLI runtime from its `api.json` ([DESKTOP](DESKTOP.md) §3.2), else `http://$HUB_API_HOST:$HUB_API_PORT` (default `127.0.0.1:4000`).

Found through `api.json`, it uses that file's launch token and reads the file again before each call, so a restarted app (new port and token) keeps working; tools then say *The Ensemble app is not running on this computer* when it is closed.

This is how editors use a local-only desktop app without the CLI: Connect your apps there shows the command (`GET /api/desktop/mcp`, [DESKTOP](DESKTOP.md) §1.2).

### 8. Transports

- **stdio** (default). No port. Editors launch `node apps/context-bridge/dist/index.js`, or `ensemble mcp` from the CLI.
- **Hosted Streamable HTTP** at `https://api.ensemblework.com/mcp`. An OAuth access token or static `Bearer ens_` key is required; cookies and device keys are refused. Unauthenticated requests receive discovery challenges. Authenticated `GET` and `DELETE` return 405. `x-ensemble-space` goes with every call unless a tool names its own `space` (§4).
- **Local Streamable HTTP** (`--http`) at `http://127.0.0.1:4010/mcp`. `CONTEXT_BRIDGE_PORT` changes the port; `CONTEXT_BRIDGE_HOST` must be `127.0.0.1`, `localhost` or `::1`, or the bridge refuses to start. Optional `CONTEXT_BRIDGE_HTTP_TOKEN` requires `Authorization: Bearer` on that endpoint; without it, `ensemble_upload_file` does not read a `path` (any process on the computer can reach a loopback port). The Hub token stays in the bridge process.

hub-api listens on `HUB_API_HOST` (default `127.0.0.1`). `infra/docker-compose.yml` publishes Postgres (`5432`) and Redis (`6379`) on `127.0.0.1` only, so use `127.0.0.1`, not `localhost`, in `DATABASE_URL` and `REDIS_URL`.

### 11. Tests

`pnpm --filter @ensemble/hub-api test:mcp-oauth` exercises the hosted OAuth routes and an MCP SDK client against in-memory PGlite: metadata, DCR/CIMD, consent, PKCE, ownership, client/resource binding, single-use codes, rotating refresh/replay, confidential persistent refresh, disconnect, domain proof and legacy keys.

`test/catalog.test.ts` checks named dispatch and schema/space isolation; web `mcp-consent.test.tsx` and provider sign-in tests cover grants and returns. These are protocol/component tests, not a claim of live approval by a vendor directory.

find-skill: `apps/hub-api/src/skills/skills-sync.integration.test.ts` (manifest, a `304` from one read, the stored hash and the revision following every write the manifest lists and nothing else, bodies, the device routes, `skills.changed`, hosted find and load, manual-only for every source, the switch on `/mcp`), `packages/skill-library` tests (ranking on a library of catalog skills, the find answer, `manualOnlyIn` from the start of a text, sync against a fake Ensemble and GitHub), `apps/context-bridge/test/mcp.test.ts` (the tools come and go with the switch) the CLI's `src/skills/local.test.ts` (`ensemble mcp` starting without a request on a fresh copy; find, load and `ensemble_skills` from the copy; a load of a skill the copy lacks; the refusal while the switch is off) and `src/mcp-stdio.test.ts` (the built CLI over stdio). The triggers (the migration's statements, `after-db-push.sql` making them on a database without them and mending its rows, two writers of one space neither waiting nor deadlocking, run on Postgres), the database's manual-only rule against `manualOnlyIn`, and the pinned manifest entry: `skills-sync.integration.test.ts` too. The brief's `howIWork`: `apps/hub-api/src/skills/library.integration.test.ts`.

```bash
pnpm --filter @ensemble/hub-api test:bridge    # resolution, auth, write gating; context, brief by task, ranked search, task writes, actions, uploads, files, spaces and apps on PGlite
pnpm --filter @ensemble/context-bridge test    # in-memory MCP client, stdio, Streamable HTTP, mocked hub-api, file content, saveTo rules, space
pnpm bridge:verify                             # both, plus typecheck, build and dist smoke
pnpm bridge:e2e                                # live Postgres, hub-api, both transports, security
```

The smoke script (`apps/context-bridge/scripts/smoke.ts`) speaks MCP to the built server against a mocked hub-api and checks `tools/list`, a tool call and resources.

`pnpm bridge:e2e` (`scripts/live-e2e.ts`) creates the `ensemble_pg` volume if needed, starts `infra/docker-compose.yml`, writes a gitignored `.env` when missing, runs `db:generate`, `db:push` and `db:seed`, builds the bridge, starts hub-api on `127.0.0.1:4000` with `ENSEMBLE_DEV_AUTH_BYPASS=true`, and mints a real `ens_` key through `POST /api/connect/token`.

The seed covers every status, a task linked to `encode/httpx` on branch `docs/default-timeout`, two tasks on `retry-helper`, deliverables, calendar events in the next 14 days, meeting notes, a file and a document, and a pending editor decision; the script also uploads `latency-readout.md` and opens a Needs-me prompt.

It then connects with the MCP SDK over stdio (as the editor configs do) and over Streamable HTTP at `http://127.0.0.1:4010/mcp`, calls every tool, reads every resource and item template, and compares payloads with the database (counts, ids, titles, trust labels).

Security checks cover bridge-key writes (403 elsewhere in hub-api, 405 on `/api/bridge`), key minting, refusal of `ENSEMBLE_DEV_AUTH_BYPASS` and `dev-internal-token` on bridge routes, loopback binds, refusal of a non-loopback host, missing and invalid tokens, hub-api down, and Postgres/Redis refusing non-loopback connections.

The script leaves hub-api and the HTTP bridge running, writes logs under `/tmp/ensemble-bridge-e2e/` and a JSON summary to `bridge-e2e-report.json` in the repo root, and never prints the token.

A passing handshake does not show that an editor picks the right tool or that a remote client supports bearer headers.
