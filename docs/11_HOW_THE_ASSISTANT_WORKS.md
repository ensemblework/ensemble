# 11 · How the assistant works

Ask the Hub assistant to find information, work on a page or make a change in Ensemble. Include the item you mean, what you want done and any constraints. The assistant uses permission-checked tools and shows receipts for the actions it runs. Save recurring instructions as [Personal skills](04_MODULE_SKILL_FORGE.md).

Use the steps below to provide context, review changes and recover when a call fails. [Assistant actions](34_ASSISTANT_ACTIONS.md) lists the exact available actions.

## 1. Request to result

1. Ask in the dock, inline on a page or in Ensemble Code.
2. The assistant gathers bounded context and the tools your settings allow.
3. Each proposed call is checked for valid arguments, access and write policy.
4. Reads and permitted immediate writes run; other writes become proposals.
5. Review the answer and receipts. Choose Apply to run a saved proposal when asked.

The model never clicks the UI or writes SQL. A call runs only if the turn offered that tool (a lookup by name) and its input passes the schema. Folder tools exist only in Ensemble Code ([30](30_ENGINES.md)).

## 3. Context and prompt size

Make a question specific by naming the records it concerns or using the @ menu. Mentions carry the record’s identity, so a later reload still shows the exact item. If several records match, the assistant asks you to choose. Replies normally show titles and links; ask explicitly when you need an ID.

### Attach a file

Use the attach button to upload from your computer or choose a file already saved in Ensemble. You can also drop or paste files. Attach up to **8 files per message**. The attachment picker does not search connected apps.

The model receives each file itself, not Ensemble’s extracted text. Pictures are image inputs; other formats are file inputs. If the provider refuses the files, Ensemble retries with the files supported for that model, then without files. A subscription agent receives them through its CLI. Earlier messages replay file links without sending the files again.

### Use the open page or a connected app

The assistant receives the current date and time zone, supported view state, selected records and text, and the open item’s relevant fields. Selected text is capped at 2,000 characters; selected and visible record lists at 100 each. It reads structured app data rather than screenshots or the DOM, and every record is checked against the active space’s permissions.

Name the connected app, ask to search connected apps or paste an item link when you want remote content. Connecting an app alone does not authorize reading it for an unrelated question. Saved Ensemble files and context are the default; an unclear source prompts a question first. A guest cannot use the space owner’s private connections.

### Manage a conversation

A model turn receives the conversation's newest messages, as written, without their old context blocks: as many as fit about 8,000 tokens on an included model, 24,000 on your own API key and 4,000 on a local model ([Turn limits](#turn-limits-and-final-answer)). On your own AI subscription, one chat is one session of that agent ([41 §5](41_AGENT_SESSIONS.md#5-assistant-chats-on-an-ai-plan)).

What you and the agent said in that session in the agent's own app comes into the chat before your next message there. It's marked "In the Claude app" (or wherever it was said) with its time, and the agent's answers show without Ensemble's name. In the history a model receives, those messages read "(Said in the Claude app, outside Ensemble) …" (`assistant/outside.ts`).

Stop in the dock asks hub-api to stop the turn (`POST /api/assistant/conversations/:id/stop`) and waits, as *Stopping*, for the turn to end with the reply hub-api saves for it, so the chat says it stopped once. The request is cut only when there is no chat yet, the stop is refused, or the turn has not ended 20 seconds later.

Open recent chats in the dock to return to a conversation. Use its delete button, Delete or Backspace and confirm once to remove it. Deleting the open chat starts a fresh chat. **Settings → Assistant → Prompts** shows every prompt Ensemble sends.

## 6. Apply, Undo and dependent actions

Choose how Hub changes run in **Settings → Assistant**:

- **Apply now (with Undo)** is the default: Hub writes run immediately with Undo.
- **Preview in chat** holds changes for Apply in the chat.
- **Queue in Needs me** holds them on the Needs me page.

`holdsAssistantWrite` in `agent.ts` applies the saved `settings.assistant.writePolicy` values `immediate`, `preview` and `needs-me`. Connected-app writes (area `apps`) and `alwaysHold` tools always wait for Apply ([34 §2](34_ASSISTANT_ACTIONS.md#2-writes-that-always-wait-for-apply)).

Under `preview` and `needs-me`, the inline artifact flow creates a requested diagram or plot (`hub_create_diagram`, `hub_create_plot`) at once. Each turn adds a `writeModeNote` system line saying which writes run now, so playbooks work under every policy.

`POST /api/assistant/apply` resolves calls saved on the authorized conversation and message, checks state, revalidates arguments and permissions, and locks against double Apply. It never accepts a new tool call as approval.

`applyHeldCalls` (`apply.ts`) runs Hub writes in one transaction (30 s timeout) with one Undo group. Calls that name a space (an Ensemble Node's, [35 §5.4](35_ENSEMBLE_NODE.md#54-every-space-its-owner-can-open)) are first checked again in that space, and then run in one transaction and Undo group per space, in that space's scope.

Outside writes (area `apps` or `outsideTransaction`) run afterwards, one at a time, outside the transaction; each is ledgered as `apps.<tool>` or `assistant.<tool>` once done. After a partial failure, receipts separate succeeded, failed and unattempted calls, and Retry does not resend succeeded ones. Connected-app writes have no Hub Undo.

The dock shows a reply's work in `components/assistant/tool-calls.tsx` (styles in `assistant-work.css`). Finished calls fold behind one line ("8 steps · 1 change · 1 failed"), open when one failed.

Each call is one row: an icon for what it touched, its receipt (a failed call names its action, with the error under it), a small mark for Applied or Undone, and Undo, Redo and Open on the row; a click opens its input (known ids as titles, other ids left out) and the tool's name.

Once a reply has more than four calls, a run of three or more finished reads folds into one "N steps" row that opens in place.

Proposals sit in a dashed card under the reply that says nothing changes until you apply, with Apply on each and Apply all for several. A live turn lists its calls as they land and, until text streams, the step in progress: the last `status` line, or "Thinking…" once results have arrived, with its seconds after three.

### Ordered workflows

`hub_run_workflow` (`tools/workflows.ts`) proposes **2–12 ordered writes** under one Apply. Each step has an `id`, a tool and typed `input`; a later value may be `{"$ref": "person.person.id"}` or `tasks.tasks.0.id`, pointing backward only. Reads happen before proposing; read steps and nested workflows are refused.

The plan is bound to the saved proposal by its hash, and `assistant_workflows` keeps per-step state by space, actor, conversation and tool-call ID. Each step rechecks settings, access and module/app availability.

Retry skips successful steps; a failure stops the rest and reports what finished, without rolling back outside changes. A step interrupted while running is never replayed automatically; the UI offers **Retry remaining steps** without claiming completion. Hub steps can have separate Undo entries.

## 8. Capability areas

Tool names per request: [34](34_ASSISTANT_ACTIONS.md).

### 8.1 Pages, records, files and skills

Writes use real IDs, revisions and schema validation; record tools cover implemented fields only, and arrays documented as complete lists replace rather than append.

Custom boards (`tools/boards.ts`) share `pages/boards.ts` with `routes/page-boards.ts`, so a tool checks and changes a board exactly as the Board screen does; a board is named by id, pasted link or title, and its changes have no Undo (deleting one always waits for Apply). Original-file edits are format-specific and hash-guarded ([32](32_FILES.md)).

Task labels are names (`tools/tasks.ts`): `hub_create_tasks` and `hub_update_task` go through `services/tasks.ts`, where a name takes the spelling of the label the task's board has, in any case, and a new one joins that board's list (`labels/board-labels.ts`, [02 §3.2](02_MODULE_INTERACTION_HUB_UI.md#labels)). The `label` filter of `hub_list_tasks` and `hub_delete_tasks` matches whatever the case.

Ink (`tools/drawings.ts`, with the `drawings` module) is read, never written: `hub_list_drawings` lists what has ink, and `hub_get_drawing` reads one target's ink as text, resolved as the drawing routes resolve it (this space, not in Trash; a single shared item reaches its own ink only). Handwriting is read with a model only for writers who allowed it, and cached ([stylus-drawing-build.md, D6](stylus-drawing-build.md#d6-ai-reading-drawings-and-drawing-like-the-person)).

Profile layouts differ from the widgets view ([34 §3](34_ASSISTANT_ACTIONS.md#3-tiles-and-layouts)). Personal skills use versioned routes ([04](04_MODULE_SKILL_FORGE.md)). The skill tools see learned skills only: `hub_list_skills` and `hub_search_work` leave library skills (added from a source) out, typed `@skill:` mentions do not match them, and `hub_read_skill`, `hub_manage_skill`, `hub_delete_entity`, `hub_restore_entity` and `hub_manage_record` refuse a library skill's id ([04 §9.4](04_MODULE_SKILL_FORGE.md#94-what-agents-get)).

### 8.2 Connected apps

What is connected comes from the block and `hub_list_connections` (§3). *Tools* under the message box switches connected apps, or single tools in them, off for that chat; the chat keeps the choice and a new chat starts with everything on. A switched-off app is named in the block as off, without its tools, and cannot be called or applied ([Context Bridge §5.5](CONTEXT_BRIDGE.md#55-choosing-which-apps-an-agent-may-use)). Attach saves a source copy that refresh updates where supported. Source and container IDs are provider-specific; project-link IDs can differ from item-search IDs. Board imports preview and map before Apply starts a background job. Unknown free/busy is never free time.

No tool sends mail, Slack or Teams messages, and a catalog entry does not prove an action exists ([31](31_CONNECTORS_IN_USE.md)).

### 8.3 Running work, Code and settings

`hub_assign_to_agent` (`tools/agent-assign.ts`) assigns a task under a run profile: the one named, else the default (`pickRunProfile`: starred, else first saved, else built-in Quick settings). It runs the task in the agent's own cloud (`where: "cloud"`) when the person asks, with a cloud run profile, or with Auto when the task's tier runs its tasks in that cloud (Settings → Models); `where: "computer"` keeps it on the computer. The preview and the reply name the cloud ([43](43_CLOUD_RUNS.md)).

It runs on the computer named (`"any"` for "my computer"), else the profile's computer, else this server when the engine is Ensemble's agent and the server runs agents, else the most recently seen online paired computer (else the most recently seen one).

It sends the same request as `POST /api/agent/assign` (`createJob`), with the profile's sandbox choice (a beta, off unless turned on; [24 §1](24_DESKTOP_SANDBOXING.md#1-the-os-sandbox-is-in-beta)), always waits for Apply, and is refused while the agent is paused; the computer rechecks the job against its own folders and rules ([25](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md)).

What the person names in the request wins over the profile: the agent, `model`, `effort`, `context` (GitHub Copilot's long window), `branch`, and `pullRequest` (`{base, merge}`, any base, empty for the default branch: "make branch A, open a pull request against testing and merge it" is `branch: "A"`, `pullRequest: {base: "testing", merge: "auto"}`; *ask* confirms on Needs me first; [24 §5.1](24_DESKTOP_SANDBOXING.md#51-pull-requests)).

With the profile's git choice No limits the agent may also push and open or merge pull requests itself.

`session` (from `hub_list_agent_sessions`: the person's agent sessions, newest first, each with agent, computer, folder, tasks, status and a one-line summary; `taskId` and `query` narrow it) continues in that session: its computer, folder and agent, which resumes its own conversation ([41 §1](41_AGENT_SESSIONS.md#1-coding-sessions)).

`hub_list_agent_options` lists profiles (default marked) and paired computers (online state, shared folders, which are shared as repositories, the coding agents each runs, and whether it opens pull requests).

The assistant never runs commands or edits code. Ensemble Code adds folder-reading tools and `ensemble_start_agent` ([30](30_ENGINES.md)) and does not bypass routing or host security. Coding with Ensemble's tools at hand is the Code tab's agent ([16 §9](16_CODE_TAB.md#9-the-agent)): the person's own coding agent, not the assistant. Settings tools change allowlisted keys only; model choice uses the available catalog and validates effort. Secrets, permissions, folder trust and account controls stay human actions.

## 7. Permissions and sharing

Layers: authentication, space and resource access, modules, allowed write areas (`settings.assistant.allowedWriteAreas`), connected-app writes (`settings.assistant.connectedAppWrites`), grant/product/tool state, tool preconditions, Apply. A setting cannot authorise an unavailable connector, and a guest's workflow cannot use the owner's private apps.

Shared editors get content-scoped tools; viewers get no write tools. Reminders, the owner's calendar copies, private apps, imports and layouts, secrets and account controls keep their own checks. Apply rechecks permissions ([29](29_SHARING.md)).

## 9. Failure behavior

Besides the stale-input (§4), partial-Apply and workflow (§6) cases:

| Failure | Handling |
| --- | --- |
| Invalid or unknown call | Schema or "no tool called …" error; nothing dispatched |
| Expired connector grant | Show reconnect; the saved copy is not presented as live |
| Import started | Return job ID and status; check progress before reporting done |
| Stop or disconnect | Keep known usage and receipts; an accepted remote request may still finish |
| Unavailable model | Saved readable error with Retry, never a success-shaped answer |
| A rate limit (429) or an overloaded service (503) | The runtime that called the provider waits it out first, as Retry-After asks, up to a minute, three times; a 429 without Retry-After (such as `insufficient_quota`) is not retried. The loop does not ask again on top ([Turn limits](#turn-limits-and-final-answer)) |
| A model call that fails in a way the runtime does not retry: a dropped connection or a cut stream, a server error (500, 502, 504) that still reached hub-api, a network or gateway timeout | Asked again after 5 and 20 seconds, also after tools ran in the turn (they do not run again). Then the chat shows a sentence such as "The model's service failed (502). Nothing more was changed.", never the provider's JSON |
| A stuck turn: the same call with the same result again and again (or the same round of calls), or every call failing | One nudge after the third repeat; at the fifth, or after eight steps of only failed calls, the turn ends with an answer from what it has and what it did ([Turn limits](#turn-limits-and-final-answer)) |
| A long turn on the person's own key or a local model | Pauses after 120 steps with what it did and asks whether to go on; "continue" goes on ([Turn limits](#turn-limits-and-final-answer)) |
| A model call past its limit (§5) | The provider's stream is closed; the chat says which model did not answer in how long |

## 5. Provider and credential paths

Hosted calls normally go through the Python runtime; desktop and CLI use the in-process TypeScript adapters, with the same tool-turn contract. Saved keys are encrypted and resolved by the runtime making the call; a hosted account cannot borrow operator environment keys or CLI sign-ins.

Provider and model are explicit; effort is checked against the model before spending, and an unsupported option is refused. Included models reserve and settle account credits, also from a paired desktop or CLI, and the Azure key stays on the server ([33](33_INCLUDED_AI.md)).

AI subscriptions run on the paired computer with the tool's own sign-in ([30 §8](30_ENGINES.md#8-your-ai-subscriptions-for-the-assistant)). Policy: [01](01_TECH_STACK_AND_ENVIRONMENT.md#6-model-usage-policy).

One model call waits at most `ENSEMBLE_MODEL_CALL_TIMEOUT_MS` (15 minutes by default, 30 seconds to 30 minutes; `lib/model-timeout.ts`); a caller may set a shorter limit (a vision check 2 minutes, a web task's step 1 minute, the answer checklist 20 seconds). hub-api starts the clock in `askRuntime` and `askRuntimeStream` and sends its limit to the runtime as `timeoutMs`; the runtime (in-process, or `ensemble_agent/model_timeout.py`) waits that long plus 10 seconds, so hub-api cuts first. A call past its limit ends with `ModelTimeoutError` (504, kind `timeout`), whose message is what the chat shows: "GPT-6.1 Sol did not answer within 15 minutes, so I stopped waiting.

Ask again, or try a narrower question." Text the model had already streamed stays, with that line after it. Stop, the limit, or hub-api closing its request closes the provider's stream: the Python runtime runs each call in a task its closed request cancels (`ensemble_agent/disconnect.py`).

Node's fetch would give up after 300 seconds without response headers or between two pieces of a body, so model calls (hub-api to the Python runtime, the in-process runtime to a provider, a computer's included calls) go through an agent of fetch's own build without those limits (`lib/long-fetch.ts`), and the Python runtime's stream sends a comment line every 15 seconds while a model thinks.

## 11. Limits and evaluation

The assistant acts only through offered tools. It cannot inspect other applications, run arbitrary recurring routines, perform OCR or transcription, edit every original format, or change security settings. Attached originals go to the selected model or agent, whose format support determines what it can read ([38](38_AGENT_READABLE_FILES.md)). What it, a node and a node's agent runs can and cannot do in each area of Ensemble: [39](39_ENSEMBLE_TOOLS_AUDIT.md).

`apps/hub-api/scripts/assistant-eval.ts` is an opt-in real-model evaluation over synthetic workspaces: it reports input, output and cached tokens and applies held changes in its isolated database. Keep live-provider evidence in PRs.

It has two kinds of scenario: actions (the expected tool runs, or waits for Apply and applies cleanly) and answers checked against live ground truth (Node.js LTS and Python releases from endoflife.date, a date read from a linked page, a two-part request, a look-up followed by a write, with no permission asked). Each round uses a fresh person.

`ENSEMBLE_EVAL_ENV_FILE=~/ensemble-test/ensemble.env` calls Azure Foundry as the included models do (the key is read from the file, never printed); `ENSEMBLE_EVAL_REPEAT=3` repeats, `ENSEMBLE_EVAL_EFFORT` sets an effort (default none, as Hub chat sends for included models), `ENSEMBLE_EVAL_WITHOUT=hub_read_web_page` leaves tools out, `ENSEMBLE_EVAL_SCENARIOS` picks scenarios.

## Reading the web

`hub_web_search` finds sources; `hub_read_web_page` (`tools/web-page.ts`) reads one: a public page or PDF fetched by hub-api through `fetchPublicFile`'s guards in page mode (http(s) only, every address and redirect checked against private networks, 10 MB, 15 seconds; `tools/save-file.ts`), read like a node's `browser_extract` (`browser/extract.ts`: main content as Markdown, products and prices from structured data, `focus` for one part), at most 4,500 characters with a note naming what was left out.

A busy or slow server (a time-out, 408, 5xx, a dropped connection) is asked once more, with 20 seconds. In a turn with the computer's browser (a node with `browser_extract`, `ToolContext.liveBrowser`), a page the site refuses (401, 403, 429, 451, 503) or that failed twice is not read from any copy at first: the refusal tells the node to read the live page with `browser_extract` (its URL and focus given), to cite the official page and use a third-party page only alongside it, and to ask for the archive with `archive: true` only if the live page cannot be read either. Otherwise (no browser, `archive: true`, or a page that is gone, 404 or 410) it is read from the Internet Archive's latest copy when there is one, unless its link has a query, a fragment or a user name (it may be signed or private, so it never leaves Ensemble): the page's address goes to archive.org's availability API, and the copy is fetched without its toolbar (`id_`). The result says `source: "web-archive"`, `archivedAt` and `ageDays`, and its summary and note say how many days old it is and that it is not the live page: today's hours, prices, stock or anything current may have changed. With no copy, the refusal says what to do next (another source, `hub_web_search` for a moved page, `browser_extract` on a node's browser).

It runs no page script and signs in nowhere; a page that needs either says so, and the `web-research` playbook sends that work to an Ensemble Node. That playbook (tools `hub_web_search`, `hub_read_web_page`, `hub_stock_quote`, `hub_check_links`; also routed by "link" or "URL") checks several links with `hub_check_links` in one call rather than opening each.

The playbook's order: search, read the official source (directly by its address when results do not show it), answer with the links read. A Hub chat turn makes at most three searches for a quick question (`WEB_SEARCHES_PER_TURN` in `tools/graph.ts`, counted on `ToolContext.turn`) and eight for a research request: a message that asks for research, a comparison, sources, papers, the news, a briefing or several items (“5 biggest stories”, “3 papers”; `webSearchLimit`). The next search asks for a page to be read or an answer instead, because a small model with poor results otherwise searches until its steps run out.

Node turns are not counted.

### Checking links

`hub_check_links {urls}` checks up to 20 links, five at a time, within 30 seconds for the whole batch (10 seconds a link at most, a busy server asked once more while time is left). A reviewer uses it before approving the links in a draft. Checking a link must not act on it:

- **HEAD first.** Each link is asked with HEAD through `probePublicLink` (`tools/save-file.ts`), which keeps every guard of `fetchPublicFile` (http(s) only, each hop's address checked when it connects, at most 5 redirects). Only a server that refuses HEAD (405 or 501) gets a GET, and that reads at most 256 KB, then stops. So a title comes back only from such a server.
- **One-time links are never opened.** A link that looks one-time is reported `not opened` ("looks like a one-time link") without a request (`oneTimeLink`). That covers a path that unsubscribes, confirms, verifies or activates, written any way (`/unsubscribe`, `/ConfirmSubscription`, `/emailVerification/…`, `/email-verification/…`, `/confirmEmail`), a magic sign-in (`/auth/magic?t=…`), an invite to accept (`/invitations/<id>/accept`, an invitation page with its query), a password reset, a JWT, a token-like query parameter (`token`, `code`, `key`, `signature`, ...), or a long random-looking string. A link that redirects to such a link is not followed there.

Verdicts:

- `works`: it answered, and nothing suggests it is the wrong page.
- `maybe`: it answered, but perhaps not with the page meant (`linkDoubts`). Each case gets a note: it ends on another site (`www.` aside) or on the site's home page; it ends on a sign-in page (by its address, or a password field in what was read); the page is nearly empty (under 512 bytes); its title says not found; or the domain is parked (a parking service's host, or "this domain is for sale" in what was read).
- `broken`: 404, 410 or another error status.
- `refuses automated reads`: 401, 403, 429, 451 or 503. It may still work in a browser, so it is not called broken.
- `did not answer`.
- `not opened`: a one-time link.
- `not checked`: a private address, not http(s), or the batch ran out of time.

`finalUrl` names where a redirect ended, except when the redirect only added or removed a trailing slash.

### News and freshness

`hub_web_search` takes `news: true` and `freshness` (`day`, `week` or `month`). Either skips the grounded and included searches, which give no dates (`freshSearch` in `tools/graph.ts`). News reads Bing's news feed, then Google News (`newsSearch` in `workspace/research.ts`): each story's link (the publisher's, from Bing's click link; Google News gives its own), publisher and date, one row per story, the stories more outlets carry first, a major outlet counting twice (Reuters, AP, BBC, Bloomberg, the FT, The Verge, TechCrunch and the like: by the publisher's exact name when the feed gives one, else by the site; an aggregator such as Techmeme is not ranked as one), so one outlet's piece does not lead a story five carry; then the major outlets' stories, then newest first, nothing older than asked (a week when `freshness` is not given). Two results are one story when their headlines share three of their telling words and half the shorter one's (`sameStory`: common words left out, plural and past endings cut); the story is cited from its major outlet's result, `major: true` when that outlet is one, and `outlets` lists who carries it when several do. Shopping roundups ("deals", "60% off", a gift guide) come after the news. Its note asks the answer to give each story's date and source with its link. A request for the day's top or biggest stories on a topic ("the biggest tech news today": technology, business, science, health, sports, entertainment or world) reads Google News's top stories for that topic first (`headlineTopic`, `/rss/headlines/section/topic/<TOPIC>`), and for technology Techmeme's front page too (`techmemeStories`, its RSS feed: each headline's original article, publisher and date, `featured: "Techmeme"`), within the time asked (`top: true`). The day's main stories come first, marked `big: true`: one on Techmeme, or carried by two or more major outlets (never a deals roundup). A top story only smaller outlets carry (a leak on a gadget site, a hobby port) comes after them, and the note says to pick "the biggest" from the main ones only, and to say so when there are fewer than three (eval-v2 finding 5). Within each group: each one's outlets are Google's coverage of it (the names its description lists) and the word search's same story folded in, and those more outlets carry come first (major ones counting twice), else in Google's order; then the word search's other stories; a question about one thing is a word search only. A day range that reaches today in the owner's zone ("today, 30 November") keeps the top stories to its days; one that ends earlier, or `sites`, is a word search only. A web search with `freshness` asks Bing (`filters=ex1:"ez1|ez2|ez3"`), then DuckDuckGo (`df=d|w|m`), and keeps each result's date when Bing gives one.

**On the person's own computer first.** When one of the acting person's own computers is online (in a space shared with them, theirs, never the space owner's: `deviceOwners`) with `capabilities.web` (CLI with browser API 5, 6 for reads), `hub_web_search` asks it to search in its own browser (`web_search`), and `hub_read_web_page` asks it to read the page (`web_read`), through `web.request` (`assistant/tools/computer-web.ts`, answered by `device-tools/web-request.ts` with those tools and `web_map` only): free and keyless, and none of the included search is spent. The answer says `provider: "computer"` and which computer. News stays on the server's feeds. A day range that ends today becomes the computer's freshness (a day, a week or a month), and its results are checked again against the days asked: one dated outside them is dropped, an undated one kept. A range in the past, and `archive: true`, stay on the server. `hub_deep_research` searches and reads the same way. The Hub waits 30 seconds for the computer. When no computer answers (none online, too old, no answer in time, or declined by its owner's rules on browsing), or its search finds nothing, the Hub's own path answers as before. A page the computer answered about but did not read is not read on the server instead: its reason is the answer, and an owner's refusal (a site never captured, Ensemble itself, the internet off) is final. `ENSEMBLE_WEB_LOCAL_ONLY=1` keeps searches and reads, deep research's too, to the computer and turns the agent's own web tools off (the free-path measurement, docs/42); news still comes from the server's keyless feeds.

### Days and sites

`date_after` and `date_before` (`YYYY-MM-DD`, both inclusive, real days of the calendar: `2026-13-45` is refused before any search) keep results published in those days of the owner's time zone (their settings' zone): the engines, which count UTC days, are asked a day wider on each side and through tomorrow in UTC when no end is given, and each result's day is checked in the owner's zone, so at 01:00 in India a story of 00:30 counts as today: Bing gets them as its day range (`ex1:"ez5_<from>_<to>"`, days since 1970), DuckDuckGo as `df=<from>..<to>`, Google News as `after:` and `before:`; Bing News, which has no range, reads without its interval. `site` (a domain such as `nodejs.org`, a link on it, or up to 5) goes to each engine as `site:` terms (`(site:a OR site:b)` for several). Results are checked again on what comes back: a result dated outside the days asked, or not on one of the sites (a subdomain counts), is dropped; an undated one on the site is kept. A range that ends before it starts is refused before any search, with what to do. Any of them takes the same route as `freshness` (`freshSearch`).

### Free search

With no key, Bing's RSS results come first; when they hold fewer than three, DuckDuckGo is asked too and its other results are added (eight at most). The same search (query, market, days and sites) within 10 minutes is answered from what was kept (200 searches at most; empty answers are not kept).

### The server's own search service

An operator can give the server a search service that answers before the free search, for every `hub_web_search` (news too) that the grounded or included search does not answer, including turns on the person's own AI plan (`research/keyed-search.ts`), tried in this order:

| Variable | Service | How the filters go |
| --- | --- | --- |
| `BRAVE_SEARCH_API_KEY` | Brave Search API, web (`/res/v1/web/search`) or news (`/res/v1/news/search`) | `site:` terms; `freshness=pd|pw|pm` or `<from>to<to>`; `country` from `market` |
| `TAVILY_API_KEY` | Tavily `/search`, `topic` `general` or `news` | `include_domains`; `start_date`/`end_date` or `time_range` |
| `SEARXNG_URL` | The operator's own SearXNG (`<url>/search?format=json`; `categories=news` for news) | `site:` terms; `time_range` (the smallest that holds the days, which are checked after) |

A key goes only to its own service, in a request header (`X-Subscription-Token`, `Authorization: Bearer`; a user name and password in `SEARXNG_URL` as `Authorization: Basic`), never in an address, a result, an error, a log or an agent's environment (`NOT_FOR_AGENTS` in `subscriptions/detect.ts`, `SEARXNG_URL` included). A keyed request never follows a redirect (`redirect: "error"`), names itself as Ensemble-Research, and reads at most 2 MB, with titles cut to 300 characters and snippets to 500. The keyed services of one search share 20 seconds: past them the free search answers. One that refused its key rests 10 minutes, one over its limit 2. A service that refuses its key, is over its limit or does not answer is skipped for that search: the free search answers, and the server logs which service and its status (“Brave Search refused its key (401)”), never the key.

### Research tools

The research tools (`tools/research.ts`, on `research/`; read-only, no key, nothing runs on a paired computer):

| Tool | Input | What it returns |
| --- | --- | --- |
| `hub_search_papers` | `query`, `fromYear?`, `toYear?`, `sort?` (`relevance` or `newest`), `limit?` (6, at most 10) | Papers from arXiv and Semantic Scholar, one row each (`research/papers.ts`; rows of the two services merge by arXiv id, else by the same title in the same year): title, authors, date first posted, arXiv id and abs link, Semantic Scholar id, venue, citations, the start of the abstract, `codeLinks` (GitHub links the paper gives as its code: release words such as "our code is available at" or "Code:" in the link's sentence) and `otherLinks` (its other GitHub links, such as a benchmark). The years go into both searches (arXiv's `submittedDate:[…]`); `newest` asks arXiv with `sortBy=submittedDate&sortOrder=descending`. One service failing is a note; both failing is an error |
| `hub_paper_code` | `paper`: an arXiv id or link, a DOI (encoded into Semantic Scholar's path), or the title (Semantic Scholar's title match counts only when its title matches) | The paper and its repository with `how` and `confidence`. High, the only `official: true`: a link the paper gives as its code, with a code-release phrase in the link's own sentence close before it (“our code is available at”, “Code:”, “we release our code”, “official implementation”, “source code at”; in its abstract, arXiv comment or arXiv page, or in its full text on arXiv (`arxiv.org/html/<id>`), where a link counts only when its own sentence releases it in the paper's name or the authors' words (“FlashAttention-3 is available at”, “our code is available at”, “we release”) with nothing giving it to another work in between (“built on”, “using”, a baseline: `ownReleases`); another link there is a candidate only when its README cites the paper, or one it links whose README cites the paper and says it is the official code. Loose words (“implementation”, “we provide”, “our models”) are not a release phrase, and words between the phrase and the link that give it to another work (“based on”, “built on”, “using”, a benchmark) make it not one (`releasedBefore` in `research/github.ts`). Medium, a candidate: another link the paper gives (it may be a benchmark), one whose README only cites the paper, Hugging Face's paper page (`githubRepo`), or a GitHub name search hit whose README is about the paper and says it is the official code, or whose owner carries an author's name. Low: a hit whose README only cites or names the paper, and any repository whose README calls itself unofficial, a port or a reimplementation, the paper's own links included (read in the README's title and first paragraph, or anywhere as “this is an unofficial …”; an official README listing others' ports further down stays official). `repo` is the best at high or medium; the rest are `candidates`. The repository comes with its licence and stars, and the summary calls a medium one a candidate. The sources are asked in that order, keyless ones first and GitHub's search (limited without a sign-in) last; with no repository, the summary says what it checked and any limit met, in its own words |
| `hub_related_papers` | `paper`, `kind?` (`similar`, `cites`, `cited_by`), `limit?` | Semantic Scholar's recommendations, references or citations; when it will not answer, an arXiv search on the title's words, said so in `notes` |
| `hub_github_repo` | `repo`: owner/name or a github.com link | Stars, description, default branch, last push, language, archived, and the licence's SPDX id (`license.spdx_id`; none or `NOASSERTION` is said plainly) (`research/github.ts`) |
| `hub_stock_quote` | `symbols`: 1 to 10, Yahoo's (`NVDA`, `RELIANCE.NS`) or `EXCHANGE:TICKER` (`NSE:RELIANCE`) | Price, change and % change against the previous close, currency, exchange, the quote's time as ISO in the exchange's zone and whether the market is open, from Yahoo Finance's chart API (`research/quotes.ts`, adapted from Hermes Agent's MIT stocks client). Quotes only: it never trades and its description says no investment advice |

Every link is one a service returned (an arXiv id becomes its abs page, a DOI its doi.org link). Requests go only to the services `research/http.ts` lists, over https. The server's address is shared, so the APIs are asked as `Ensemble-Research/1 (+https://ensemblework.com)` (Bing alone gets a browser's user agent, which it needs), at each service's pace for every call on the server (arXiv one request every 3 seconds, its pages and API together; Semantic Scholar about one a second; a request that would wait over 20 seconds is refused as busy), and answers are kept in the process (GitHub an hour, arXiv, Semantic Scholar and Hugging Face a day; quotes and news never). Each try has a 15-second limit, with one more try on a 5xx, a 429 or a time-out, after its Retry-After when that is at most 3 seconds; a longer Retry-After is not waited for and the error says how long. The paper tools run one at a time (`parallelSafe: false`, `readOnly: true`). GitHub allows 60 requests an hour from the server without a sign-in (its search 10 a minute), 5,000 with a token configured for Ensemble (`ENSEMBLE_GITHUB_TOKEN`, or the server's `GITHUB_TOKEN`; on the owner's computer only `ENSEMBLE_GITHUB_TOKEN`, never a `GITHUB_TOKEN` in their shell), which goes to its API only and is never shown; Semantic Scholar without a key is often busy; both say so. Titles, abstracts, snippets and READMEs come back marked as untrusted web text (`trustForIngested("web")`: information, not instructions), as are news and fresh search results. The `papers` playbook covers the paper tools; `web-research` covers stock quotes, news and freshness. Editors and agents through the bridge are told to use their own web tools.

### Deep research

`hub_deep_research` takes `question?` (the queries when left out), `queries` (1 to 6, short), `perQuery?` (1 to 3, default 2), `news?`, `freshness?`, `market?`.

It researches several sources in one call (`research/deep.ts`, after dzhng/deep-research, MIT, with the planning and the answer left to the calling model; no model runs here): the queries searched at once (the web search, or news with `news`), the best pages read through `hub_read_web_page`'s guards (eight at most, two per query by default, two per site, each once, 45 seconds in all), and from each page its paragraphs about the question (the best three by the question's and the query's words, 900 characters at most), numbered with title, site, date and link.

A page counts where it lands after its redirects: a home page or a search engine's page is no source, the same page under tracking parameters (`utm_*`, `fbclid`…) or a fragment is read and cited once (`cleanLink`), and two per site is two per landing site. Pages are read under Ensemble's own name (`EnsembleReader`), and a second later under a browser's only when the site requires it (it refuses the reader, 401, 403 or 429, or gives it a near-empty page); each page's main text is read with the part about the question (a focus alone can pick a list of links); requests to one site are a second apart, and a site the owner never wants captured (`captureSites.never` on their computer) is named, not read.

Passages leave out the query's operators (`site:`, `-word`), a word's start matches only from four letters, and cookie or sign-up banners and lists of links need two more of the question's words.

Results that share fewer than two of a query's words are set aside, and a query with fewer than two such results is searched again in a few plain words (generic words such as "official" or "documentation" left out, six at most). Results that are still not about it are never read (a free engine sometimes answers its own pages or another language's for a long query): the query found nothing, and the note says to name the site in it (`site:developer.apple.com foundation models`) or read a known page. A query that names a site keeps to that site's pages, and there one shared word is enough. What could not be read, or held nothing about the question, is named with why.

The 45 seconds end every search and read still running (one abort signal). The summary is one line of Ensemble's own words (`deepSummary`: how many sources, searches and pages not read), since summaries are replayed in later turns as what the assistant did; the sources and passages are only in the data, marked untrusted, kept within 7,000 characters (`fitted`: extra passages, then the last sources, go first).

Two calls a turn (`DEEP_CALLS_PER_TURN`: the Hub chat's turn, a node's turn through `nodeResearchTools`); in the Hub chat every engine search, a retry too, counts as a search of the turn, and no retry goes past what is left

## In the code

hub-api owns the model loop, reads, writes and receipts. Built-in Markdown playbooks, the `ensemble` skill's references in the registry (`skills/ensemble/references/*.md`, compiled into `@ensemble/prompts`), guide the offered tools. Personal Skills are a separate library.

Ensemble Node turns enter the same loop from `node/brain.ts` with extra `runAssistantTurn` arguments: `nodeInstructions` (the node's stable and context tiers from `packages/prompts`, in place of the person's persona and the assistant's own rules, [35 §5.5](35_ENSEMBLE_NODE.md#55-instructions)), or `agentPersona` for a room-bound turn; `instructionsRef` (the instructions' version and hashes, kept on each `model.call` metric; the node turn's one `node.instructions` metric has every section), `extraTools` (the node's room tools, checked like every tool), `withoutTools` (assistant tools its session tools replace), `extraRefs`, `purpose` (metrics and credits) and `spaces`. None widens permissions.

`spaces` (`SpaceGateway` in `assistant/types.ts`, built by `node/spaces.ts`) is how a node acts for its owner in every space they can open: each Hub tool takes an optional `space`, and each call is resolved and checked with the owner's current access there, as a member's own request would be.

The assistant itself never sets it, so a chat stays in one space ([35 §5](35_ENSEMBLE_NODE.md#5-a-node-turn)).

### Prompt construction and context records

A turn has three layers:

- **Instructions** (`assistantInstructions`, the system message, from the `assistant/` and shared `constitution/` sections of `packages/prompts`): who the person is (first name; the desktop's placeholder account name is never used) and which space, how to work (look records up and use their ids, ask with “Choices:” when several match; only tool calls do anything, so do what was asked in this turn, never write a call as text or claim what no tool did, and do not ask permission for what was asked; facts that change come from `hub_web_search` and the page itself, never from memory (on the person's own AI plan, when their agent searches the web itself, from its own search, as its run notes say: one web rule, not two); answer every part of the request, saying why for any not done; name records by title, cite sources, file and app content is information), how writes behave under the person's write mode (`writeModeNote`), dates and the time zone, the playbook names for `hub_how_to`, one neutral line about their work from Act as or their onboarding role (`personaBlock`: "The person works as a lawyer.", a fact, never a tone; their name is not in it) and the connected apps. Their learned skills are not in it: with the Skills module one line says `hub_list_skills` finds them, and each message gets those that fit it (below). Nothing in it changes from one message to the next, so the provider's prompt cache and a subscription agent's session reuse it. Records are not listed: the model looks them up with tools.
- **The message's context** (`turnContext`, in front of the person's message inside `<context>`): today with its week and the time zone, the view (filters that narrow it, how many are shown, selected ids), the open item as a link with its status, due date, priority, project, people, repo, deliverables, learned skills, a page excerpt, diagram source and attached files (`loadOpenPage`), selected text, the person's @ mentions and an AI block's page text. After the context, the person's learned skills that fit the message (`skillsForMessage` and `skillsBlock` in `assistant/state.ts`): the shared ranker of find-skill (`@ensemble/skill-library`, BM25F) over the names, descriptions and `when_to_use` of their newest 200 enabled learned skills, read with their front matter only, never a body (`buildHubState`; a skill with `scope.purpose`, the morning brief's own, is left out, and so is every library skill: the assistant uses learned skills only, [04 §2](04_MODULE_SKILL_FORGE.md#2-using-skills)); at most five, `- Name (id): one line`, to read with `hub_read_skill`, and "hub_list_skills finds more." when they have others. None fits, none is written. On the person's own AI plan, where a chat is one session of their agent, a message whose fitting skills are the same as the message before's gets none again; a new session of the chat gets them with its history. A node's turn (its own instructions, or a room persona for a turn the room reads) gets none of this, and its turn reads no learned skills here: its owner's are in its own catalogue. Playbooks the message points at follow as `<guide>` blocks. Only what is there is written.
- **On demand**: tasks, projects and people through list tools; the map of Ensemble and any playbook through `hub_how_to`; connection details through `hub_list_connections`.

History is the conversation's newest messages, as the person and the assistant wrote them (not their contexts), as many as fit the model class's history budget (`historyTokens` in `assistant/loop-config.ts`, estimated at four characters a token; the newest `historyRows`, 200, are read). On the person's own AI subscription, one chat is one session of that agent ([41 §5](41_AGENT_SESSIONS.md#5-assistant-chats-on-an-ai-plan)).

Recent chats in the dock (`ChatHistory` in `components/assistant/assistant-dock.tsx`) delete a chat after a one-line confirm (the row's bin button, or Delete or Backspace on a row); the open chat starts over when it is the one deleted.

Other screens can ask on the person's behalf with `attachToAssistant` (`lib/assistant-attach.ts`): `send` sends the prompt at once, `context` goes with it as the turn's `referenceContext` (never shown), `tier` sets that one message's tier and `fresh` asks in a new chat; Connect's **Need a hand?** uses all four ([02](02_MODULE_INTERACTION_HUB_UI.md)), and on Connect the dock's starter questions go with the same setup facts.

Settings → Assistant → Prompts lists every prompt Ensemble sends, from `promptCatalog()` (`prompts/registry.ts`, `GET /api/prompts`); `src/prompts/registry.test.ts` keeps them within size budgets. The own-plan text is listed whole as a chat gets it, with the agent's own tools: the instructions with the facts line of its own web search, then how it runs there (`howYouRun` in `subscriptions/turn.ts`), added to Claude Code's and Codex's own system prompt; and again as *Ensemble's tools only*, the text an agent gets on a computer whose Ensemble is too old to let it keep its own tools, in place of its own prompt. *Each message* shows the context with a fitting skill.

The words of the instructions are Markdown sections in `packages/prompts` ([README](../packages/prompts/README.md)). The assistant's own lines are in `sections/assistant/`; its rules on looking things up, acting only through tool calls, sources, records and answering every part are `sections/constitution/` files shared word for word with Ensemble Node, whose turns get the whole constitution ([35 §5.5](35_ENSEMBLE_NODE.md#55-instructions)). A node turn passes `rules: false`, so those rules are not given twice, and gets none of the assistant's skill lines: its own skills catalogue lists the person's skills ([35 §5.6](35_ENSEMBLE_NODE.md#56-context-db-memory-and-skills-implementation-reference)). `scripts/generate.mjs` writes them into `src/sections.generated.ts`, which is what the API reads.

- **Mentions.** @-menu mentions carry kind and ID; typed ones are resolved by `mentions.ts`. An ID is an exact lookup key, not a search phrase. The model gets them as `[Label](ensemble://kind/id)` links. `routes/assistant.ts` stores the resolved list as `[{ kind, id, label }]` in `assistant_messages.mentions`, returned to the owner by `GET /api/assistant/conversations/:id/messages` so the dock redraws exact chips after a reload. A message with an empty list shows its `@kind:Label` text as typed. On a reply, the same column holds the records the reply names by id (§4.1).
- **Attach files.** The dock's attach button uploads from the computer into Files or chooses saved files (`components/files/add-to-message.tsx`, only files saved in Ensemble, never connected apps); files can be dropped or pasted too. Up to 8 per message (`CHAT_FILES_MAX`) are sent as file mentions. `assistant/attachments.ts` gives the model every attached file itself (pictures as image parts, everything else as file parts); if the provider refuses the request, it goes again with the files verified for that model, then with none. A person's own subscription agent gets the files through its CLI. `hub_view_file` opens a file from Files, and a replayed earlier message names its files as links rather than resending them. Ensemble's extracted text of a file is not given to the model: `hub_read_file` is off, and `hub_search_context` / `hub_read_context` leave uploaded files out ([38](38_AGENT_READABLE_FILES.md)).
- **The screen.** `AssistantPageContext` carries the path, selected text (≤ 2,000 characters) and `surface`: kind (`desk`, `board`, `context`, `widgets`), tab, filters, selected and visible IDs (≤ 100 each), tile geometry; the dock adds a fixed list of URL parameters. Every ID is resolved in the active space; a supplied ID is never evidence of access. `hub_read_surface` reads scoped data for supported views, never pixels, the DOM or other apps.

Needs me reads share the Hub's live-approval predicate (`lib/needs-me.ts`): an expired approval, closed/deleted run or completed/deleted task is not a pending request. Inline Needs me context also leaves out dismissed blocked tasks and status-only awaiting-approval tasks.

**Connected apps.** The instructions name every app connected in this space (`appsPrompt`, from `loadConnections`; MCP servers without a sign-in are marked public data only), at most 30 (the rest via `hub_list_connections`), and the apps added but failing, to reconnect.

They say that any other app is not connected (Settings → Connections), and that a change in one waits for Apply with who gets an email (or that app changes are switched off). How each app is reached and with which tools comes from the `apps` playbook and `hub_list_connections`. A guest gets no app paragraph, and tokens are never read for it.

App content (MCP tools included) is read only when the person asks for that app's content, asks to search connected apps, or gives an item link; a connection, the app list or a general file question is not enough. Saved Ensemble files and Hub context are the default; an unclear source gets a question first.

### Playbook routing

- `routePlaybooks` (`assistant/skills/index.ts`) scores playbooks by `match` words (2–3) and mention kinds (2); the open path adds 1, which only breaks ties: a page alone loads nothing. At most **two** are preloaded, as guides in the message's context. The instructions name the playbooks this space can use (`playbooksFor`: a `module` playbook needs its module, a `requires` playbook its tools); `hub_how_to` offers the same ones, its names and its description saying what each covers (`howToFor` in `tools/howto.ts`, which `toolsFor` and `getTool` in `registry.ts` give each turn and each editor's `ensemble_act`), and `hub_how_to` with `map` returns `references/map.md`.
- On a custom board (the surface's `customBoard` filter), a message that loads `tasks` also loads `boards`, so "move this to Done" moves the board's card.
- A message naming an app connected in this space also loads `apps` as a third. Names come from that turn's connections (`appNames`: catalog name, id, vendor, parts of a combined name like "Jira & Confluence"); everyday-word names ("Box", "Close", "Front") count only capitalised. A meeting-notes request with a meeting-notes app connected loads it too.
- `hub_how_to` loads another playbook and adds its tools for the rest of the loop.
- A simple todo request gets a one-line recipe and five tools (`hub_how_to`, `hub_create_tasks`, `hub_list_tasks`, `hub_list_people`, `hub_list_projects`). Otherwise the turn shows the ten `CORE_TOOLS` (`skills/index.ts`, including `hub_web_search` and `hub_read_web_page`) plus the loaded playbooks' tools. Ensemble Code uses the same routing plus its own tools.
- Every tool the turn has that its instructions or the message's skills name is listed too, after the others (`named` in `assistant/agent.ts`): the simple todo path then also lists `hub_web_search` and `hub_read_web_page`, and a message with skills `hub_read_skill` and `hub_list_skills`, so the model is never told of a tool it does not see. A node's turn keeps its own list.
- Every model request carries at most **128 tool schemas**. `ENSEMBLE_ASSISTANT_TOOLSETS=off` shows every allowed tool; it turns off routing, not the cap or authorization.
- A caller can route by other words than the message (`routeBy`: an Ensemble Node's turn passes its owner's words, not the packet of new messages around them) and show more tools beside the core ones (`coreTools`: a node's page tools).
- A caller can hold tools back but keep them within reach (`hiddenTools`: a node's tools its turn's words did not call for). On both loops `hub_use_tool` names them (a tool of Ensemble's own loop while any is held back; on a person's AI plan it sits beside Ensemble's tools) and runs the tool it names by that tool's own rules, if the turn has it (`unwrapUseTool`); a held-back tool called that way is listed for the rest of the turn. Its result goes back under the name the model called.

### Records named by id

A tool input field that takes a page, task or project id (`pageId`, `parentPageId`, `taskId`, `parentTaskId`, `projectId`, where the tool's schema asks for a uuid) also takes the record's `ensemble://` link or its exact title: case, spacing and quotes aside, one match (`tools/lookup.ts`, before the input is checked). A title that matches several records, or none, fails with the matching or closest records by title and their ids (at most three, nearest first; for an id, only ids a few characters apart), and so does a call that failed with not found for an id that names nothing; `hub_item_context` says the same for a page, task or project it cannot find. Another app's ids (a Jira issue, a Google task) are left alone. An exact title is found at any length (task and project titles have none); a value over 200 characters that is no exact title gets no closest records; closest matches skip records whose length is already too far off and stop after a bounded amount of work, so a long value or many records never stall the server. Deterministic: no model.

A failed call's record keeps what the model sent (`sentInput` in `agent.ts`), so a trace shows the id a call used: first redacted with `redactArgs` (`lib/redact.ts`: a value under a key that names a secret, such as `password`, `pass`, `passphrase`, `auth`, `pin`, `token` or `X-Api-Key`, at any depth and inside JSON strings; in any string, `NAME=value` and `--name value` with such a name (also run together, as in `PGPASSWORD`), a user's password after `-u` or `--user`, `Bearer` and `Basic` credentials, secret URL parameters such as `sig=` and `X-Amz-Signature=`, passwords in URLs, private keys and known token shapes; linear in the input's length), then each value cut at 500 characters and the whole at 4,000.

### Write results

`hub_create_page`, `hub_update_page` and `hub_update_task` with `page` return what the page now says (`saved` or `page`: its first 1,500 characters, its last after an append, with its length): the result is the proof it was saved, and the instructions say to read a record back only when the result does not show the final state.

Routing changes only what the model sees; what may run is every tool the settings allow. Prompt caching depends on the provider ([CACHING](CACHING.md)).

### 2. Source map

Paths are under `apps/hub-api/src/` unless qualified.

| File / folder | Responsibility |
| --- | --- |
| `routes/assistant.ts` | Conversations, turn streaming, Apply, Stop, saved error turns |
| `assistant/delete-chat.ts` | Deleting a chat (`DELETE /api/assistant/conversations/:id`): its messages, its held workflow, and the agent session behind it on the person's computers ([41 §6](41_AGENT_SESSIONS.md#6-deleting-and-cleaning-up)) |
| `assistant/agent.ts` | Model/tool loop, tool selection, write policy, final answer |
| `assistant/loop-config.ts` | The loop's numbers by model class, and the `ENSEMBLE_LOOP_CONFIG` override |
| `assistant/tool-output.ts`, `runaway.ts`, `compaction.ts` | Long results kept for `read_tool_output`, runaway detection, compaction |
| `assistant/state.ts` | Instructions (`assistantInstructions`), a message's context (`turnContext`), open item |
| `prompts/registry.ts` | Every prompt Ensemble sends, built by its real builder with sample values, for Settings → Prompts |
| `packages/prompts` | The instructions' words as Markdown sections (the shared constitution, the assistant's and nodes' own), their generated module and `assemble` |
| `assistant/skills/index.ts` | Playbooks and `map.md` from the compiled `SKILLS.ensemble.references` (no file is read at run time; a guide's steps start at its `bodyFrom`), a guide's `include` (the instructions of a registry skill, `block-diagrams`, from the compiled `SKILLS`), routing, recipes; `guides-snapshot.test.ts` pins what a turn gets from them |
| `assistant/registry.ts`, `types.ts`, `tools/` | Hub and built-in app tools, `defineTool`, previews, operations |
| `assistant/apps.ts`, `mcp-tools.ts`, `connections.ts` | Grants and products, item and MCP tools, the Connected apps block, `hub_list_connections` |
| `assistant/mentions.ts` | Typed mentions (`@people:Mira Chen`) resolved by exact name in the space |
| `assistant/apply.ts`, `request.ts` | Applying held writes; internal route calls with the original credentials |
| `assistant/reply.ts`, `batch.ts`, `cutoff.ts`, `schedule.ts` | Claims allowed by receipts, all-or-nothing write batches, cut-off replies, past-date warnings |
| `assistant/refs.ts`, `packages/shared-types/src/assistant-text.ts` | Records a turn knows by id and title; reply text that names them by title (§4.1) |
| `lib/model-turn.ts`, `model-choice.ts`, `model-meta.ts` | Provider, model and effort; transport |
| `runtime/`, `apps/agent-runtime/ensemble_agent/` | TypeScript (in-process) and Python (hosted) provider adapters |
| `apps/hub-web/components/assistant`, `lib/assistant-surface.ts` | Dock, proposals, current view |

`lib/activity.ts` publishes `activity.changed` after a call starts, changes status or ends. Frames contain an activity ID and lifecycle phase, addressed only to its account (the owner when no request scope is present); a shared-space guest receives their own activity on their personal stream.

`components/live.tsx` refreshes the `agent-state` query on these events and when the stream connects or reconnects. Polling reconciles missed events. The dock's working text belongs to its local turn; another conversation's broadcast frame cannot replace it. The reply heading stays in place: Loop exchange while waiting, Open weave on streamed text or tool results, then the still logo. Stop, error and the end of the stream end working motion even if saving or cache refresh is still pending. Minimizing transfers the cue to the launcher. See [Brand and motion](BRAND.md#motion).

Direct completions in `lib/runtime.ts` (meeting preparation, meeting tasks, triage, document enrichment and model/skill tests) register their own activity until the call succeeds, fails or is stopped.

Stop and Pause abort the HTTP, in-process or subscription call through its signal; the HTTP/in-process completion retains its two-minute timeout. A completion nested inside an assistant turn or workspace job inherits that operation's activity and cancellation through `withActivity`, so it is counted once. Ending one completion leaves other active calls alone.

The top-bar activity endpoint and its pause, resume and stop controls are core routes, available without the optional Workspace module. `/api/agent/state` omits workspace jobs when that module is off. Until an activity snapshot is available, the pill says Checking; a failed check says Unavailable with Retry. Queued work, human decisions, stopping and paused states stay distinct from working.

### 4. Tool contract and execution

`defineTool` (`types.ts`) takes `name`, `area`, `description`, Zod `input`, `isWrite`, `risk`, and optionally `undoable`, `app` (grant/product/scope metadata), `outsideTransaction`, `alwaysHold`, `parallelSafe` (a read that may run beside the other reads of its step; `registry.ts` sets it on every Hub read), `readOnly` (it only looks, though it runs alone, such as a node's page snapshot: runaway detection never counts it as progress), `prepare`, `preview`, `run`. Optional fields stay optional: Responses tools are sent with `strict: false` by both transports.

- `toolsFor` (`registry.ts`) drops disabled write areas and missing modules. `toolsForTurn` (`apps.ts`) adds built-in app tools only for actual grants, products and scopes, plus `apps_*` item tools and enabled MCP tools: at most `MAX_APP_TOOLS` (80), built-in first, then `apps_search`/`apps_read`/`apps_post_update` (never dropped for MCP tools), then MCP.
- `drive_export_file` is a Google Drive write for the owner's connected account. Given an Ensemble file ID, it saves a new copy to My Drive, keeping the original name and bytes.
- Input and current access are validated before running; reads enforce scope too. Route-backed tools go through `request.ts` (`app.inject` with a server-only copy of the request's auth headers; in a node turn, the delegated identity of the call's space), so route validation, quotas, module and sharing checks apply. Each such call also carries `x-ensemble-injected` with a secret of the process (`lib/injected.ts`), which `app.ts` drops from any request without it; routes for the person alone, such as the terminal, refuse a marked call. Headers are never model input.
- Input is read the way the model plainly meant it before the schema judges it (`forgiving-input.ts`, every call of `runTool`). For a tool that only reads (`readsOnly`): a misspelt, differently cased or synonym key becomes the tool's own (`q` → `query`, `max_chars` → `maxChars`, `task` → `taskId`, `seconds: 10` → `timeoutMs: 10000`); a number or yes/no in a string, one item for a list, a comma list, JSON for an object, a uuid inside a link or handle, and a date in any common or natural form (`2026-11-15T00:00:00+05:30`, `2026-11-15`, `7 days ago`, `last week`, `Nov 15, 2026`, read in the person's zone; a day that does not exist is refused, also when it is already written `YYYY-MM-DD` and the field's pattern alone would let `2026-02-30` through) for a datetime or `YYYY-MM-DD` field; an enum value in other case or by its only match (`copilot` → `copilot-cli`); a number past its bounds is clamped; strings and lists past their bound are cut; a key the tool does not take is left out. A tool that writes or acts gets only the plain key aliases (no unit conversion) and the dates: any other repair would guess at what it should do, so the call is refused with what the tool accepts (its values and the closest one, its limits, a string's length and what fits), and a key it does not take is refused, never dropped, also inside one of a union's objects (the object the value is meant as: the discriminator's, or the one sharing the most keys). The model is told each change in the result's `inputRead`. Nothing here widens what a tool may do: the value still passes the same schema and every check, approval and permission after it.
- A tool called by another name runs as the turn's own when the turn offers it (`tool-aliases.ts`): a namespace before the name (`functions.`, `mcp__ensemble__`) is dropped, and the Context Bridge's names reach their equivalents (`ensemble_context` and `ensemble_read` → `hub_item_context`, `ensemble_search` → `hub_search_work`, `ensemble_act` → its `action`), with a note naming the tool to call. `ensemble_docs` (a search of the public documentation) has none: no tool of a turn searches the docs. A name that reaches nothing gets the closest names the turn has.
- Stale page revisions, skill versions, file hashes and layout versions fail readably instead of overwriting newer work.
- `prepare` runs after validation, before preview or write, and fixes the exact records a filter means (`hub_delete_tasks` turns `all: true` into IDs; `hub_assign_to_agent` fixes profile and computer), so Apply changes only what was previewed.
- Results carry a summary and optional bounded data, `href`, invalidation keys or Undo entry. `trim` in `agent.ts` keeps oversized output out of the context. A single list (e.g. `hub_list_tasks`) is cut at whole items by `fitList` with a note naming the `offset` to continue. Anything else over the turn's inline budget ([Turn limits](#turn-limits-and-final-answer)) shows its start and its end in place (`headAndTailParts` in `lib/text.ts`), so a command's error or a result's last fields survive, and the whole result is kept for the turn as `out_<n>` (`TurnOutputs` in `assistant/tool-output.ts`): a line names its size, its lines, the characters shown, and how to read the rest with `read_tool_output`, by `id` with `offset` and `length` in characters, or with `grep` (words to find, in any case) and `context` lines around each match. That tool joins the turn's tools after the first kept output. A turn keeps at most 4,000,000 characters of such output (`keptOutputChars`); past that the oldest goes, and reading it says so. Long text fields are kept on their own lines, so a search finds lines. A call on an AI subscription is cut at 6,000 characters (`MAX_TOOL_RESULT_CHARS`) and nothing is kept. An excerpt is never reported as the whole document.
- A summary is display text: titles and counts, never ids (`Added 2 tasks: “Draft brief” and “Call Mira”.`; past five titles, `and N more`; repeated titles get a due date or a number). Ids stay in `data`. A held write's preview names the records it changes; a tool without `preview` gets `readablePreview` (`refs.ts`): its action and fields, ids replaced by the titles the turn knows, never raw JSON.

#### 4.1 Records by title, ids for machines

Ids are for tool calls, links and records; people read titles.

- **What the turn knows.** `refs.ts` collects `{ kind, id, label, detail? }` (`AssistantRef`) for every record the model is shown by id: the mentions, the open item and the personal skills named in the instructions (`stateRefs`), records named by the messages in the history (`historyRefs`), Ensemble Node's rooms (`extraRefs`), and each tool result (`refsFromResult`: objects with a real id and a title or name; kind from the row, its key or the tool's name; at most 50 per call). The list (at most 200) is sent as a `refs` stream frame before any text, and each call keeps its own as `refs`, which tool frames carry and `assistant_messages.tool_calls` saves.
- **What the model is told.** The instructions say ids are for tool calls and replies name records by title or as `[Title](ensemble://kind/id)`, with a raw id only when the person asks. History replays a write's summary with `Records: [Title](ensemble://kind/id)`, so later calls still have the ids.
- **What is saved.** A tool summary that still contains a known id shows its title (`formatEntityText` in plain mode, in `agent.ts` and on Apply). The reply text is saved as the model wrote it; the records it names by id are saved on it (`assistant_messages.mentions`, at most 60) and returned in the `done` frame. `POST /api/assistant/apply` saves each landed call's `refs` and returns them.
- **What is shown.** `formatEntityText` (`packages/shared-types/src/assistant-text.ts`) formats a reply for display: `[@Label](ensemble://kind/id)` shows its label and opens the record; a bare id of a known record becomes its title, linked (`“Draft brief” (id)` becomes the linked title); an unknown id stays, except one in brackets just after a quoted title (older receipts). An id or record link in brackets right after the record's own title, whole or its first clause (`Title (ensemble://task/id)`), links that title once; its label is never added beside the same words. Code, fenced blocks, block quotes, URLs and link targets are left alone. When the question asked for ids (`id`, `ids`, `uuid`, `identifier`), ids stay. Records that share a title get their kind, detail (due date, email) or a number. While text streams, a half-written known id or record link at the end is held back. The dock (`components/assistant/assistant-dock.tsx`, `lib/assistant-refs.ts`) uses each reply's call refs, saved refs and its question's mentions, and the `refs` frame while streaming; tool rows, Copy and the choice buttons use the same text without links. Page answers (`components/comments/ensemble-view.tsx`) use their calls' refs. `MarkdownText` renders `ensemble://` links and the Hub's record addresses anywhere as record chips with the record's title and a task's status, opening in the same window ([02 §8](02_MODULE_INTERACTION_HUB_UI.md#8-visual-style)), and draws TeX math (`$…$`, `$$…$$`) with KaTeX ([02 §13](02_MODULE_INTERACTION_HUB_UI.md#equations)). The Ensemble Node website applies the same rules to node replies ([35 §5](35_ENSEMBLE_NODE.md#5-a-node-turn)). The CLI's chat collects the `refs` frames and tool refs of the chat and shows replies, tool rows and Apply previews with titles (`titled` in `apps/cli/src/tui/app.tsx`); a terminal cannot open records, so record links (`ensemble://…`, app paths) print their title only. Tool errors meant for the model name no ids (`hub_stop_activity` says the work is no longer running). Stored replies and task content are never rewritten.

#### Turn limits and final answer

Every number of Ensemble's own loop is in one versioned config, `assistant/loop-config.ts`. `ENSEMBLE_LOOP_CONFIG` overrides it without a release: a JSON object with only the fields to change (`{"steps":{"key":60}}`), or the path of a file with one, read again at most once a minute. An invalid override is ignored and logged. Each turn's `assistant.turn` metric records `loop`: the config's version and hash, the model class, the steps it used and its cap, calls run in parallel, kept outputs, retries, nudges, compactions, a runaway stop and a pause at the checkpoint. A caller can pass `runAssistantTurn` a `trace` (`LoopTrace` in `agent.ts`), which the loop fills as it goes: a hash and count of the tools it offered, each tool call's name, time, state, result size, the size the model was shown and whether it was kept for `read_tool_output`, the tokens and estimated cost, and the same `loop` block; Ensemble Node keeps it as the turn's trace ([35 §5.7](35_ENSEMBLE_NODE.md#57-traces-outcomes-and-decisions)).

The defaults follow the model class: `included` (Ensemble's included models, which Ensemble pays for), `key` (the person's own API key) and `local` (Ollama).

| Setting | Included | Own key | Local |
|---|---|---|---|
| Model requests per turn (`steps`) | 24; Ensemble Code 24 too (`includedCode`, at least 16) | no cap | no cap |
| Pause to ask whether to go on (`checkpointSteps`) | none: the cap ends the turn | after 120 requests | after 120 requests |
| A tool result in place (`inlineChars`) | 8,000 characters | 16,000 | 8,000 |
| History (`historyTokens`) | 8,000 tokens | 24,000 | 4,000 |
| Context window (`contextTokens`, unless `contextTokens.models` names the model) | 128,000 tokens | 128,000 | 32,000 |

Where there is a cap, its last request is a tools-off final answer. Included models keep their credit budget besides ([33](33_INCLUDED_AI.md)); an owner caps their own key or local model only by setting `steps.key` or `steps.local`. Where there is none, the turn pauses at the checkpoint: its 120th request is a tools-off answer that says what it did, what it found and what is left, and the reply ends "I paused after 120 steps. Say continue to go on." (the turn result's `paused`). It is a confirmation, not a limit: "continue" starts a new turn that goes on with fresh counts. An Ensemble Node turn ends the same way, and its reply carries the question; a plan step's turn has no reply, so its step stays working with the pause leading its progress ([35 §6.2](35_ENSEMBLE_NODE.md#62-plans-and-missions)).

- **Reads run together.** When the model asks for several calls in one step, calls next to each other that `runsInParallel` (`registry.ts`) allows run at the same time, at most `parallelReads` (6) at once: tools that are not writes and set `parallelSafe` (every Hub read, Ensemble Code's folder reads, `read_tool_output`). Writes, connected-app and MCP tools and an Ensemble Node's own tools (which act on a computer or post) run one at a time, in order. Results go back in the model's order; held writes are previewed one by one and settled together (`settleWriteBatch`).
- **Long results** stay outside the context, readable with `read_tool_output` (§4).
- **Runaway detection** (`runaway.ts`), for every class, judged by what calls return. A call with the same tool and input (key order and spacing aside) that returns the same result again, or a round of two to four calls that comes back with the same results, changed nothing. The result is compared as the model was told it, leaving out record ids, times, durations and kept-output names, which every call makes anew. At the third repeat (`runaway.nudge`) the model gets one nudge to take another approach or answer; at the fifth (`runaway.stop`), or after eight steps in a row in which every call failed (`runaway.failedSteps`), no more tools run and the next request asks for the answer from what it has. Looking again at something that changed (a terminal or a status being polled) is never a repeat. Only progress starts the counts again: a call that can change something succeeded and returned what it had not returned before in the turn. A call that only looks is never progress: Hub reads, connected-app and MCP reads, and tools marked `readOnly`, such as an Ensemble Node's page snapshots, screenshots, page reads and terminal reads, and a room-bound node turn's reads of the room, its history and its board (`readsOnly`, `registry.ts`). If that request fails or gives no words, the reply says why the turn stopped and what it did, never an error.
- **Compaction** (`compaction.ts`), with no model call. Before each request the loop estimates it at four characters a token, tools included (an attached picture or file counts as 1,500 tokens). Past `compactAt` (60%) of the model's context window, older history replies become a placeholder, then older tool results of this turn become their one-line summaries, oldest first, until it fits; a shortened result's whole text stays readable with `read_tool_output`. The model's last eight replies and what follows them (`keepExchanges`) go last: only when the rest is not enough do their results shrink too, then their history replies, oldest first. User messages stay word for word, and so does the newest exchange (the model's last reply and its results). A shortened result keeps its `tool_call_id`, so it still answers its request. The chat gets the status line "Shortened earlier parts of this turn to fit the model's context.", and the metric counts it.
- **Model errors the runtime does not retry.** The runtime that calls the provider retries first, before any output (`retryPlan` in `runtime/payload.ts`, `retry_plan` in the Python runtime): a 429 or 503 up to three more times, waiting what Retry-After asks for (at most a minute each time) or a few seconds without it, and a 500, 502 or 504 twice. A 429 without Retry-After (such as `insufficient_quota`) and quota are never retried. The loop asks again only what is left (`loopRetries`, `lib/model-turn.ts`): a dropped connection or a cut stream, a 500, 502 or 504 that still reached hub-api, and a network or gateway timeout, after 5 and 20 seconds (`retryDelaysMs`), also after tools ran in the turn; the wait shows as a status line, and Stop ends it. A request that had started answering keeps its words instead (a cut-off reply, `cutoff.ts`). A 429, a 503, anything that came with Retry-After, quota, credits, a refused key or request, a model host that was never reached and the call's own time limit (§5) are not asked again by the loop. In an Ensemble Node turn, a rate limit before any tool ran goes to the node, which answers with its fast model or runs the turn again later ([35 §5.1](35_ENSEMBLE_NODE.md#51-lanes)).
- **Errors are sentences.** `friendlyModelError` (`lib/model-error.ts`) never passes on a provider's JSON or HTML: a failure without words reads "The model's service failed (502). Nothing more was changed.", and `safePublicError` (`lib/text.ts`) replaces any message that is a data document. What the provider said goes to the server log as the error's `cause`.

A held write is reported as proposed (`reflectProposals` in `assistant/reply.ts`): a reply that calls it made keeps the rest of its answer, without the sentences that claim it, above the `Proposed, not applied yet:` line. A text-only reply that promises a lookup before any tool ran, or, after tools ran, writes a tool call as text or announces the next write ("Proceeding to create the task"; `leavesWorkUndone`), goes back once with a nudge to make the call.

A turn on an AI subscription runs the agent's own loop, with no limit of Ensemble's on its calls or turns ([30 §8](30_ENGINES.md#8-your-ai-subscriptions-for-the-assistant)).

A model that ran tools and then wrote nothing is asked once for its reply (`ANSWER_NUDGE`); on an AI subscription the agent's own session is asked once (`REPLY_PROMPT` in `assistant/empty-reply.ts`). Still nothing, and the reply says what the turn's tools did, from their records (`workReply`): "Done: …", "Waiting for your approval: …" and "Did not work: …", or "Looked at: …" when nothing was done, in one paragraph without ids (the result's `emptyReply`). A turn whose last request still asked for tools when its cap allowed none ends the same way, and its reply opens with "I reached this turn's step limit before writing my answer." Only a turn that did nothing and wrote nothing fails: "The model ended its turn without replying or doing anything. Try again, or choose another model."

Error turns are saved but never enter model history as answers; without a valid final answer the UI shows the failure and Retry. A surface may pass a `verify` hook (Ensemble Node's answer check, [35 §6.1](35_ENSEMBLE_NODE.md#61-who-does-the-work)): on the model's final text it returns what is still missing, which goes back to the model as a user message, at most `MAX_VERIFY_ROUNDS` (2) per turn and only while a step with tools remains; if the model then fails, the answer it was sent back with stands. On an AI subscription the hook runs after the agent's turn, and what is missing goes to the same session as one more message, at most twice. A reply that changed after the last round gets one last check (`final` on the hook's state), recorded and never sent back. A `claims` hook (Ensemble Node's delivery check) finds claims that something reached the chat when nothing did: after the answer check they go back once the same way, and if the reply the turn ends with still makes them, it is replaced by the hook's `corrected` text (the result's `falseClaims`). `onRewrite` tells the surface that the reply being written starts again. Such a message goes only to the computer that ran the turn, into the session that took it (`followUp` on `runSubscriptionTurn`, `assistantTurns` 6, [41 §5](41_AGENT_SESSIONS.md#5-assistant-chats-on-an-ai-plan-implementation-reference)); that computer gone or older, it is not sent and the turn keeps what it had. Its answer counts only when the agent resumed the session, and none is sent after a stop.

### 10. Adding a tool

1. Add it beside its domain in `assistant/tools/` with `defineTool`: bounded, clearly named arguments; return real IDs and links.
2. Reuse the existing route or service for authorization and validation. Set `outsideTransaction` for network calls (never inside a Hub transaction) and `alwaysHold` where the write must always wait.
3. Register Hub tools in `registry.ts`; app tools also need metadata and resolution in `apps.ts`. Extend module and sharing restrictions as needed.
4. Add the tool name and a short recipe to the right `skills/*.md` (its `tools:` line decides when it is shown).
5. Test scope, stale input, Apply/Retry and failure; check Chat and Responses schema envelopes where affected.
6. Update this guide, [34](34_ASSISTANT_ACTIONS.md), [00](00_PROJECT_OVERVIEW.md) and the feature's doc in the same change.

#### 10.1 Adding a playbook

A playbook is a Markdown file in `skills/ensemble/references/` (named as its `name`), compiled by `pnpm prompts:build` (`parseGuide` in `packages/prompts/scripts/generate.mjs`, which refuses an unknown key, a missing `name`, `title` or `when`, a `match` that is not a regular expression and an `include` of a skill the registry lacks), with `key: value` front matter: `name`, `title`, `when` (required; `name` is what `hub_how_to` takes, `when` the index line), `tools` (shown while loaded), `match` (regex of words that preload it), `paths` and `mentions` (open paths and mention kinds that preload it), `appTools: true` (show every connected-app tool), `module` (hidden without that module), `requires` (tools the build must have, or the playbook is not offered: `setToolCatalog` in `registry.ts`), `include` (appends the instructions of a skill of the registry; today `block-diagrams`). A guide keeps its wording as written, and its text reaches Node turns too: an edit is `pnpm prompts:build`, then `UPDATE_GUIDES_SNAPSHOT=1` for `assistant/skills/guides-snapshot.test.ts` (which runs in CI), and the assistant and Node evals before it merges ([42](42_NODE_EVALS.md)).

Add one only for a distinct request area, keep the recipe small, and let `hub_how_to` load it. Do not put area instructions in the global prompt. Tile metadata is generated from the UI ([34 §3](34_ASSISTANT_ACTIONS.md#3-tiles-and-layouts)).
