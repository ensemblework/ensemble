# 02 · The Hub: surfaces, settings and API map

Use the Hub to organize tasks, write pages, keep context and review agent work. The browser and desktop app share this interface. Start with the sidebar to open a work area, or press **Cmd/Ctrl+K** to search and jump to an item.

## 2. Information architecture & navigation

Choose a sidebar tab to open that area. The current tab’s icon uses your accent and its label keeps the text color. The web shelf’s Agents shortcut keeps its provider marks in their own colors; selection shades the row.

### Use the right-click menu

Right-click an item to see its available actions (`components/context-menu/`); the nearest surface builds it (`openContextMenu` in `menu-store.ts`), else the page-wide one (`pageWideMenu` in `builders.tsx`). It opens at the pointer and never leaves the window: near the right or bottom edge it opens to the left or upward, a submenu opens on whichever side has room, and a narrow window clamps it.

Rows are 28 px, sections are split by a hairline, at most about ten rows show before a submenu, and a mini toolbar sits on top for picked text. Arrows, Home/End, →/← for submenus, typing a letter to jump, Esc to step back, Tab to close; a submenu that lists people, nodes or boards has a search field and puts your recent picks first (`ensemble.menu.recent.*` in this browser).

Taking a task from a node that has started asks in place first; a delete goes to Trash with Undo.
#### Use actions on selected text or blocks

**In a page, task or meeting notes** (`components/editor/editor-menu.tsx`): right-clicking *on* picked text gives Bold, Italic, Underline, Strike, Code, Link and Comment on top, then **Ask Ensemble ▸** (Explain, Summarize, Improve the writing, Make it shorter, Find action items, Translate, Ask something else…), **Attach to assistant**, Turn into task, Search for “…”, and Cut · Copy · Paste.

Right-clicking elsewhere on a block picks that block (blocks already picked act together) and gives Ask, Attach, Turn into ▸, Duplicate, Comment, Copy text and Delete; a table cell adds Table ▸ (rows, columns, header, delete) and "Make a plot from this table"; an image gives Open, Copy, Download, Describe with Ensemble and Delete; a link, a mention or a page inside the page gives what it can do.

The page itself is one submenu away (**Page ▸** / **Task ▸**). A word the browser picks on the right-click itself (macOS does) does not count as picked text. Shortcuts in the menu are written for the platform (⌘B on a Mac, Ctrl+B elsewhere).
#### Correct a spelling

**Spelling** (`components/context-menu/spelling.ts`): right-clicking a misspelled word where you can write (a page, task or meeting notes, and the titles below) puts its suggestions on top in bold under *Spelling*, each replacing the word as typing would (undo takes it back), then *Ignore spelling* (remembered in this browser, `ensemble.spelling.ignored`). A page cannot read the browser's own spell checker, so this uses the same kind of dictionary browsers ship: Hunspell's English one from SCOWL (`public/spelling/`, en-US for en-US, en and en-CA, en-GB for other English locales; MIT/BSD, licence files beside them), read by `nspell`.

It loads in the background once per visit when a page you can edit opens or a title is focused, so the menu has the answer at once and never jumps. Only when the browser's language is English; addresses, paths, handles, words with digits and names with capitals inside (iPhone, APIs) are skipped. For another language, *Browser menu* gives the browser's own suggestions.
#### Use actions on a title

**In a title** (a page's, task's, project's or meeting's title, and a deliverable's in its peek; `components/context-menu/text-field-menu.ts`): spelling as above, Search for picked text, Cut · Copy · Paste, Select all, then the page's own menu (**Page ▸** / **Task ▸**) as in its body. Other text boxes keep the browser's menu.
#### Attach a passage to the assistant

**Attach to assistant** puts the part in the dock above its box with the page it came from: the message carries it as a quote followed by From “Title”, the turn's reference names the record by id (never shown) so the assistant can read the whole page, and the chat shows it as a quote card. A whole page or task attaches the same way (as `[Attached: “Title”]`, or as a task mention).
#### Use actions on cards and navigation

**Elsewhere**: board cards (Open in side peek or a new tab, Assign to ▸ with the node hand-off question, Move to ▸, Priority ▸, Due date ▸ with the calendar, Attach, Copy link, Delete; on custom boards Move to board ▸), sidebar items and page rows (Open, side peek, new tab, Attach, Copy link, Rename, Duplicate, Move to board ▸, Download as ▸, Delete), the sidebar's empty space (New page, New task, Search, Settings), the assistant's replies (Copy, Quote in my reply, Ask again), and anywhere else picked text (Copy, Search, Ask, Attach), a link, an image or the screen (Back · Forward · Reload, Copy link to this page, Search, Ask).
#### Open the browser’s menu

**The browser's own menu** stays in other text fields and code editors (autofill and the browser's spelling), with Shift held, on a second right-click on the same spot or a right-click on ours' last row **Browser menu** (both open it at once; a page cannot open the browser's menu from a click, so clicking that row leaves the next right-click to the browser), on canvases and media, and everywhere when Settings › Appearance › *Ensemble's right-click menu* is off (`appearance.contextMenu`).
#### Open menus on a touch screen

**On touch** (an iPad without a trackpad, a phone) there is no right-click: a long-press on a sidebar row, a page row or an image opens the same menu as a sheet from the bottom with finger-sized rows; submenus slide in with Back. A long-press on text keeps the system's own selection and Copy bar, and on a board card it still drags. With a trackpad or mouse, an iPad gets the floating menu.

### Choose a date or time

Dates and times are picked in Ensemble's own fields (`components/date-time.tsx`: `DateInput`, `TimeInput`, `DateTimeInput`), never the browser's: a button that reads naturally ("Fri, 14 Nov", "Tomorrow · 14 Nov", "09:30") opens a calendar in the accent (today marked, the picked day filled, arrows, Page Up/Down for months, Home/End for the week, Today/Tomorrow/Next week) or a list of times, and either can be typed ("tomorrow", "fri", "in 3 days", "14 nov", "9:30pm").

Values stay `YYYY-MM-DD`, `HH:MM` and `YYYY-MM-DDTHH:MM`. Used for a task's due date, new tasks, reminders, quiet hours, the morning brief, routines, assignments and imported meetings.

#### Days and time zones

Everything follows the time zone of the computer you use. Every Hub request carries the browser's zone (`X-Time-Zone`, `lib/api.ts`), and the API does that request's day maths in it (`dayZone` in `src/lib/clock.ts`): Today, the weekly recap. The Hub also keeps the account's zone in step with the browser's (`components/shell/notifier.tsx`, again when a tab comes back into view), for work done without a request: routines, the morning brief, reminders. Signup takes the browser's zone, and when the account's zone changes, routines set in the old zone move with it and their next run is worked out again (`followZone` in `src/routines/service.ts`). A browser that only reports UTC or an `Etc/` zone (privacy modes, remote desktops) is ignored: it never replaces a zone that is a place. Settings › Account shows the zone and has nothing to pick.

A due date picked without a time is saved date-only, midnight UTC on that day (`dateOnlyDue` in `lib/format.ts`; the API's `parseDue`), and is the same day in every zone; so are a day from Linear or a meeting's action item. A due with a time falls on its date in the person's zone. A time that lands exactly on midnight UTC (17:00 in Arizona or Pacific summer time, 19:00 in New York in winter) is kept a second later, so it never reads as date-only (`timedDue`, `parseDue`). `dueDay` (`packages/shared-types/src/due-day.ts`) decides the day for Today (`GET /api/desk/live` returns `due` as that day), the Board's due labels and Focus, the weekly recap, the assistant's task, board, desk and recap tools and `hub_list_due`, the Context Bridge's task answers, and the text agents and Ensemble Node's nodes read (the assistant's open task, the page context of the Board, Today, Needs me and deliverables, a coding agent's "Today is" line, task list and project brief, a node's work board, the status cards, the tasks a node reads, the brief and task chip a node gets on assignment, and `node_overview`; `dayZoneOf` in `src/lib/settings.ts`, `todayLine` in `src/lib/clock.ts`), so they agree.

#### Focused fields

A focused field shows one edge, the outer one. A standalone field (`.field`) turns its own border accent.

When an input sits inside a box (an icon, chips or a hidden label beside it: `.compound-field`, the date picker's type field, a bordered wrapper around a `bg-transparent` input), only the box shows focus and the input draws no ring, outline or shadow of its own (rules after `.tile` in `app/globals.css`).

### Position and resize the assistant

The assistant's bubble sits only along the bottom or the right edge of the work area, never over the sidebar, the top bar or a bar pinned to the work area's foot (an element marked `data-launcher-floor`, which also sends `ensemble:launcher-floor` as it appears and goes): a drag lands on the nearer edge (`snapLauncher` in `components/assistant/ask-launcher.tsx`).

Its empty chat fits the window: the mark sits left of the greeting, and the greeting, line and starters scale with the window's width and height between readable limits (a size container in `app/globals.css`), so a small window loses the subline and third starter instead of scrolling. Starters share one row height, so they are the same size however they wrap. Starters fit the screen it is opened on (`starterPrompts`).

#### Format an assistant message

The assistant’s message box formats as you type (`lib/chat-format.ts`, `lib/use-chat-format.ts`; the same file is in Ensemble Node): `- ` or `* ` at the start of a line starts a bulleted list (• ◦ ▪ by depth) and `1. ` or `1) ` a numbered one; in a list Enter adds the next item (numbers follow), Enter on an empty item steps out a level and then leaves the list, Shift+Enter breaks the line inside the item, Tab and Shift+Tab nest, Backspace right after a marker takes it away, and Ctrl/Cmd+Enter sends from anywhere (the key hint says so in a list).

Ctrl/Cmd+B, I, E and Shift+X wrap the selection in bold, italic, code and strikethrough Markdown (on a Mac, Ctrl keeps moving the caret). Each change is one browser edit, so Ctrl+Z undoes it in one step. Bullets are sent as `- `; nothing inside a ``` fence is touched. A sent message shows its lists as lists, numbered as typed, with that inline formatting (`components/chat-text.tsx`).

### Open and collapse the sidebar

`app/(hub)` holds the signed-in routes. `components/shell` provides the rail, phone navigation, space switcher, Pages browser, search and floating assistant. The top bar's sidebar button switches the sidebar between full and rail (on a phone it opens the navigation drawer). In the desktop app's window the top bar is also the window's title bar: it moves the window, and on Windows and Linux the window's buttons sit at its right end ([DESKTOP §3.1](DESKTOP.md#31-shell-and-webview), `components/shell/window-frame.tsx`).

The app bar names the current section at desktop and phone widths. Collection screens open on their controls or content. Files groups search, grid/list, import and upload together, and Needs me opens on the review queue. Each collection also has a screen-reader heading in the main content.

On detail screens, Back stays in the app bar while the content scrolls. A custom board links to **All boards**, a task to its board, and a nested page to its parent. File, plot, diagram, project, template, connection-guide and code-review screens link to their collections. On small screens the arrow keeps the destination as its accessible name (`components/shell/topbar.tsx`, `detail-location.tsx`).

With *Auto-collapse sidebar* on, the Pages panel docked on the left, or a Code navigator open on the web, the sidebar stays a rail (with auto-collapse, pointing at it or focusing its controls opens it), so on a computer that button and the rail's Expand button are hidden (`sidebarRailForced` in `lib/sidebar-rail.ts`, rules in `app/globals.css`). `/` enters the sign-in/onboarding flow.

### Search and jump

Press **Cmd/Ctrl+K** or open **Search** on the web shelf (**Search and jump** in the bundled desktop top bar) to search your work (`components/shell/command-palette.tsx`): matches from your work come first under *Your work*, then *Go to* (views, settings, connectors) and *Actions*, each row with the sidebar's icon and, where one exists, its shortcut; ↑↓ move, Enter opens, Esc closes.

Views and settings stay listed while your work is still being searched; Enter pressed then opens the selected row (or the only result) once the search finishes. With nothing typed it starts with *Recent*: the last five things opened from it in this space, kept in this browser (`ensemble.palette.recent`, `components/shell/palette-items.ts`).

### Customize the web shelf

**Pages** and the board are fixed destinations, not lists; with the `drawings` module **Whiteboard** joins them as a full row underneath, except on a device with drawing tools hidden, where it is listed in All tools instead ([stylus build](stylus-drawing-build.md#drawing-tools-on-this-device)). The Pages tree stays in its own browser. **All tools** lists existing destinations available to this profile and space. **Shared with you** appears when an item or space is shared with the account ([29](29_SHARING.md)). Settings stays at the foot of the shelf.

Hover or focus a tool row to pin or unpin it. On touch, use **All tools › Edit pins**. Today, Needs me and Files start pinned. Drag pinned links or use the right-click menu’s **Move up** and **Move down**; the shelf can also be empty. Pins and their order are saved per account in this browser (`components/shell/sidebar.tsx`, `shelf-tools.tsx`, `lib/shelf-pins.ts`). Resizing, keyboard nudges and double-click reset use the sidebar’s existing width preference.

When pinned tools exceed the available height, the navigation scrolls. Its brand and settings controls stay outside the scrolling region, and rail icons keep their size (`components/shell/workspace-shelf.css`).

**Agents** opens the Code tab ([16](16_CODE_TAB.md)), agent first, for profiles and modules that offer Code and the agent workspace (in a space shared with its Code, view only). It is the shelf's one way into Code: All tools does not list Code. No signed-in subscription shows Relay; one shows Ensemble plus that provider; otherwise the two most-used providers flank Ensemble. The top bar names the page *Agents*. The top-left Layers button switches spaces. The packaged desktop shell keeps its own sidebar and top-bar search.

### The Nodes tab

**Nodes**, directly below Agents, shows [Ensemble Node](35_ENSEMBLE_NODE.md) inside the Hub: its chat list, chats and work panels. Global Node settings live in Settings › Nodes; routines share the main Routines page (§3.10a). Its mark is the account's three most recently used nodes' faces, overlapped (`components/nodes/node-stack.tsx`, drawn with `components/task/node-face.tsx`), or Node's three starter faces when there are none; an amber dot means something waits for you there. It reads `GET /api/node/shelf` (cached 30 seconds). An approval change reads it again after about 60 ms. A turn or a run starting or ending reads it again at most 1.5 seconds after the first such event of a burst, and once more after the last; the steps in between never do (`shelfMoved` in `components/live.tsx`, `invalidateThrottled` in `lib/invalidate.ts`). A run counts as at work by its job's own state, not the run poller's copy of it. Like Agents it is not pinnable. The desktop app with an account shows it as the web does ([DESKTOP §3.1](DESKTOP.md#31-shell-and-webview)). It is not in the local-only desktop app, nor in a space shared with you, nor on a server without Node's website (`ENSEMBLE_NODE_WEB_ORIGIN`); ⌘K's Jump to lists it under the same rule (`components/nodes/node-shelf.ts`).

`/nodes` frames Node's site at `<Node>/<path>?embed=ensemble&theme=<light|dark>` (`/nodes` is Node's `/chat`, `/nodes/r/<room>` its `/r/<room>`, so a reload or a shared link opens the same chat). The hub layout mounts one frame on the first visit to Nodes, Settings › Nodes or Routines. `NodeSurfaceProvider` (`components/nodes/node-surface.tsx`) docks that same frame inside the Settings panel or across the Routines work area; it stays hidden on other tabs. One frame keeps one Node window lease. Plain `/nodes` links return to the last chat, not to Settings or Routines. It goes away with the account or space it opened in (`components/nodes/nodes-slot.tsx`, `node-frame-host.tsx`). The frame is sandboxed: Node may open windows and download files, never navigate the Hub's tab. The top bar names a Node page *Nodes / Atlas*; Settings and Routines keep their own titles. Only `/nodes` folds the sidebar and moves the assistant aside. A quiet skeleton holds the place while Node loads; after 8 seconds without a reply, *Ensemble Node did not load* offers Retry and Open in a new window (in the desktop app, Open in your browser; an app too old to open Node's site itself gets a new window, which it sends to the browser).

Hub and Node talk only through `postMessage`, each checking the other's exact origin and window (`lib/node-bridge.ts`, contract v1):

- Node's page comes into the Hub's address (`/nodes<path>`, `/settings?tab=nodes` or `/routines`), without the keys the Hub acts on anywhere (`openSpace`, `peek`, `kind`, `match`), and only while its surface shows. Chat pages set the tab title to `<title> · Nodes`.
- Links in Node to Ensemble records (files, pages, boards, tasks, settings) open in the Hub in this tab: its signed-in pages (`OPEN_EXACT`, `OPEN_RECORDS`; a test fails when a new `(hub)` page is in neither nor in `OPEN_EXCLUDED`), with Ensemble's home `/` as Today. Any other page of the Hub (a public link `/p/<slug>`, an item shared with you `/shared/<id>`, setup) opens in a new tab. Sign-in, sign-up, recovery, device approval and consent pages are never opened (`openTarget`).
- A link elsewhere in the Hub to a Node page (another chat, or another message `#m-<id>` of the open one) moves the frame with `navigate` once the tab shows, never while it is hidden; Node applies it in place of its current page, so Back returns to where the link was.
- In the desktop app `init` also says `host: "desktop"`: Node hides its own Open in a new window there, since the app has one window. Node then passes the zoom shortcuts pressed in the frame (Cmd or Ctrl with =, + or - and 0) that none of its own listeners took to the Hub as `zoom {change}` (on a Mac only + and the Shift forms, as the app's View menu answers the rest), and the Hub asks the app to zoom the window (`lib/app-zoom.ts`).
- The Hub sends its light or dark mode, again when it changes, and whether the tab is on screen; Node's live counts refresh the shelf's dot; a Node that finds itself signed out makes the Hub check its own session.
- Shared Settings and Routines receive the Hub's resolved surface, text and accent colours (`surface-theme`). Node applies them only on those pages, without changing its saved chat appearance.

Links elsewhere in the Hub into Node (Needs me's *Open in Node*, the top bar's node rows) open the Nodes tab; in a space shared with you, which has no Nodes tab, they open your own space on that page (so does a `/nodes` address); a Hub without the tab opens Node's own site in a new tab, and the local-only desktop app, which has no Node, shows none (`components/nodes/node-link.tsx`). Node is live in one window at a time, on its own site or here ([16](#16-accounts-and-public-signup)).

### Resize the Pages panel

Drag the Pages browser panel’s inner edge to resize it, as with the sidebar (`components/pages/pages-panel.tsx`) (`components/shell/panel-resize.tsx`): 220–520 px and at most 42% of the window, double-click resets, arrow keys nudge when the edge is focused; the width is kept in `ensemble.pages.width` (`PAGES_PANEL_WIDTH` in `lib/panel-width.ts`) and restored before first paint.

Row actions float over page titles instead of taking their width, so titles stay readable at the narrowest width.

### Find the views available to your profile

Navigation follows the signup profession, enabled modules and access. Code, Runs and Skills are offered to engineer and Builder profiles; other profiles get their applicable Context records, Diagrams, Plots and Metrics. Runs is visible when Agent queue (`workspace`) or run history (`runs`) is enabled; each section keeps its own API permission. Settings › Account › Features has one Runs switch that turns both on or off (`setFeature` in `lib/features.ts`); both signup desks for builders (`mkt.branch-desk`, `mkt.bench`) start with both on. Drawing (`drawings`) is a preview module (`PREVIEW_MODULES` in `packages/shared-types/src/modules.ts`): no template has it, Features and the assistant do not offer it, `PUT /api/settings/modules` refuses it, and applying a template keeps it as it was. An operator turns it on for one space with `pnpm --filter @ensemble/hub-api module:preview drawings on <space id or account email>`; with it off, `/whiteboard`, `/api/drawings/*` and `/api/whiteboards*` answer 404.

Optional features and tabs can be hidden without deleting data. A typed URL still goes through module and server authorization.

| Route | Purpose |
| --- | --- |
| `/today`, `/board`, `/tasks`, `/tasks/[id]` | Daily desk, board/list and task document |
| `/pages`, `/pages/[id]` | Nested standalone documents |
| `/context`, `/projects`, `/projects/[id]` | People, projects, repositories, graph and profile records |
| `/meetings`, `/files`, `/files/[id]` | Notes shelf, file library and original-file preview |
| `/diagrams`, `/diagrams/[id]`, `/plots`, `/plots/[id]` | Diagrams (cards with their drawings, then the editor; [21](21_BLOCK_DIAGRAMS_DSL.md#editor)), datasets and figures ([20](20_PLOTS_DESIGN.md)) |
| `/whiteboard`, `/whiteboard/[boardId]` | Whiteboards with the `drawings` module: cards with their thumbnails, then the Excalidraw editor (`components/whiteboard/`, [stylus plan](stylus-drawing-feature-plan.md#whiteboard)); its top bar's Background picks the paper pattern under the canvas ([stylus build](stylus-drawing-build.md#backgrounds)) |
| `/needs-me`, `/runs`, `/code`, `/code/review` | Decisions, live agent queue and run history, the agents with their projects and code review (the shelf's Agents). `/workspace` opens `/runs` |
| `/nodes`, `/nodes/[...path]` | Ensemble Node in the Hub, the page of that path on Node ([The Nodes tab](#the-nodes-tab)) |
| `/skills`, `/routines`, `/recap`, `/metrics` | Personal instructions, scheduled assistant work, weekly review and usage |
| `/completed`, `/trash` | Completed work and recoverable deletion |
| `/connect`, `/connect/[app]`, `/settings` | Editor connection guides and settings |
| `/spaces`, `/spaces/new`, `/shared`, `/shared-by-me` | Spaces and sharing |
| `/start`, `/welcome`, `/marketplace`, `/marketplace/[id]` | Setup, tour and built-in template catalog |

Public routes: `/login`, `/signup`, `/forgot`, `/reset`, `/verify` and computer approval `/link`. `/p/[token]` serves public item links; `/shared/[id]` opens an item shared with a signed-in person.

An unknown address answers 404 and keeps its URL (`middleware.ts`, the list in `lib/app-routes.ts`). The middleware hands it on to Next untouched, so it reaches no page and Next renders `app/not-found.tsx` with a real 404 and the standalone page. That file stays static: Next renders the root not-found inside every route, and a request API there (`headers()`) turns every id route rendered on demand (`/pages/[id]`, `/tasks/[id]`, ...) dynamic at runtime, which answers 500. A client navigation to one gets a 404 too, and the router loads the document. No rewrite: under `next start` bound to a host name (`-H`, or a container), Next turns a middleware rewrite into a proxy to its own address, which loses the 404. There is no catch-all page under `(hub)`: `notFound()` there answers 200, because `(hub)/loading.tsx` sends the response before the page runs. The desktop app serves `(hub)/lost` for an address it does not have. `pnpm --filter @ensemble/hub-web check:not-found` checks the statuses against `next start`, on its default host and bound to one, after a build.

## 3. Screens

### 3.1 Today (Morning Briefing)

Open **Today** for your profession desk, briefing, focus tasks, triage, reminders and relevant calendar and work records.

The Morning brief tile (`components/widgets/glances.tsx`) reads the built-in routine's latest successful reply with `GET /api/brief/today`, independently of unread bell notifications. A paused, deleted, disabled or not-run brief has a one-line empty state pointing to `/routines`; a failed brief without a saved reply says it did not finish. `/morning-brief` redirects to `/routines?routine=morning-brief`, which focuses the built-in routine even after a rename.

Native desks store geometry in `desk.layout.<desk>` preferences; Context panels use `desk.context.<desk>.<tab>`. Today's widget view uses `/api/layouts/:surface`. These are separate storage and rendering systems; the assistant reads and edits the one on screen ([34](34_ASSISTANT_ACTIONS.md)). Add-tile choices keep the profession filter. Removing a tile does not remove its records.

#### Move or resize a Today tile

A native desk tile (Today and Context Overview, `useTileControls` in `components/desk/arrange.tsx`) moves by the grip before its title: its label lifts and follows the pointer, the tile waits faded, and a line on the tile under the pointer shows which side it lands on. The corner resizes it: a dashed outline shows the snapped size in columns × rows, and the tiles stay still until the release.

Nothing renders while the pointer moves; on release the layout saves once and every tile glides to its new place (FLIP, `lib/motion/drag.ts`). Esc cancels either. Focused, the grip moves the tile with the arrow keys and the corner resizes it.

Every tile surface draws the same resize corner (`TileResize` in `components/tile-resize.tsx`): Today, Context, the weekly recap, the board overview, Plots and the widget view.

Each tile's ⋯ menu (`TileOptions`) has Width and Height steps within the tile's limits (`tileLimits`) and Remove tile, which offers Undo; a removed tile comes back from Add a tile. On a phone the menu has only Remove tile. A shared space's guest gets none of these controls.

Moves, resizes, removals and tiles placed from Add a tile are in the undo history: the layout is saved with a label (`undo` on `PUT /api/preferences/:key`, `components/desk/arrange.tsx`), so Ctrl/Cmd+Z or the top bar's Undo puts the last change back after the notice has gone. Back-to-back changes to one layout are one entry (`recordLayoutUndo` in `src/lib/undo.ts`), so moving a tile several places never pushes older actions out of the history. Remove tile's own Undo brings that tile back into the layout as it is now, before the next tile that is still there.

A layout change is drawn at once and saved in the background (`usePreferenceWrite` in `lib/preference-write.ts`); if the newest save fails, the layout goes back to what the Hub last saved (not to an earlier edit still unsaved) and says why. Saves to one preference go out one at a time, each with the copy the previous one saved as its `_base`, so quick moves and resizes by one person never ask which version to save (§5).

The Diagrams tile (`components/desk/diagrams-tile.tsx`, key `diagrams`) shows the newest block diagrams, as many as its width holds, drawn by `GET /api/diagrams/:id/svg` in the viewer's theme the way the editor lays them out ([21](21_BLOCK_DIAGRAMS_DSL.md#editor)), and links to `/diagrams`. With the Diagrams feature on, it joins the end of Today once there is a diagram, unless it was removed, and Add a tile offers it; it moves, resizes and is removed like any tile.

In the widget view's Edit layout (`components/widgets/edit-mode.tsx`) tiles glide after a drop, an arrow key or a size change, and their contents do not render while one is dragged.

Task `todayFocus` (`auto`, `keep` or `hidden`) controls whether a task appears in focus. Snooze saves a date/time, not another task status. Private reminders: §14.

The native desk header (`components/desk/view.tsx`, `glance.tsx`) shows the date, a greeting and day-at-a-glance links: open, due today and overdue (`counts` in `/api/desk/live`, over every open task on the board except proposals put off with Later; due today and overdue open the Board filtered with `?due=today` and `?due=overdue`), needs you (the Needs me count), agents working (`/api/agent/state`, workspace module on) and meetings today (a one-day `/api/calendar` read, shown once a calendar is connected).

Every tile's empty state is `TileEmpty` (`components/desk/ui.tsx`): an icon, one line and one action. List tiles (`components/desk/rows.tsx`) draw only the whole rows the tile holds, each with status, a due or overdue chip and a High/Urgent chip, then View all N. View all and a tile's corner arrow open its full list (`tileHref` in `components/desk/live-board.tsx`): Repos, Reviews, Checks and Deploys their Context tab, which a link opens even when the tab is not pinned, and Done the Completed list (`/completed`); a tile on its own tab has no View all. `/api/desk/live` task rows include `priority` and `snoozed`.

A tile's add starts the entry in that tile's state (`status` on `POST /api/desk/entries`): Blocked adds a blocked task, In progress one in progress, Done a finished one and Proposed a proposal. Repos adds nothing itself: repositories come from a connected GitHub, and an empty Repos tile offers Connect GitHub (Settings › Connections). Only task entries draw a stand-in row while saving. Reviews counts open reviews, soonest due first, each row a link with its due chip. Checks lists failing checks first as rows, with View all; a tile three rows tall or more also shows the figures. Issues leaves in-progress, blocked and proposed work to their own tiles while those are on Today. Proposed counts what waits, not proposals put off with Later; its keys (M, A, L, D, J, K, O, arrows) work only while focus is in the tile: the arrows and J, K move between proposals from any of its buttons, and Enter and Space on a button or link do what that control does. Escape in an add form's date picker closes the picker only.

Tiles join Today on their own: Proposed while there are proposals (one put off with Later leaves it empty until it returns), Diagrams (below) and the tiles a starter tour places (`desk.added`, drawn as the matching live tile while its feature is on). Add a tile reads the same list (`useDrawnTiles`), so its count and "On your Today" marks match the screen, and it offers one tile of each set that shows the same thing (Blocked and Blockers, Checks, Tests and Last result, Deliverables and Milestone, Focus and Focus now).

Add a tile also offers Focus now (the next three open tasks with Done and Undo), Your week (finished tasks per day, the streak and a link to `/recap`) and, for engineer and builder profiles, Agents at work (running and queued agent jobs, the Needs you count, a link to `/runs`) (`components/desk/now-tiles.tsx`).

#### Read your Today calendar

**The Today calendar** is one calendar made from every connected calendar: Google Calendar, Outlook (Teams meetings included) and calendar links (ICS), with a meeting or holiday that several of them hold shown once ([03 §2.5](03_MODULE_CONTEXT_ENGINE.md#25-the-today-calendar)).

It appears as the Calendar widget on the widget view (`components/today/work-calendar.tsx`) and as the desk's Calendar agenda tile (`components/desk/calendar-agenda.tsx`, the next seven days, three days with events at most).

Both read `GET /api/calendar` and draw days with `components/calendar/agenda.tsx` (styles in `agenda.css`, loaded by `app/(hub)/layout.tsx`): all-day events in a strip on top, then one row per event with its time in the person's time zone (`Intl`, `lib/calendar.ts`), a dot per source calendar (tooltip and label "From Google · Outlook"), the place, **Join** for an online meeting that has not ended, a warning mark and a left rule on events that overlap, and Now on the one in progress.

The widget shows the work week as a row of days (dots for events, amber for an overlap); a day opens its agenda, and on today finished events fold into "N earlier". The footer names the calendars and when they were last read, or which one needs attention (a link to Settings). Sync reads every calendar (`POST /api/calendar/sync`).

Loading shows skeleton rows; with no calendar and no events the tile offers **Connect a calendar** (the Google & Microsoft store) and **Add by link** (Settings → Connections → Calendars on Today).

#### Pin a task to Today

Pin to Today is in the task's More menu. Open pinned tasks appear at the top left above every native desk, independent of its tiles, through `pinnedTasks` in `/api/desk/live`. They form one horizontally scrollable row of tiles, with long titles truncated inside each link (`components/desk/view.tsx`, `desk.css`). Completed, deleted and currently snoozed tasks are excluded; pins are not lost when a task falls outside the recent-task window.

### 3.2 Board (Kanban)

Open **Board** to create, prioritize, order, filter and assign tasks. Use the toolbar search to narrow the list (`components/board/board.tsx`). Choose **New task**, then set its owner, due date, project, repository, people and skills in the document. Changing the owner alone does not start an agent: Run with agent opens the assignment flow.

On hosted Ensemble the owner menu also lists the person's own Ensemble Node nodes and crews (Nodes and Crews, from `GET /api/node/assignable`, `components/task/node-owner.tsx`), each node with its face as Node draws it (shape, colour and eyes; it blinks, hops when pointed at and rests while paused, `components/task/node-face.tsx`) and long names and roles ending in an ellipsis; a task given to one shows `@handle` or the crew's title on its card and page, the owner filter offers Nodes and crews once a task has one, and the node or the crew's lead is told and decides how to do it ([35 §6.6](35_ENSEMBLE_NODE.md#66-tasks-given-to-a-node-or-a-crew)).

Assigned tasks move to In progress live when the agent claims the work; queued tasks stay in To do. Paired-computer claims publish task and run events so the board and task details update without reloading ([25 §1](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md#1-execution-and-ownership)).

The Ensemble Kanban collapses independently of Board overview. Its columns are Proposed, To do, In progress and Done. Blocked and awaiting-approval tasks appear in In progress while retaining their task status and approval controls.

Flow, WIP counts and the In progress overview filter use the same grouping; the attention tile can still isolate blocked and awaiting-approval work. `/api/tasks?board=default` excludes task pages assigned to custom boards; `/api/tasks` remains the complete task list.

A card reaching Done, by your drag or because the work finished, moves like a card between any other columns: no completion animation.

Only a reorder within a column slides the shifted cards, and only right after a card's own column, order or priority changed (a drag, a status change, someone else's move: the `key` of each row given to `useBoardMoveMotion` in `components/motion/board-drag/board-drag-dnd-kit.tsx`). Opening a peek, the assistant, resizing the board, changing the sort or returning to the board moves nothing: the board is drawn in its final order from the first render, with its columns built from the data that render has and the stored By priority or Manual order and collapsed choices read then (`useStoredChoice` in `lib/prefs.ts`). Custom boards follow the same rule. A dragged card is drawn in the same frame as the pointer move (`lib/motion/dnd-sensors.ts`); while it is in the air only the columns it leaves and enters render again (columns, cards and the overview are memoised), and the lists are not measured for remote moves.

A task peek uses the same document as `/tasks/[id]`, and the floating assistant receives its task ID. The overview strip is saved in `desk.board.insights`: at most **four tiles** (`MAX_INSIGHTS`), their order, collapse, a WIP cap (1–50) and `sizes`. Its tiles move, resize and come off like Today tiles (`useTileControls`: the grip, the corner, the ⋯ menu with Width, Height and Remove tile) on a 12-column grid of 80 px rows, within Today's limits; a tile without a saved size shares the row with the others, two rows high (`insightSize` in `packages/shared-types/src/desk-layout.ts`). Sizes are saved once a tile is resized, then for every tile; a move or a removal before that keeps the shared row. Every change is drawn at once and saved like a Today layout (`usePreferenceWrite`), one save at a time, so one person never gets a save conflict. Up to 1100 px the tiles wrap by themselves and keep their height and order (no corner there); on a phone they can only be removed. Its tiles share the Today tile shell and type scale (`components/board/insights.css`).

Add a page and Board tiles are in the toolbar's More (⋯) menu; Import and New task stay visible.

#### Create and use a custom board

**Custom boards** appear as cards below the Ensemble board (`components/board/custom-boards.tsx`). New board sets a name, description and 1–20 named, colored columns.

Each opens at `/board?board=<id>` (`custom-board.tsx`) with its own name, columns, Board settings and overview, and otherwise works like the Ensemble board: the same toolbar (search, count, More ⋯ with New page (notes only) and Add a page…, New task), columns (`board-column.tsx`), cards (`SortableBoardCard` in `task-card.tsx`, `page-card.tsx`), drag motion and side peek.

Cards are real standalone or task pages, not copies.

The whole card drags (pointer, touch, and Space then arrow keys between columns); a click opens it in the side peek (`?peek=<id>&kind=page` for a standalone page, `NotePage` with `variant="peek"`); the hover trash button moves it to Trash with Undo. A drop keeps the card where it lands while the move saves (`place` and the held arrangement in `custom-board.tsx`), so it never flies back first.

New task in a column (`POST /api/boards/:id/pages` with `kind: "task"`) makes a task page there and opens the task peek: owner, priority, complexity, due date, labels, project, people, repositories, deliverables, items from apps and Assign to agent work as on any task, and its card is the Ensemble board's task card. A custom board's task stays off the Ensemble board; its column is its own and does not change its run status.

New page (notes only) makes a standalone page and opens it in the peek with its title focused; turning such a page into a task keeps it in its column.

#### Change or remove a custom board

Board settings rename/reorder columns and remove empty columns. A column with pages, including pages in Trash, cannot be removed. Deleting a board requires confirmation and keeps its pages: notes become independent; task pages return to the Ensemble board. Board settings use revision checks to reject conflicting saves.

The board's selected overview tiles are saved on `PageBoard`: page count, a column-colored donut, column breakdown and recently edited pages (`board-widgets.tsx`). Drag a tile by its grip or focus the grip and use the arrow keys to reorder it. Above 1100 px, resize from the corner or the tile’s More menu. At narrower widths the tiles wrap automatically. On phones the Board tiles picker also offers reorder buttons. The board keeps its tile order, and the space preference `board.<id>.overview` stores its sizes and collapsed state. Each tile uses that board’s pages and column names.

#### Labels

Each board keeps its own labels, a name and a colour each: the Ensemble board has one list and every custom board its own. Items on no board (a note off every board, deliverables) use the Ensemble board's labels. The rows are `BoardLabel` (`apps/hub-api/src/labels/board-labels.ts`); items keep the names (`Task.labels`, a note's `TaskPage.labels`, `Deliverable.labels`), so `#label` search and everything else that reads names is unchanged.

- **Picking.** The Labels row of a task, the row under a note's title (`components/pages/note-labels.tsx`) and the deliverable peek open `LabelPicker` (`components/task/labels.tsx`): the board's labels with their colours and how many items have each, filtered as you type. A click or Enter adds or removes one and the list stays open; Enter on a name the board lacks creates it there in the next free colour (`nextLabelColor`), and "a, b" adds both. ↑/↓ move, Backspace in the empty field removes the last label, Esc closes. At most 20 per item, 40 characters each.
- **Managing.** A label's ⋯ (shown on hover or focus, always on touch) renames it, picks one of eight theme colours (`LABEL_COLORS`) or deletes it, for the whole board: a rename or delete reaches every item there that has it, Trash included, in one statement per table that leaves the items' edit time alone (so a pending Undo still applies); delete asks first and says how many items have it. A board cannot hold two labels with one name, whatever the case: names compare by `labelKey` (`packages/shared-types/src/labels.ts`), never SQL `lower()`, and on start the Hub fixes labels the migration keyed another way (`repairLabelKeys`).
- **Colours everywhere.** Board cards show labels in their board's colours (`BoardLabelColors` in `components/board/boards-page.tsx`); a name its board does not have keeps the colour the name hashes to (`labelTone`), as do labels made before they had a colour.
- **Writes by name.** Every write (the Hub, an older client, imports, meeting follow-ups, the assistant and the Context Bridge) passes names: a name takes the spelling of the board's label, in any case, and a new name is added to the board (`resolveLabels`). Moving a task or note to another board adds its labels to that board's list in their colours; deleting a custom board, or copying a note (the copy is on no board), moves the labels to the Ensemble board's list. Someone a single page, task or board is shared with sees labels but cannot change them (403): a new name would join the space's list.

### 3.3 Needs Me

Open **Needs me** when an agent needs an answer, permission to run something, or help with an interrupted attempt.

It lists no rows of the `Approval` table (the Approve, Edit and Reject cards). Answering one stored the answer and nothing read it: no run went on and its task stayed waiting, so the Hub no longer shows, counts or seeds them; rows already in a database are not deleted, and the Runs board, run deletion and the assistant's Needs me context ignore them too. The table, `POST /api/approvals/:id/decide` and `workspace/queue-policy.ts` are unchanged; a run that asks for a person's go-ahead does it through a request below.

Of Ensemble Node it shows what waits for you in a node's chat, from the moment it is asked ([35 §8.6](35_ENSEMBLE_NODE.md#86-cards-in-the-chat)). A run's questions and permissions are under *Your agent is asking* (`GET /api/decisions?surface=hub`). Under *From your nodes*, oldest first (`NodeRequests` in `components/needs-me/node-approvals.tsx`):

- **A node's question about your computer** (a request with tool name `Computer tools`; `components/needs-me/computer-ask.tsx`) names the node and its chat, shows what it tried (as its card in the chat does: the latest command and every node waiting on it, read with `GET /api/node/messages/:id`), the folder, address, program or app, and the computer, and offers the answers of its card in the chat, in the same words and order (`computerChoices` in `lib/node-asks.ts`): "Allow in this folder from now on", "Only this mission", "Just once"; for the agent's own calls Ensemble's own answers ("Allow", "Allow for this run", "Allow once"). Each sends `POST /api/decisions/:id/decide` `{decision: "allow", scope: "once", reason: <option>}`; **Don't allow** sends `{decision: "deny", scope: "once"}`.
- **A node's card** (`GET /api/node/approvals`). One with two answers (held writes, a post, work on your computer, a new node or crew, a node for a crew, a plan's decision, sharing with a room) is answered here in one press, in Ensemble Node's words (`nodeCardWords`, `answeredInPlace` in `lib/node-asks.ts`), with `POST /api/node/approvals/:id` `{decision: "approve" | "discard"}`. A secret is answered here too: its value is sealed in this browser for the card's computer and sent once (`SecretForm`, `lib/node-secret.ts`, `POST /api/node/secrets/:messageId`; [35 §8.7.2](35_ENSEMBLE_NODE.md#872-encrypted-in-the-browser-end-to-end)), or declined; while its computer saves a value sent from elsewhere it says so and offers nothing, and a save stuck for more than 30 seconds (`savingAt`) is offered again, as in the Node chat. Any other (the node's own sign-in, a command as administrator, the node's own captures, a request from a room, a request it drafted for you) shows its title and **Open in chat**.
- **A run's sign-in or captures** keep their own card, named by the session's agent: answer, discard or open in Node; a sign-in card may be a human check, or ask for the site's code.

**Open in chat** opens the card in its chat in the Nodes tab, or on Node's site where the Hub has no tab (`NodeLink`). An answer here leaves the chat's card answered, and one given in the chat, on a phone or in the CLI removes the ask here at once: the live stream's `decision` reads the requests again and `approval` the node cards (`INVALIDATES` in `components/live.tsx`). A card no longer waiting (409: answered elsewhere, or its asker left) stays gone with the server's reason, and the list is read again; one whose action failed comes back with its error and a notice. After an answer, focus moves to the card that takes its place (`useKeepFocus`), and each **Open in chat** is named by its card.

A run's request names the agent, folder and computer, with "via @node" and a link to the run in Node (`SessionLine` in `components/needs-me/editor-decisions.tsx`). A role's ask of a team says who asks, "Reviewer asks" or "Builder wants to run a command" (`askLabel` in `lib/code-team.ts`), and links its lead's thread, where the team's asks are answered, in place of the task (`AskHead`; `origin.role` and `origin.lead` from `sessionOrigins` in `src/node/needs-me.ts`); its alert opens the lead's thread too ([16 §9](16_CODE_TAB.md#see-your-team-work)). A reply typed in the Node chat answers a session's request and removes it here too ([35 §8.6](35_ENSEMBLE_NODE.md#86-cards-in-the-chat)).

The sidebar badge (`GET /api/shell`) counts the rows listed that you can answer: the list and the count read the same rows (`hubDecisionRows` in `src/node/needs-me.ts`, up to 500, oldest first, every ask from the moment it is asked), and the page shows them 50 at a time. A request only someone else can answer (a run on another member's computer) is listed with who can answer it and not counted. Ensemble Node's cards and a node's questions about your computer are listed and counted in your own space only. The list follows the live stream and reads again every 30 seconds and when the window regains focus: a request answered elsewhere (Node, the CLI, a phone), or whose time ran out, leaves without a reload (`usePendingDecisions` drops a question at its deadline; the scheduler closes it and tells the open pages).

Cards say what is asked in words: the tool as a plain verb ("wants to run a command", "create pull request in GitHub"; `toolVerb` in `lib/needs-me.ts`), a command as itself, any other input as labelled lines, a value nested deeper as compact JSON so nothing it would write is hidden (an MCP tool's request is titled in words too, "Create pull request in GitHub", `mcpTitle` in `src/lib/decisions.ts`), and an editor's time left as a short line under the title ("23 h left", read once a minute). Every field has a label. An answer is sent once: the card leaves at once and further presses are ignored; a request answered or closed elsewhere meanwhile (409) stays gone with the server's one line, and any other failure brings the card back with its error. "Allow for this session" shows only when the tool said which session asked.

Cards keep the exact options and pending payloads. Device permissions can require confirmation on that computer. In shared spaces others may see run progress, but only the person running the job may answer. Recovery and authority: [05](05_MODULE_TASK_ORCHESTRATOR.md), [29](29_SHARING.md).

It is one queue, without overview counters or filter tabs. Empty sections are omitted; a fully empty queue shows All caught up. Failed queries keep an explicit retry, which reloads every part; a node request list that fails shows it too (only no Node here, 403 or 404, reads as empty).

Waiting tasks come from `GET /api/tasks?needsMe=true` (`lib/needs-me.ts` in hub-api): undismissed blocked tasks. An awaiting-approval status set through an editor or MCP is not itself an approval request; real permissions appear only as their actionable approval or question cards. The tile's **Remove from Needs me** action leaves the board task and its status alone, saves its `updatedAt` in the space's `desk.needs-me.dismissed.<taskId>` preference, and offers Undo, which brings back the bell's notice about the task too (`restoreNeedsNotice`). It stays removed across reloads until the task changes; the bell uses the same filter. Deleted runs and completed/deleted tasks leave the queue. Blocked tasks from failed attempts can be removed after handling the failure elsewhere.

A run's tool requests close when its job is gone or ended. The sidebar badge, Today's "need you", the Agents at work tile, the bell's Needs me tab and the weekly recap show one count of everything here, waiting tasks included (`needsMeCounts` in `src/node/needs-me.ts`, `needsMe` in `/api/shell`, read with `needsMeCount` in the Hub's `lib/needs-me.ts`).

#### When an ask reaches Needs me

An ask always shows in its chat until it is answered, and is listed and counted here from the moment it is asked, wherever the person is (`placeAsk` in `src/workspace/ask-timers.ts`; the live stream says `held` or `pending`, and an open Needs me reads its list again at once). Only its urgent alert may wait. One a Code tab thread asks while the person has that thread open (for a role's thread of a team, or its lead's thread, which shows its roles' asks: `watchingAsk`), or has the Agents tab (`/code`) in front of them, alerts after 1 minute (`holdUntil`, `ASK_HOLD_MS`). A folder's editor window holds only the alerts of the thread it shows. An Ensemble Node ask (a node's computer-tool question, a run's question, or any other card for the owner alone) holds its alert the same minute while the person has the Node room where its card is open (`POST /api/node/rooms/:id/watch`, [35 §8.6](35_ENSEMBLE_NODE.md#86-cards-in-the-chat)). Still unanswered then, it alerts, whether or not the person is still there; any other ask alerts at once. When the person leaves (the thread or the Node room is no longer open on any of their screens, each screen marking its own with `client`, or the last browser tab on the Agents tab goes), each ask still held for them alerts 5 seconds later (`leftAskPlace`, `LEFT_GRACE_MS`), unless they are still where it shows. An ask answered while held never alerts: its timer stops. Answered anywhere (here, its chat, Node, the phone), it leaves every list and its card in the chat says so, live. The same rule holds for Agents' threads and Ensemble Node's chats. The scheduler's minute sweep (`sweepAskTimers`) catches a hold or deadline the per-ask timer missed after a restart.

#### When nobody answers a question

A question of the agent's with options (its own question tools, not a permission, a sign-in or Ensemble's own question) gets a deadline once it alerts you (at once, or when its alert's hold ends): Settings › Agents › Autonomy › **When nobody answers a decision** (`orchestration.decisionWaitMinutes`: 15 min to 24 hours, 1 hour by default, or Always wait), and at the latest 2 minutes before the card expires (`decideAt`, `DECIDE_BEFORE_EXPIRY_MS`). A question that amounts to consent never gets one and waits like a permission (`decidable`, `consentRefusal` in `src/lib/question-topics.ts`): one about permissions, access or roles (write or owner access, grant, invite), widening the scope, secrets or security (rotating or revoking keys, turning off tests, checks or hooks), cost or money (a plan, Stripe, anything to confirm), something destructive (delete, drop, overwrite, reset, force, clean up, empty, prune, squash, rebase, rewrite history, `terraform apply` and the like), the live site (a deploy or release, production, going live, branch protection), or something that leaves the computer (push, commit, publish, sign in, install, upload, send an email or a message, notify, post to a channel); the list is wider than a node's on purpose, since a wrong wait only costs time; and one a computer marks for confirmation (`confirm`) or as answered only on itself (tier `high_risk` or `run_branch_push`). The card says when ("Ensemble picks the recommended option in 45 min if nobody answers", "Ensemble leaves it to the agent in …", or for a form "Ensemble cancels the form in …"; `askTimerNote` in `lib/needs-me.ts`).

At the deadline Ensemble reads the setting again (`currentDeadline`): Always wait clears the deadline, and a longer wait moves it to that wait from when the question alerted you; a shorter wait keeps the time the card shows. Changing the setting re-times the questions already waiting at once by the same rule (`retimeAsks`, from `PATCH /api/settings`); a question asked under Always wait keeps waiting. Nobody answered by then: Ensemble answers it through `applyAnswer` with scope `auto` (`autoDecide`), which also refuses a question marked for confirmation or answered only on its computer. It picks the recommended option when the agent itself marked it (`recommendedByAgent`: `ask_person`/`ask_user`'s `recommended`, or an option labelled "(Recommended)"); when the recommendation was only Ensemble's fallback, the first option, or a computer did not say, it answers with no option and the agent chooses, as when a card expires; a form is cancelled. The agent is told in one line that nobody answered in time and that the pick is its own recommendation, not the person's approval, to list in its summary (`autoPickNote`): `ask_user`'s result `note`, Claude Code's hook `additionalContext`, `ask_person`'s reply and Cursor's question reason (Codex's question answer carries no words). The run records it with its decisions (`ctx.decisions`, `by: "timer"`, and a `decision` event), and its summary lists it under "Questions nobody answered in time (not your answers)". A paired computer reads that answer as a one-time answer with `auto: true` (`deviceDecision` in `src/lib/decisions.ts`) and applies it as Ensemble's own (`judgeAnswer`, `followAnswer`), so its agent hears the same; an older computer applies it as any answer. Someone who answers a moment too late is told what was picked ("Ensemble already answered: exports (the agent's recommendation)."; `closedRefusal`). Permissions always wait; Run unattended answers its questions at once as before. The same timer answers the questions of Ensemble Node's runs, under the same setting: their card in the Node chat then says Ensemble picked the agent's recommendation, or left the choice to the agent (`answeredBy: "ensemble"`), and a plan step's question that the plan's lead has first gets its deadline only once the lead leaves it to you ([35 §8.6](35_ENSEMBLE_NODE.md#86-cards-in-the-chat)). Questions from nodes about sharing, their computer tools, sign-ins and other permissions always wait.

#### Decided for you

Each answered question is kept on its row (`autoDecidedAt`, `autoChoice`, ledger `decision.auto`) and listed under **Decided for you** (`components/needs-me/decided-for-you.tsx`, `GET /api/decisions?status=auto`, the last 7 days): the question, every option with the agent's recommendation marked, what was picked and when (or that it was left to the agent, or the form cancelled), a link to the thread, run or task (for an Ensemble Node run, its card in the Node chat, *Open in the Node chat*), and Dismiss (`POST /api/decisions/:id/dismiss`, `autoDismissedAt`). The link goes only to a screen the person has: a Node run's card when Node has a site, the thread with Code on, the run with Runs on, else the task, else none. Nothing there waits on the person, so it is not counted and shows under All caught up too. While it holds a question answered after this browser last showed the section, Needs me in the sidebar has a dot where its count would be (`decidedForYouAt` in `GET /api/shell`, `decidedUnread` in `lib/needs-me.ts`); showing the section clears it.

### 3.4 Runs (Agent Timeline / Trace)

Runs combines the live workboard (`components/runs/run-queue.tsx`) with recent run history below it. A code run's sheet shows the checkout's folder name, with its path in the tooltip where the person may see it; fresh own-checkout folders use the task-named slug in [06 §2](06_MODULE_WORKSPACE_AND_SURFACES.md#2-context-and-preparation).

Run details group the coding agent, requested model and thinking setting into compact metadata. A distinct reported model or thinking level appears separately only where the run both asked for one and the agent reported one; a coding agent's model is only what it reported, never the one it was asked for or a step's copy of it. A cloud run names its cloud and status, and when the model picked in Ensemble was not offered there. **Usage** groups dollars (*Reported cost* when the agent gave the figure, *Estimated cost* from list prices), Ensemble credits, tokens, who the run is billed to and vendor plan changes with their own units; a plan change that other runs of the same agent overlapped says how many. Missing readings say **Not reported**, and a reading of zero tokens shows as zero (`components/runs/run-preview.tsx`).

`GET /api/runs/:id` keeps every older field of `job` and adds:

| Field | What it holds |
| --- | --- |
| `requested` | What the run asked its agent for: `model` (null for the agent's own default), `effort`, `context`, `fast`. |
| `reported` | What the agent itself reported it ran with: `model`, `effort`, `context`, `contextTokens`, `fast`; null for anything it did not report. `modelUsed` is `reported.model` for a coding agent. |
| `cloud` | A run in an agent's own cloud: `agent`, `name`, `status` (null before its computer read any state), `url`, `repo`, `branch`, `pullRequest`, the `model` the vendor took and the `modelSkipped` it did not offer; null otherwise. |
| `usage` | `tokensIn` and `tokensOut` (null when nothing reported them, never 0 for no reading), `tokensFrom` (`agent`, `model` or null), `billing` (`plan`, `api`, `ensemble`, `local` or `unknown`; `billingOf` in `lib/pricing.ts`) and `costFrom` (`agent`, `estimate` or null). |
| `planUsage.otherRuns` | The space's other runs of the same agent between the two plan readings, which the change includes. |

In the list, `tokens` is null when nothing reported them.

The board (`GET /api/workspace?live=1`, live jobs only) has one summary line, slots in use of the Task limits setting (running and waiting jobs each hold one) and *Local only* when every code job keeps its changes on the computer; a card names its git limit only when it may commit or push. Lanes stack in the order Needs you, Working now, Up next below 1280 pixels (two to a row from 1024) and sit Up next, Working now, Needs you from 1280. A board with nothing on it is one line, *Nothing running or queued*.

- **Needs you** lists waiting jobs with what each asks (its permission request, in full on two lines). Rows of the `Approval` table are not listed, as Needs me does not list them ([3.3](#33-needs-me)). Each card has **Answer** (Needs me) and **Trace** (`/runs?run=<id>`).
- **Working now** cards show the state's own label (*Waiting for Office Linux* when the computer is offline) and **Trace**.
- **Up next** shows three cards, then *Show N more*; each says briefly what it waits for (`waitingBrief`, the whole sentence in its tooltip), and **Cancel queued (N)** (`POST /api/agent/cancel-queued`) asks first, then cancels the person's own queued tasks alone (N counts only those; a task queued on someone else's computer is theirs).
- A card's title is its button (it opens the task); Stop sits beside it and a refused stop says why.

**Stop everything** is the top bar's control: it asks first, naming how many tasks stop, is off when nothing runs or waits, and reads **Resume** while paused. The board polls every 5 s while work is live and every 30 s otherwise; live updates, approvals and questions refresh it at once.

Run history pages by 10, then 25 at a time (`GET /api/runs?take=&skip=`); each row shows when the run started, its cost as Metrics counts it (dollars only for usage billed to an API key, or the agent's own figure for an agent whose billing Ensemble cannot tell; credits only for a provider that counts them: `shownCost` in `lib/pricing.ts`), **Run again** on the task's newest job once it stopped (`canRetry`), **Open task** (the task's peek, as in the sheet) and Delete. Delete is the space owner's: it is shown on touch screens, offers Undo (`POST /api/runs/:id/restore`), and is refused for a run still going (its job is live, or, with no job, it has not ended and started less than a day ago; `deletable`, 409 from `DELETE /api/runs/:id`). An `Approval` row does not hold a run: nothing answers it. A team's steps sit under the lead's turn that handed them out, on a guide line in the order they started (`parentRunId`, `nestRuns` in `lib/run-status.ts`); a lead's turn says *Team*, and a step whose lead's turn is not loaded yet is a row of its own ([06 With a team](06_MODULE_WORKSPACE_AND_SURFACES.md#with-a-team)).

Run sheets show Results, Files and Traces, with resize/fullscreen, **Run again** when the row offers it, and the same cost. A coding agent's run on the person's AI plan also shows *Plan usage*: what it used of each of the plan's windows ("5-hour 6% · Weekly 2%"; [30 §8.1](30_ENGINES.md#81-your-plans-usage)). Their facts and trace rows size to the sheet's own width (container queries), not the screen's. They keep model, tool and thinking events and changed-file metadata; past output is not editable. Feedback is a tag or a separately linked follow-up job using the saved execution choices.

Tool input and output use a readable JSON view (`lib/run-trace.ts`, `components/runs/run-preview.tsx`): string fields retain real newlines, content envelopes expose their text, and other fields remain visible. Raw toggles show the exact stored text; Copy copies that raw text.

Incomplete content envelopes show recoverable text with an explicit warning; unrecognized malformed JSON stays unchanged. A tool result repeated in the step's output is shown only once, while distinct assistant commentary stays under Said.

### 3.5 Context

Context tabs depend on profession. Engineer defaults are Overview, People, Projects, Repos and Graph; other profiles get their own records. Optional tabs can be added or hidden. On Overview (`components/desk/context-lens.tsx`), People lists each person with role, open tasks and last contact; Projects shows active projects first with a done/total bar (`/api/widgets/feed`), counts every project the Projects tab lists (`projectTotal`) and opens the project peek; Artifacts opens each item from a connected app at its source in a new tab, and one with no source address is text. A link with any `?view=` (the old widgets, board, grid, list, graph and desk views) or to a `preferences`, `sources` or `artifacts` tab is redirected to Context itself, on the same tab when Context has it (`lib/context-href.ts`, in `middleware.ts` and, in the packaged UI, `app/(hub)/context/screen.tsx`). A link to a tab Context does not show opens Overview and never adds the tab; Add a tab lists only the saved tabs. A link's people (`who=`, ids or names in any case) or projects (`ids=`) show as a chip with a clear button, and `repo=` (a repository's id or `owner/name`) opens Repos with that repository marked.

Repos leads with the Repos tile, which lists every repository (Show all). Someone who can edit adds one by its GitHub `owner/name` from the tile's + or its empty state (`POST /api/repos`). The Tests tab holds one Tests tile, the name Today's tile uses.

Empty Overview tiles share a Get started strip and reappear as tiles when they have content. Dismiss the strip with × or restore it from **Add a tab → Show Get started on Overview**. The choice follows your account for that desk in that space. Student Assignments are board tasks; Engineer Mocks are mock services/test doubles. Learning, Hearings and other specialized records stay reachable without a Today tile. On a phone, Graph starts with a searchable connection list. **Show graph** opens the canvas and **Show list** returns to the list. Data behaviour: [03](03_MODULE_CONTEXT_ENGINE.md).

#### Open a person and their linked work

People cards (`components/context/people.tsx`) edit role, team and **To you** (the person's relationship to you, which agents read; empty, "Add how they relate to you" shows on hover or focus, and always on a touch screen), show each project in a neutral row with its role on a separate line and long text wrapping, and **Open** a person panel in the side peek (`components/context/person-panel.tsx`, `?peek=<id>&kind=person`; `/context?person=<id>` opens it too): the same fields, then everything that links to them from `GET /api/context/item` (projects with roles, open tasks, work you wait on them for, meetings, work done together, files, pages that mention them), each list paged with Show more (`components/context/item-relations.tsx`). A project's People property lists members with their role on the project, edited in place (`PATCH /api/projects/:id` with `people: [{ id, role }]`); its picker offers saved people only, not names seen in meetings.

Removing a person or project is in the card's labelled ⋯ menu (`components/context/card-menu.tsx`). The toast offers Undo: `DELETE /api/people/:id` and `DELETE /api/projects/:id` return the `undoEntryId`, and undoing brings the record back and lets sync find it again ([03](03_MODULE_CONTEXT_ENGINE.md)).

#### Create and edit a project

Projects open the same `components/project/project-page.tsx` in a side peek or at `/projects/[id]`: page-style title and one-line summary (`PageTitleField`, `HumanDescription`), properties (status, people, repositories, linked sources), app items, then the project's page and its linked work.

**New project** creates an untitled project at once (`POST /api/projects` with no name gives "Untitled project") and opens it with the name focused, like a new page; names may repeat.

The page body is the block editor (`components/project/project-body.tsx`), saved in order 600 ms after typing stops as `content` through `PATCH /api/projects/:id`; its Markdown is kept in `notes` for search and the assistant. Notes kept as plain text before the project had a page (an agent's `hub_create_project`, an import) open as its page: Markdown or equations as blocks, other text (LaTeX included) one paragraph per line (`notesDocument` in `packages/shared-types/src/page-notes.ts`). Task pages never written (hub-api `notesDoc`) and meeting notes open the same way; the stored notes change only when the page is edited. Notes sent without a page (`hub_update_project` sends only `notes`) rebuild the page from them (`meetingNotesFields` in `routes/context.ts`), so an agent's rewrite shows. A body that was saved as Markdown source in plain paragraphs (one per line, as the editor once opened such notes) is repaired by `markdownParagraphsDocument` (`packages/shared-types/src/page-repair.ts`): it qualifies only when every block is an unformatted paragraph and the lines are clearly Markdown (a table with its header rule, a closed fence, or at least three heading, list, table or fence lines of two kinds or more, so a line or two typed with a leading "- " or "#" stays), and it is rebuilt with table rows, list items and fenced lines kept together (empty paragraphs between table rows skipped), never as LaTeX. Notes with blank lines between table rows (such a body written back as Markdown) still open as tables. A project page or meeting notes that can be edited open repaired and save once; a task page or page is rewritten when someone who may edit opens it and it is not open live (`repairMarkdownPage` in `pages/store.ts`, from the collab join), keeping the version before in its history (a forced checkpoint) and undoable. View-only copies (shares, public links, Trash) show the repaired blocks without saving; a shared meeting shows the Markdown they hold (`markdownParagraphsText`). Anything that does not qualify stays as stored.

Below it, `components/project/linked-work.tsx` lists Tasks, Deliverables and Meeting notes: each adds a new one in place (Enter adds and keeps the row open), Tasks and Meeting notes also link existing ones from a search picker, and a row's × takes it off the project. Deliverables tick complete in place. Meeting notes made there open in Meeting notes, which can also choose a project from its header.

Context → Graph fills the space below the Context tabs. **Find in graph** locates records, **Filters** shows or hides node types, and **Options** can focus the graph around a person or project. Select a node to inspect its links. Zoom, fit and full screen are available on the canvas (`components/context/graph.tsx`).

### 3.6 Skills

`/skills` (`app/(hub)/skills/page.tsx`) has three tabs under the header, in the address: **Learned** (`?tab=` absent), **Library** (`?tab=library`) and **Roles** (`?tab=roles`, shown once roles are built: `components/skills/roles/roles-tab.tsx`). Each tab shows its count, keeps the item it had open (`?skill=` or `?role=`) and puts its main action in the header: *New skill*, *Add skills*, *New role*. One search box is kept across tabs; lists read skills without their texts and the open skill reads its own ([04 §9.5](04_MODULE_SKILL_FORGE.md#95-on-the-skills-page)). A link with only `?skill=` opens the tab its skill is on. On screens 1024 px and wider the list sits beside the open item and the first one opens by itself; below that the list and the item are two steps, with *All skills* to go back (`components/skills/skills-page.tsx`: `SplitView`, `useOpenFirst`).

**Learned** (`learned-tab.tsx`, `learned-skills.tsx`) edits each personal instruction body, its enablement and retained versions. A skill's delete button appears on hover or keyboard focus, and stays visible on touch devices. It moves the skill to Trash at once, without confirmation, with Undo in the notice; deleting the selected skill opens the next one. The page has no learning teaser. Morning brief instructions are edited on Routines (§3.10a).

**Library** lists skills added from GitHub, skills.sh, a link or a file, grouped by source (the repositories with most skills first, then links, then files). A card says *Update available*, *Edited*, *Run by hand* or *Off* when that applies. The open skill shows its name and description from `SKILL.md`, the source line (repository, commit, licence with an ⓘ, files and scripts, when it was fetched, a link to the source), its text in Edit (the whole `SKILL.md`, saved like Learned's) or Preview, its files by kind (reference files and scripts, each linked on GitHub at that commit), version history and *Remove from library*, which moves it to Trash with Undo in the notice, naming the roles that use it (`components/skills/library-detail.tsx`). When the Library opens, the browser checks each GitHub source at most once a day per skill (one commit lookup per repository, the tree only when it moved; *Check for updates* on the count line checks now, at most once a minute per repository) and saves a newer version on the skill as each repository answers, so leaving the Library keeps what was found and a repository checked in the last hour is not asked again on opening; nothing is applied by itself (`update-check.ts`). *Review update* reads the new text from GitHub, shows a line diff of `SKILL.md` with the flags on added lines, and warns when the skill was edited; *Update* replaces the text and keeps the old one in history (`update-review.tsx`).

**Add skills** (`components/skills/add-skills-dialog.tsx`, also `?add=<link>`, read at once only for a GitHub or skills.sh link) has one field: words search the curated catalog (category chips, most installed first, *Added* on those in the Library); a GitHub or skills.sh link, `owner/repo` or an `npx skills add` command is read from GitHub in the browser. A source with several skills opens a pick list (those already in the Library apart, too-long ones disabled, names in use numbered); one skill opens its preview: what it asks of an agent (commands, web addresses, keys, skipped confirmations, each with its lines), its rendered text, its facts and files. *Add to library* turns it on; the dialog stays open with the result. A dropped `SKILL.md` previews too. Private repositories, rate limits and sites that block the browser say so in one line, with the CLI command to copy. Details: [04](04_MODULE_SKILL_FORGE.md).

**Roles tab** (`?tab=roles`, `?role=<id>`; `components/skills/roles/`). The list shows each agent role with its one line, *Always* when the lead never does that kind of work itself, where it runs (agent · model, *Same as the lead*, or *Leads the team* for the Orchestrator's role) and its skill count; search reads names, one lines, instructions and skill names. **New role** in the header offers *Blank role* first (named "New role", its name selected to type over), then the eleven templates, each marked *Added* once a role was made from it. The editor (`role-editor.tsx`) saves the name and *What it does* on blur or Enter (Escape puts them back), and the rest at once: skills as chips (*Learned* and *Off* where they apply) with *Add skill* over the Library, Learned skills and the catalog; *Runs on* with the agent picker (*Same as the lead* first, the agents of every paired computer, one on only some of them saying where) and thinking; *Hand-off* (Prefer or Always) and *Can change files*; and *Instructions*, which save 900 ms after typing stops (waiting typing is saved when another role opens or the page closes) and can *Start from the template text*. The lead's role has no Hand-off or file switch; its *Runs on* starts at *The thread's agent* (what is picked where you write), and an agent picked there is what new team threads and team assignments left to Auto lead on ([04 §8](04_MODULE_SKILL_FORGE.md#8-roles)); the list then says *Leads on* that agent and model. *Duplicate* makes "Reviewer copy"; *Delete* moves it to Trash with Undo in the notice. A role made from a template gets the template's skills already in the Library at once; the others are read from GitHub by the browser, added to the Library and join the role, each chip waiting with a spinner, and one that fails stays with *Retry*. With no roles the tab offers *Blank role* and the eleven templates as cards. Below 1024 px the list and the editor are two steps, with *All roles* back.

### 3.7 Code

Code opens a review or folder with changed-file diff, editor and Source control. On the hosted app ordinary users work on their paired computer. The terminal is for the person only (their signed-in browser session), and is not an assistant tool. Above the foot of the Agents sidebar, each AI plan on that computer shows its usage and resets in one line, opening every window ([30 §8.1](30_ENGINES.md#81-your-plans-usage)). Details: [16](16_CODE_TAB.md).

### 3.8 Metrics

Metrics shows calls routed through Ensemble: token totals, an activity chart, usage by model and purpose, and expandable recent calls. *Your AI plans* above them shows each of the person's AI plans as a card: each window's use, when it resets and how much went through Ensemble, with Refresh; the provider filter shows one plan, and a provider that is not a plan hides the card ([30 §8.1](30_ENGINES.md#81-your-plans-usage)). The provider filter and 14/30/90-day period apply to every aggregate; the provider selector keeps its value when a period has no calls for it. Missing token counts and prices are stated, and such calls still appear.

Models you used and Where your usage went each show the five entries with the most calls. Each has its own Show all / Show fewer toggle; zero-call purposes are omitted. Expanding one list does not expand the other.

The credits card covers the UTC calendar month and shows credits used before a usage erasure. Reading the summary repairs usage left by an earlier Everything deletion, keeping known charges and later work (`repairErasedUsage`). No time-saved estimate is shown. See [07](07_MODULE_GOVERNANCE_AUDIT_METRICS.md), [33](33_INCLUDED_AI.md).

### 3.9 Settings

Open **Settings**, then choose a tab or use Search settings to find a control. Each tab has its own address (`?tab=…`, `components/settings/url-state.ts`). The nav (`components/settings/settings-nav.tsx`, sticky beside the cards on a wide screen, a scrolling row on a narrow one) has three parts:

- **Search settings**: a few words list matching rows with where they are and the settings map's line on what they do (`components/settings/settings-search.ts`); ↑↓ choose, Enter opens the tab, scrolls to the row and gives it a short glow (`flashSetting` in `components/settings/navigation.ts`). Sections the page would not draw now are left out (`requires`: This computer outside the desktop app, Watching for you without a watcher, Imports without one, Brief before a meeting while meeting automations are off). On a phone it opens from the search button in place of the tab row.
- **Tabs** in three groups, in this order: Personal (Account, Appearance, Notifications, Shortcuts, Handwriting), AI (Assistant, Agents, Nodes), Workspace (Connections, Spaces, Sharing, Data). Nodes is offered only where the Nodes surface is available, Handwriting only in a space with the `drawings` module on a device that shows drawing tools. Arrow keys, Home and End move between them; each is a real link.
- **On this page** (`SettingsOutline`): the open tab's cards, read from the page, with the one in view marked; a click scrolls to it, and a card near the end that cannot rise to the top glows instead. Every jump in Settings (this rail, its search, Search and jump, a link with an anchor) moves Settings' own scroller only (`scrollSettingIntoView` in `components/settings/navigation.ts`): `scrollIntoView` also scrolls the frames around it once the scroller is at its end, and those cannot be scrolled back by hand. Those frames, and the app's outer frame, are `.frame-clip` (`overflow: clip`), so nothing can scroll them. A slim rail of its own on the right (`.settings-rail` in `app/globals.css`), sticky and scrolling apart from the page, in windows 1360 px and wider; narrower windows and phones leave it out.

Every control has a jump anchor (`#jump-<section>-<label>`, `components/settings/navigation.ts`), used by search, Search and jump and the assistant's links. A link with a `?tab=` written before a section moved still lands: a jump anchor names one control, so it wins over the tab, and old section hashes (`#quiet`, `#autonomy`, `#orchestration`, `#terminal`, `#failed`) open the tab that holds them now.

Renamed jump ids keep working as aliases.

| Tab | Cards |
| --- | --- |
| Account | Account (profile, "Let Ensemble's AI read and learn my handwriting" where drawing is on, whose off deletes what was read and the handwriting taught (asking first when some is taught), password, linked login methods, export), Avatar, Time zone and email, Features (owner), This computer (desktop app), About Ensemble |
| Appearance | Theme (mode, color theme, doodle, accent), Window (the desktop app's zoom, 50% to 200%: −, the level, +, Reset; only in an app that can zoom, [DESKTOP §3.1](DESKTOP.md#31-shell-and-webview)), Text (size, app font), Layout and motion (auto-collapse sidebar, Pages panel side, Ensemble's right-click menu, reduce motion), This device (with the `drawings` module: Pen and drawing tools on this device, kept in this browser only, [stylus build](stylus-drawing-build.md#drawing-tools-on-this-device)), Reset appearance |
| Notifications | Notifications on this device (one switch; Send a test once on), Quiet hours, Nudges (agent work waiting for review, work gone quiet; Untouched for is disabled while its switch is off), Routines. The Quick capture shortcut is on the Shortcuts tab with the others |
| Shortcuts | Key bindings by group, with change, conflict checks and reset |
| Handwriting | Teach my handwriting (`components/handwriting/`, `drawings` module), and How you draw diagrams (`diagram-habits.tsx`: layout, edges, labels, each the person's once set, saved at once, and until then what was learned from diagrams they made ("Learned: …") or "As each diagram says"; a line under them says when learning last read their diagrams, what it changed and the block shapes they draw most; what `hub_draw_like_me` uses; handwritten labels mean Ensemble offers to add a diagram's notes in the person's hand after drawing it): a preview that writes a sentence (or the person's own words) in the taught hand, the account's "Let Ensemble's AI read and learn my handwriting" switch (needed to save, and it waits while a save is on its way; turning it off asks first and deletes the handwriting, and letters written but not saved), a pen tray (pen, eraser, width, colour, undo, redo; width and colour fold into one popover on a narrow tray; a Mouse or Finger switch), and boxes for small letters, capitals, numbers and punctuation, and eight common words, each a bounded ink frame with guide lines. Pen first on a tablet (the primary pointer decides): a pen writes and a finger scrolls. Save (waits for the switch), Discard and Delete my handwriting; a save keeps word samples the page does not teach. Under the switch, Learn from my notes: what is sent and from where, then a pass running now, the coming one, why the last could not read anything, or the last that learned (its date, the habits and words); and Learn now, which runs in the background (disabled with unsaved boxes, the switch off, or a pass running). Words learned from notes are not drawn in the boxes; a save keeps them while their box is empty. The profile is the account's own in every space ([stylus build D6](stylus-drawing-build.md#d6-ai-reading-drawings-and-drawing-like-the-person)) |
| Assistant | The assistant (Change approval, Default chat model, the Ask Ensemble model for `@ensemble` in pages, tasks and deliverables (its sessions on an AI plan: [41 §5](41_AGENT_SESSIONS.md#5-assistant-chats-on-an-ai-plan)), what it may change), Models (subscriptions, included credits, API keys, the model and thinking for each tier, and for a tier on Codex, GitHub Copilot, Cursor or Claude Code whether its tasks run in that agent's cloud: [43](43_CLOUD_RUNS.md)), **Automations** (`components/settings/automations.tsx`: a switch and model tier for meeting tasks, meeting prep with its lead time, file summaries and skill learning; [03 §4.2](03_MODULE_CONTEXT_ENGINE.md#42-extraction-and-proposals)), Watching for you (while there is something), Prompts |
| Agents | Autonomy, Run profiles (Agent queue on), Task limits, Sandbox and access (Sandbox by default is a Beta, off; [24 §1](24_DESKTOP_SANDBOXING.md#1-the-os-sandbox-is-in-beta)), Agent sessions, Terminal and commits (Code on; owner) |
| Nodes | Node's existing appearance, chat background and quiet mode, computers and browsing, request visibility, and links to sessions, connected apps, invites and search. `/settings?tab=nodes` uses Node's own settings components without its chat sidebar; light or dark follows the Hub. Per-node profile, model, permissions, captures and memory remain in the node's pane |
| Connections | Connector catalog, Tools for agents (`#tools`: each connection's tools, read only; [Context Bridge §5.5](CONTEXT_BRIDGE.md#55-choosing-which-apps-an-agent-may-use)), Calendars on Today (`#calendars`, `components/calendar/calendar-links.tsx`: Sync calendars, Add calendar by URL (ICS), rename and remove links, each link's last sync, event count and error), Editors & agents (with *Let editors find my skills*, `settings.skills.findInEditors`, on by default: editors find and load the space's skills with `ensemble_find_skill`; off, no editor tool lists, reads or searches them, [Context Bridge §5.6](CONTEXT_BRIDGE.md#56-finding-the-owners-skills)), Connected computers (`components/settings/devices.tsx`; on a Mac whose Cua Driver also runs on its own, a line with the computer's note in its ⓘ, [25 §11.9](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md#119-macos-setup-and-permissions)), Sync people, Updates needing attention, Imports (once there is one). A guest in a shared space sees only their own Connected computers here: the apps and editor tokens are the owner's |
| Spaces / Sharing | Owned spaces, settings copy/sync (each asks first, naming the spaces whose settings and model keys it replaces; not shown to a guest); contacts, spaces and items you share, public links, shared with you, limits (typed limits wait for Save) |
| Data | Download this space, Data retention, Completed and Trash (each opens its page), and one Danger zone: scoped data erasure and hosted account deletion. Erasure starts with no scope chosen and needs a typed scope phrase and final confirmation; account deletion needs DELETE and password or recent sign-in. Credit consumption is kept, and said only where included models are offered |

Rows follow the Settings rules in `AGENTS.md`. Revoking a computer or a personal token, unpairing this computer, leaving a shared space, turning off a public link and resetting every shortcut each ask first.

Subcontrols depend on profile, local/hosted mode and permissions. `GET /api/settings` returns `settings` and their private `scope`. `PATCH /api/settings` takes partial patches with `_base`, the copy the person edited. Under the account lock, unchanged leaves are omitted and changes to different keys merge.

If another place changed the same key differently, it returns 409 `SAVE_CONFLICT` with the saved value and this place's value. The dialog asks which to save; its retry uses the returned current copy, so a further clash asks again.

Settings saves run in order and an unsaved draft stays in this tab, scoped to its settings owner (`components/save-conflict-host.tsx`, `app/(hub)/settings/page.tsx`, `lib/settings.ts`). Forms that wait for Save (profile, password, Sharing › Limits) register in `components/settings/unsaved.ts`; a tab switch, a link out of Settings or closing the page then asks before discarding them. Stored settings are read field by field (`parseStoredSettings`, `apps/hub-api/src/lib/settings-parse.ts`): one field in an old shape falls back to its default alone. Until you choose a confirmation email, the sign-in address shows in its place (`GET /api/settings` only); saves never store it. The branch prefix for agent work is saved when the field is left, and only when git accepts it. `PUT /api/settings/modules` sets allowed modules. Time zone shows this computer's zone, which the Hub keeps as the account's ([Days and time zones](#days-and-time-zones)).

#### Run profiles

Settings → Agents → **Run profiles** (`components/settings/run-profiles.tsx`) edits up to three saved ways to run work. **Runs on** names the computer, and **Where it works** chooses its own checkout or a folder with the Code tab's `FolderPicker`, beside the shared-folder quick list; a folder picked there is shared for runs after a confirmation and follows that computer's *Change code from the web* switch ([25 §4.4](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md#44-web-ui)). Changing the computer clears its folder choice. A profile with an unpaired computer shows that error even while collapsed and offers **Choose computer** there. Folder and offline errors stay visible; summaries include the folder and computer. Assignment, saving and precedence are in [06 §1](06_MODULE_WORKSPACE_AND_SURFACES.md#1-assigning). For Codex, GitHub Copilot, Cursor and Claude Code, **Runs in** chooses the computer or the agent's own cloud, which hides the computer's run settings.

Settings → Agents → **Your agents' clouds** (`components/settings/cloud-runs.tsx`) lists Codex cloud, Copilot cloud, Cursor cloud and Claude Code cloud: which computer can start a run there now or what to set up first, the account, the agent's usage windows and the cloud's own allowance (Copilot's Actions minutes, Cursor's on-demand spend, when the vendor reports them), the runs Ensemble started there in the last 24 hours, and **Open**, **Check again** or **Set up** ([43](43_CLOUD_RUNS.md)).

#### Choose a background pattern

**Doodle** (`components/settings/doodle-picker.tsx`, `appearance.doodle`): a faint pattern behind the work area (`[data-theme-canvas]`, the main column). *Theme's own* keeps the color theme's artwork (Lagoon, Juniper, Blueprint; none for the others), *Plain* has none, and twelve more are seamless 480 px tiles in `public/doodles/` (Constellations, Orbits, Galaxy, Stardust, Ripples, Network, Contours, Waves, Weave, Dot grid, Circuits, Graph paper), built by `apps/hub-web/scripts/doodles.ts` (`--check` fails when a file is out of date).

Each is faint white marks drawn with `background-blend-mode: difference` over the theme's own background, so it reads in every color theme and in light and dark; it stays still while the page scrolls and is not printed. Writing stays on plain paper: a page, task or trashed page (anything marked `data-plain-canvas`) drops the doodle and the theme's artwork, wherever it is opened from.

Views whose writing sits on an opaque card (Meeting notes, Skills) keep the doodle around the card. The boot script sets `data-doodle` before paint.

The assistant can find, read and change **allowlisted** settings after Apply and pick a catalog model/effort; supported appearance changes apply live. Keys, account deletion, sharing, folder trust, sandbox/permission grants and other sensitive controls need the human UI ([34](34_ASSISTANT_ACTIONS.md)).

#### Connector store

`components/connectors` reads `GET /api/connectors/catalog`: operator app configured, the person's connection, products and granted scopes, last sync/error, vendor MCP state/tools.

Turning on a product without enough scope offers reconnect/consent. A vendor MCP server holding the person's data but connected without an account shows "Connected · public data only", still offering sign-in and token; where the vendor names the account the badge reads "Connected as <account>".

Hugging Face offers **Sign in with Hugging Face** and **Paste an access token**, never an anonymous Connect. Login identity and connector grants are separate. Connecting imports nothing; Sync people updates bounded metadata only ([03](03_MODULE_CONTEXT_ENGINE.md), [31](31_CONNECTORS_IN_USE.md)).

Connected apps come first wherever connectors are listed: the store grid (every category and search) and the five-app short list in Settings → Connections (`FEATURED_ORDER`: Google Workspace, Microsoft 365, Notion, Linear, GitHub). "Connected" means signed in, a saved token, or the vendor's MCP server connected; connected custom MCP servers join them at the top of the grid.

Otherwise catalog order holds (`filterEntries`, `featuredEntries`, `storeCards` in `components/connectors/catalog-view.ts`). The API returns catalog order.

The detail page's connect panel has one **Step-by-step guide** disclosure, open by default (`aria-expanded` button; numbered steps, links in a new tab, "Looks like", "Not this", "Permissions" and "More help" notes).

Token, address and own-app ways have written guides in `packages/shared-types/src/connector-guides.ts` (`CONNECTOR_GUIDES`); sign-in gets a short what-to-approve guide (`connectorGuide`).

Guides and field labels use the vendor's name for the credential (Notion internal integration secret, GitHub fine-grained personal access token, Slack user OAuth token, Linear personal API key, Trello API key and token). Trello's **Get a token** opens Trello's authorize page for the typed key. A refused token is shown under the fields.

**In Ensemble** lists only what the code does for that app ([31 §2](31_CONNECTORS_IN_USE.md#2-what-ensemble-does-with-a-connected-app)).

Google detail also shows its productivity use, selected-provider AI processing and Limited Use notice before consent and while connected, with a public privacy/deletion link (`connector-detail.tsx`; [31](31_CONNECTORS_IN_USE.md)).

**Connect your apps** (`components/connect/connect-page.tsx`) also shows the shared MCP URL and OAuth app connections (`oauth-connections.tsx`). The standalone web `/oauth` consent page (`components/mcp-consent.tsx`) is a known public route in `middleware.ts` and `lib/app-routes.ts`; middleware serves it without the unknown-address 404 or an onboarding detour.

Its session-protected API displays the app's name/domains and the signed-in account, requested read/write/app permissions and default owned space. Extra explanations use `InfoTip`. Disconnect ends the app's access and refresh token family; static editor keys remain in their own list. Sign-in and email signup retain the consent return; provider returns are bound to the browser's signed login state.

Protocol and grants: [Context Bridge §4.1](CONTEXT_BRIDGE.md#41-oauth-for-ai-apps).

### 3.10 Files

Files lists uploaded originals and app content the person explicitly saved or imported. Viewers offer supported previews, original download, text/cell editing and page conversion/export. A saved file and its extracted text are distinct from a transient connected-item search result. Caps, formats and edit limits: [32](32_FILES.md).

### 3.10a Routines

Open **Routines** at `/routines` for one list of recurring work. On hosted web with Node, **New routine** opens one form whose **Assigned to** picker offers the Ensemble assistant and the person's nodes. Changing the assignee preserves the draft. Existing routines keep their executor and history; the editor does not convert an assistant routine into a node routine.

The combined view reuses `ensemblework/ensemble-node`'s `components/routines.tsx` in the same persistent frame as Nodes. Assistant routines use `GET/POST /api/routines`, `PATCH/DELETE /api/routines/:id` and `POST /api/routines/:id/run`. Node routines keep their schedule, event or webhook triggers, saved plans, report rooms, notification rules, tokens and run history ([35 §6.5](35_ENSEMBLE_NODE.md#65-routines)), through `/api/node/routines`. There is no second routines tab or node-local routines menu in the embedded interface. Standalone Node keeps its own routines page.

Each assistant run is a turn in its routine's own conversation, with the person's default model, connected apps and write policy (a change that needs their OK waits there for Apply). Its result stays on the routine's card and in the bell; Conversation opens the dock. A node routine reports by its own rule. Errors loading either source are explicit.

The packaged desktop app and servers without Node retain the assistant-only editor in `components/routines/routines-page.tsx`: blank or idea starters, inline edits and a two-step delete. Assistant deletion also deletes its conversation and, on an AI plan, its agent session ([41 §6](41_AGENT_SESSIONS.md#6-deleting-and-cleaning-up)).

The assistant adds, lists and changes its routines itself (`hub_create_routine`, `hub_list_routines`, `hub_update_routine`, playbook `routines`). Settings › Notifications › Routines (`routines.enabled`, on by default) pauses assistant schedules only. Node routines keep their own status, and the shared Routines page stays in navigation wherever Node is offered. At most 50 assistant routines belong to each space's owner.

`e2e/node-surfaces.mjs` exercises both local websites with a mock API, without model calls: Settings docking, the combined list, draft-preserving assignment, both write APIs, refusal/recovery and standalone navigation. Start Hub on :3000 and Node on :3300 with API :4000, then run `node --import tsx e2e/node-surfaces.mjs` from `apps/hub-web`; `CHROME_PATH` names Chromium, `NODE_SURFACE_SHOTS` saves captures outside the repository and `NODE_SURFACE_THEME=light` checks light appearance (dark by default).

#### Edit the morning brief

Each account starts with one **Morning brief**, an ordinary `AssistantRoutine` with the stable `builtInKey: "morning-brief"`. New signups start active, daily at 08:00 in their time zone, from the next local day (`createMorningRoutine`, email and provider signup). The person changes its name, instruction and schedule, pauses it or deletes it here.

Its scheduled runs happen at most once per local day; Run now is explicit. A saved initialization marker prevents reseeding after deletion. The built-in counts toward the 50-routine cap. Instructions accept up to 100,000 characters so saved personal brief bodies remain editable. Every routine uses `assistant.defaultTier`; the form has no model, provider or thinking control.

### 3.11 Weekly recap

`/recap` (`components/recap/recap-view.tsx`) reviews one Monday–Sunday week in the person's time zone. ‹ › and This week move between weeks with `?date=YYYY-MM-DD`; Export copies or downloads the Markdown. A summary sentence written from the numbers (no model call) leads, followed by six figures with their change against last week (during the current week, against the same moment last week): tasks done (by you and by agents), tasks added, agent runs, Active in Ensemble, decisions and pages edited. Each fact is said once: the busiest day under Daily rhythm, agent runs in their figure and Agent work, and the note on active time beside its figure. A finished week reads in the past tense ("None finished", "No screen time that week").

Decisions are those written in meeting notes (read from the notes, not the generated recap) and the answers to approvals and to questions Ensemble's own runs asked ("Approved: …", "Rejected: …", "Answered: …", "Declined: …"), each linking to its task (or run). Permission prompts are tool approvals and are not counted: an editor's (Cursor, Claude Code) and Ensemble Node's computer-tool cards. Waiting on you and "Needs me is clear" count what Needs me holds, by its own rules: open requests you can answer, waiting tasks and Ensemble Node's cards (`needsMeCounts` in `src/node/needs-me.ts`, the same count as the sidebar badge and Today's "need you", `needsMe` in `/api/shell`); someone a space is shared with does not count the owner's editors' prompts. The overdue total counts every task past due by the same day rule as the list; the list sent and exported holds the first 100, and the export says how many more. Active minutes are rounded once for the week; the days and the areas are whole minutes that add up to it. A meeting's day is the day it started in the person's zone.

Tiles: Daily rhythm (tasks finished per day by you and by agents, tasks added as a dashed bar; a bulk-add day is clipped and labelled), Highlights (delivered milestones, high-priority tasks, project progress, active days, first agent run, Needs me clear), When you worked (hourly activity grouped into four six-hour bands per day, with daily totals, expandable hourly details and one row for upcoming days) and Where time went (top five areas), Projects moved, Agent work (success rate, runs by agent), Looking ahead (due through the end of next week, overdue, waiting in Needs me; a past week shows what it left open) and the week item by item.

The tiles are arranged as on Today (`useTileControls` with `heights: false`, `components/recap/layout.ts`): drag the grip to move a tile, drag the corner or use the ⋯ menu to change its width (3–12 columns; Daily rhythm at least 6), and Remove tile. Tiles keep the height of their content. On a tablet, When you worked, Where time went, Projects moved and Agent work share rows in pairs until the person arranges the recap; after that any tile of 6 columns or fewer takes half a row. A phone shows one column. The arrangement is saved in `desk.recap.layout`. A removed tile offers Undo immediately. On the recap itself, **Tiles** appears when a tile has been removed. Choose a tile there to add it back. A customized layout also offers **Reset layout**.

A tile with nothing to show that week is left out (no Highlights, no agent runs, no active time, no project work, an empty Daily rhythm) without changing the layout. Rows follow the person's arrangement: a tile left out this week gives its columns to the last tile drawn in its row, which then shows no width corner or width steps (`recapPlaces`), and a short row the person made stays as it is. Removing a tile from its ⋯ menu gives its columns to the last other tile of its row in the saved layout, so the row stays full and that width can still be changed (`closeRowGap`). On a tablet an odd half-row tile takes the whole row. Arrow keys on a grip step past the tiles on screen only (`drawn` in `useTileControls`). A failed change of week shows the error with Try again, not the previous week.

Active in Ensemble is the signed-in person's own screen time from the interaction log ([07 §1.3](07_MODULE_GOVERNANCE_AUDIT_METRICS.md#13-the-operators-interaction-log-and-dashboards)), not hours worked. A week with nothing recorded shows one "A quiet week" card.

## 13. Document-style pages

The TipTap editor uses the shared page schema (`packages/shared-types/src/page-schema.json`). Every top-level block carries a `blockId` and a paragraph may carry a writing `space`, which ink anchors to; the editor names blocks as they are made and the server keeps the rules on every write (`packages/shared-types/src/page-blocks.ts`; [stylus-drawing-build.md](stylus-drawing-build.md), D2). A page is writing with structured blocks, not a chat. Task properties and execution controls sit around the document. Task documents and standalone notes share the editor but keep separate identities.

### Creation and properties

Titles and properties edit in place. Task descriptions, page content, linked context and immutable run evidence have different roles. Assigning a person or the agent as owner does not run anything; giving the task to one of your nodes or crews tells that node (or the crew's lead), which decides how to do it ([35 §6.6](35_ENSEMBLE_NODE.md#66-tasks-given-to-a-node-or-a-crew)).

Focus mode gives a reading-width document with save state and an exit control.

The task header groups status, history, focus, export, sharing and More. More holds Pin to Today, Comment, Add description, Convert to page, diagram creation, board assignment and Trash. Only an in-progress property save needs a status label.

### Standalone notes

A standalone note is a `TaskPage` with null `taskId`; nullable `parentId` nests pages. Saves and renames lock the row and reject stale revisions, and refresh the saved search text. A note is not a task or project.

Delete soft-deletes the note and its descendants, with Undo, after pending saves finish. Trash keeps content, mentions, discussions and history until purge. A link to a deleted page shows a read-only restore state; a missing or purged ID shows a missing-item screen. Shared and public views hide owner-only recovery controls.

The page header's board picker (inside More for task pages) assigns a page to one custom board and column, moves it between boards, or removes the assignment (`components/pages/page-board-picker.tsx`). Membership is stored as `TaskPage.boardId`, `boardColumnId` and `boardOrder`, without rewriting saved content or editor revisions. Custom column moves do not change a task's agent status or runs.

Choosing Ensemble board for a standalone note attaches the existing page to a new task and clears any custom-board assignment. Quick assign also uses that task conversion. Convert to page detaches the document and trashes the old task, retaining any custom-board membership.

Content, mentions and discussions keep their identity; converting back creates a new task without the old execution properties. Conversion rejects stale content and active inline/agent work.

`/pages` lists pages as cards in two columns (one on narrow screens). It and the Pages browser show independent notes first, followed by board-named groups collapsed by default, including an Ensemble board group for default task pages. Expanding a group opens its pages; task pages link to `/tasks/:id`.

Searching reveals matching pages inside groups. `/api/pages?all=true` supplies this combined directory, with `q` searching titles and saved text; `/api/pages` lists standalone notes for existing page-only pickers. Custom-board notes remain standalone pages.

### Page history, copies and private templates

`pages/history.ts` coalesces checkpoints within five minutes and keeps at most 30. Restore first saves current work and reconciles an open live editor. Versions show their author when recorded. A stale restore fails with 409.

Choose **New page** to open a blank page immediately. Use **More → Version history** to inspect or restore a saved version, or Duplicate to create independent writing. There is no template picker or Save as template action in this menu.

Version history (`components/pages/page-history.tsx` in the shared `components/history/version-history.tsx` dialog) lists saved versions by day with the time, how long ago, who and the title; arrow keys, Home and End move through them.

The preview marks what differs from the page now (`components/history/version-diff.ts`, by block, then by word): highlighted text is only in that version, struck text only on the page now, and long unchanged stretches fold. **Show changes** off shows the version plain. Restore asks once, in place, before it replaces the page.

Duplicate creates independent writing and omits discussions, shares and active AI bindings; static AI output becomes text. Embedded resources stay same-space references; source-file export associations are not copied. The owner-only template API and saved templates remain available to API clients, capped at 50 per profile and space.

### Blocks and mentions

Slash commands insert writing blocks; `@` links real entities by ID and can request Ensemble. `/page` (`components/editor/nested-page.ts`) makes a page inside the one being written: in a page it nests under that page, in a task under the task's page (`POST /api/pages` with `parentId` or `parentTaskId`), and from a project or meeting notes it is a page of its own. A link-to-page block lands where the caret was and the new page opens in the side peek with its title focused.

Link-to-page blocks show the linked page's current title. Pages, tasks and the peek list nested pages that the content does not already link under "Pages inside" (`components/pages/nested-pages.tsx`). The assistant and nodes nest pages with `hub_create_page` (`parentPageId`, `parentTaskId`) and `hub_move_page` (`parentTaskId`).

Pages nest at most four levels deep (`MAX_PAGE_DEPTH`: a page or task, and three levels inside it, counting the pages a moved page carries): the API refuses a deeper one (400 `TOO_DEEP`) for `/page`, a move and the assistant alike, and `/page` is not offered on a page at the deepest level. The app bar shows a full page’s path (Pages › … › parent, from `ancestors` on `GET /api/pages/:id`). A side peek shows its path inside the panel.

#### Move a block

Use a block’s handle to move it, as in Notion (`components/editor/block-targets.ts`): each item of a bulleted, numbered or checklist at any depth, each block inside an item after its first line and inside a collapsible block after its summary; a list as a whole has none.

Over a list's bullets and indent, or the gutter beside the page (where the + and the handle are drawn, outside the editor itself), the handle is the item at the pointer's height, so the controls follow the pointer down the gutter and moving to an item's handle never jumps to its list; a nested item's handle sits beside its own bullet. The controls go to the block under the pointer at once, without sliding, so a quick click beside a block (a toggle's trigger, straight after one of its indented lines) lands where it is aimed, not on the grip passing by (`e2e/block-controls.mjs`).

The handle drags the block like a board card (`components/editor/block-drag.ts`): it lifts into a copy that follows the pointer, its siblings slide aside to open the slot it will land in, and on release it glides into place in one undoable step.

Over a block of another container (another list, a nested list, the page around a list) a line shows where it will land, and it goes there (`moveBlockTo` in `block-move.ts`): an item moved into another list becomes that list's kind of item, an item moved out of lists stays an item in a list of its own kind (joined to one of that kind beside it), another block dropped between two items splits their list around it, and lists left side by side close up.

An item takes its nested items along. A numbered list's numbers stay with their places. Esc puts the block back; the page scrolls near its edges. With reduced motion the slot opens and the block lands at once.

When there is no room beside the page (a side peek, a small window, or a bordered card such as a meeting's notes with under 54 px to its left edge), the + leaves and the handle and the comment button sit just inside the page instead of being cut off or crossing the border (`block-controls.tsx`, `data-gutter-left`/`data-gutter-right` on `.block-editor-body`).

Where document comments are enabled, blocks with comments retain their existing thread marker on hover. Other blocks offer the new-comment button. Select text to start another comment on a passage.

**Writing spaces** (`components/editor/writing-space.ts`) are room to write by hand: a paragraph with a `space` height, shown as blank room that many column widths tall (it scales with the column, as ink does), with a dashed outline on hover and while the caret is in it, and "Writing space" as its hint when empty. While the drawings module is on, `/space` (Writing space) turns an empty line into one or adds one after the caret's block, and the handle menu offers **Insert space below**; a space's menu offers **Remove space** (an empty space goes, one with text becomes an ordinary line). `/space` in a space keeps its height. Only a top-level line is a space: turning one into a list makes it an ordinary line (Undo brings the space back). Typing into a space keeps its height as the least it takes, with the text at its top; Enter at its end starts an ordinary line. A deletion by key that would take a space's room selects the space first and says so to screen readers, so a second Backspace or Delete removes it as Remove space does (its text stays): Backspace at its start or at the very start of the block after an empty space, Delete at the end of the line, list, quote or toggle above it, Delete inside an empty space, the same keys with Shift, Ctrl, Cmd or Option, and a deletion the browser makes itself. A selection from above into a space's text, taken out by key or cut, leaves the space. A blank line beside a space goes first. A space is as tall as its room or its text, whichever is more (Safari and iOS 15 or later; older engines show an empty line), and a page that ends on a space keeps a line to click below it. Spaces already on a page show as room whether drawings is on or not, and view-only copies show them without the outline.

#### Ink on pages

**Ink** (`components/editor/page-ink/`, while the drawings module is on) on pages, task pages, project pages and meeting notes: the ink layer (`components/ink`, [stylus-drawing-build.md](stylus-drawing-build.md) "Ink layer API") hosted around the block editor, saved through `useDrawingSync` (`lib/draw`). The ink code is a chunk of its own that loads only while drawings is on. A pen writes with no mode switch; until a pen is seen the page shows no drawing tools, and the tool row then floats over the row above the page, so the first stroke moves nothing, and leaves that row's save state in view (on a phone a copy of it, with Retry, shows under the row). The header's **Draw** button (a pen icon beside focus mode on a page and a task page, before the ⋯ menu in a task's side peek, beside Share on meeting notes, before the ⋯ menu on a project) lets a mouse or a finger draw, and the tool row's Done ends it. A loop, underline or highlight over typed words is a mark that stays on those words: it follows them when the column changes width, and after Enter or Backspace moves them into the block beside, it moves to that block (and is saved there); it is never moved onto the same words elsewhere. When the words wrap otherwise than when drawn, the mark is drawn on each line they take, and moving it keeps every copy. Other ink hangs on the block beside it and scales with the column, and ink beside a list item or another line inside a block follows that line, and stays beside it when that line's words are edited (it stays where it was drawn in the block if the line is deleted, or edited along with a line beside it); a note written in one go over two lines stays one note, beside its first, and notes written apart beside neighbouring items keep their own; ink in the side margin anchors the same way and stays on screen when the window narrows (a peek, an iPad in portrait), and a host with no margin (a phone) keeps it at the column's edge. Writing below the last block grows a writing space there. Ink in a closed toggle hides with the toggle. ⌘Z after a stroke takes the stroke back; once the strokes made since the last typing are taken back, ⌘Z takes back the typing. A block removed with ink on it hides that ink and the page says "N marks lost their place" with **Show** (the ink stays where it was, hung on the nearest block) and **Delete**; undoing the removal brings it back. A pen tap on a link, a button, a checkbox or a mention acts as a click. Ink saved only on this device, not saved, or drawn while drawings is off is said in the same line. Comments' markers stay above the ink. A shared page or task (`/shared/<id>`) shows its ink and lets an editor draw; a public link shows it read only. Duplicate says "Copied without its drawings" when the copy's ink would pass the space's drawing total (`inkLeftBehind`). Pages without ink look exactly as before: the surface around the editor reaches into the page's side padding by as much margin as padding, and room to write below the last block (40% of the window) appears only once a pen is seen or Draw is on.


#### Select and edit several blocks

Blocks are the units of a page, as in Notion (`components/editor/block-selection.ts`), in pages, tasks, projects and meeting notes alike. A drag that starts beside the text (the page around the editor, its gutter, a gap between blocks, the space after a short line) draws a rectangle and selects every block whose own line it crosses; a click there still puts the caret on the nearest line. A drag through text selects text until it reaches another block, then selects those blocks instead; a double-click, and a drag from it, always selects text.

Esc in a block selects it, and clicking a block's handle selects it while its menu is open (Delete and Duplicate then act on all the selected blocks).

Selected blocks are whole blocks (an item's nested items go with it): Delete or Backspace removes them in one undoable step, copy and cut take them whole, typing does not write over them, Enter goes back to writing at the end of the last one, ↑ and ↓ move to the block above or below and Shift extends, Shift-click beside the text extends to a block, Mod+D duplicates them, and Esc lets go (a second Esc reaches what holds the page).

Mod+A selects the line's text first, then every block. A table keeps its own cell selection, and focus mode keeps Esc for leaving.

#### Continue writing after a table or image

Every editable page ends on an empty line (`components/editor/trailing-block.ts`): it is drawn, not saved, and clicking it or anywhere below the last block makes it a real line, so there is always somewhere to write after an image, a table or a list.

#### Copy a code block

Every code block in the shared editor (`components/editor/code-copy.ts`) has a top-right **Copy code** button, shown on hover or keyboard focus and always shown on touch screens. It works in editable, read-only, shared and public pages, in both themes. It copies the entire block's raw text, including tabs, blank lines and trailing newlines, without changing the document, selection or undo history.

Clipboard success changes the icon to a green tick and the label to **Copied** for two seconds; copying again restarts that block's timer. A failed or unavailable clipboard shows an error notice, never a success tick or toast. Tab and Shift+Tab in the code keep their indentation shortcuts (`code-indent.ts`).

#### Paste Markdown, equations and LaTeX

Every page-like editor (pages, tasks, projects, meeting notes) reads a paste the way Notion does (`components/editor/clipboard.ts`, `textToPageNodes` in `packages/shared-types/src/page-markdown.ts`). Cmd/Ctrl+Shift+V pastes as plain text, code blocks keep what is pasted, and copying, pasting or dragging blocks within the app never converts them.

- **Plain text** that reads as Markdown becomes blocks, each line kept. Text with equations and no other Markdown keeps its lines and gets its `$…$`, `$$…$$` and `\[…\]` as equations, nothing else read; inline math alone counts only under the strict rules (prices and `$PATH` stay text).
- **Text from VS Code** says its language (`vscode-editor-data`): Markdown, LaTeX and plain text are read as above; code of more than a line becomes a code block in that language, and one line of code joins the line at the caret. Other editors and terminals that wrap copied text in `div`/`span` boxes are read as plain text; HTML that is a `pre` pastes as a code block.
- **Formatted HTML** (a web page, a doc) keeps its formatting; `$…$` in its text becomes equations, and math drawn by KaTeX or MathML (chat apps, Wikipedia) keeps its TeX (`application/x-tex` annotation or `alttext`).
- **A LaTeX document** (its first line that is not blank or a `%` comment starts with `\documentclass`, `\begin{document}`, `\section{`, `\subsection{`, `\subsubsection{` or `\chapter{`, and it has no Markdown headings, lists, quotes or fences) is converted by hand, without a TeX engine (`packages/shared-types/src/page-latex.ts`). `\chapter` and `\section` become level 1 headings, `\subsection` level 2, `\subsubsection`, `\paragraph` and `\subparagraph` level 3; `\title` heads the page. `\textbf`, `\textit`/`\emph`/`\textsl`, `\underline` and `\texttt` become bold, italics, underline and code; `\href` and `\url` become links. `itemize`, `enumerate` and `description` become lists (nested by depth), `equation`, `align` (as `aligned`), `gather`, `multline` and `\[…\]` display equations without `\label`, `verbatim` and `lstlisting` code blocks, `quote` a quote; `$…$` stays inline math and `\\` breaks the line. A preamble of only commands and comments is dropped (otherwise it is kept as text). A line starting with `%` is a comment, and in a document with `\documentclass` or `\begin{document}` so is a `%` after a space; any other `%` ("20% this quarter") is text, and `\%` is a percent sign. Commands it does not know stay as text. Notes opening as a page are never read as LaTeX. It reads at most 400,000 characters, 1,000 per command argument and 400 lines per environment, so a broken document stays fast.

#### Equations

TeX math is two nodes (`components/editor/math.ts`): `inlineMath` inside a line and `blockMath` on a line of its own, each holding its TeX in `latex` (`inlineMath` also has `display` for `$$…$$` inside a sentence). KaTeX (MIT) draws them in editable, read-only, shared and public pages; it loads with the first equation shown (`lib/math.ts`, its styles and fonts in `lib/katex-style.ts`), so pages without math never fetch it. Until it loads the TeX shows as text; TeX KaTeX cannot read shows as its source in red with the reason on hover. TeX commands that link or load anything (`\href`, `\includegraphics`) are refused, sizes are capped at 10em, and an inline equation paints only inside its own box.

- **Write one.** `/equation` adds one on its own line and `/inline equation` one in the line, with the TeX open to type. Typing `$x$` makes an inline equation once a space or punctuation follows it (or Enter), so a price range such as "$5-$10" stays text; `$$x$$` (or `$$ x $$` when it holds TeX) alone on a line makes one on its own line, and inside a sentence display math that takes a centred line of its own; `$$` and a space on an empty line opens a new one.
- **Edit one.** Click it, or press Enter when it is selected: the TeX opens below it and the equation redraws as you type. Enter saves, Shift+Enter adds a line in an equation on its own line, Escape puts it back, clicking away saves. TeX is saved without blank lines; an equation saved empty is removed. Read-only pages never open it.
- **Markdown.** Pasted, imported, assistant and agent Markdown reads `$…$` and `\(…\)` inline (also inside bold, italic, struck and link text), and `$$…$$` or `\[…\]` on lines of their own as display math (`packages/shared-types/src/page-math.ts`, used by `page-markdown.ts`). `$$ x $$` with spaces inside counts when the TeX holds a backslash, `^`, `_`, `=` or a brace, so shell text such as "echo $$ and kill $$" stays text. A dollar sign opens math only before a character that is not a space, and closes it only after one and before anything but a letter, digit, `_` or `{`, so prices ("$5 and $10") and shell variables ("$PATH:$HOME") stay text. Inline math alone does not make a plain-text paste read as Markdown; a display equation does. `\$` before a digit or where it would open math is a dollar sign; inside a word or path (`C:\$Recycle.Bin`) the backslash stays. TeX is read up to 2,000 characters inline and 200 lines on its own, so long or broken input stays fast.
- **Markdown out.** Page Markdown for agents writes equations back as `$…$` and `$$` lines (`pageMarkdown` in `apps/hub-api/src/pages/markdown.ts`) and escapes text that would otherwise read as math (`\$x$`, `\\(a\)`, a line starting `\$$`), so reading a page and writing it back changes nothing (`escapeMathText`, `unescapeMathText`). Copying writes the same source as plain text. Downloads write the TeX source; Markdown readers draw it as math.

#### Embed a file, plot or diagram

Mentions render as kind-tinted chips; embedded files, plots and diagrams render as cards that keep their resource identity. Plot/diagram height is saved on the mention; removing the embed does not delete the resource. The mention menu must finish selecting an entity before Enter can send an inline request.

#### Add an image to a page

Images (`components/editor/page-image.ts`, the `image` node) come from `/image`, a drop, a paste or HTML with `data:` images, upload into Files with `purpose: "page-image"` behind a progress placeholder (`file-attach.ts`), and land as one undoable step.

Width (10–100% of the column, or the image's own size), alignment, alt text and the original's size are node attributes, so they save, undo and co-edit; drag handles with a keyboard slider, a toolbar with alignment and width presets, Alt and remove appear only on editable pages. File-backed images load with the share headers and show from object URLs, so shared pages and public links show them.

Each image is at most 2 MB (2,097,152 bytes), PNG, JPEG, GIF or WebP; the rules, storage and limits are in [32 §4](32_FILES.md#images-in-pages).

#### Open or edit a link

Links in an editable page open on click: in-app paths, `ensemble://` record links and link-to-page blocks in place, everything else in a new tab (Cmd/Ctrl+click always uses a new tab).

Resting the pointer on a link for about half a second, or Alt+Enter with the caret in one, shows a card to open, edit or remove it (`components/editor/link-popover.tsx`); selecting part of a link by drag or Shift+click does not open it. Read-only pages use ordinary links that open in a new tab.

### Saving and concurrent edits

Live page/task editing uses `pages/collab.ts`, `collab-core.ts` and `routes/collab.ts`, with epoch/version markers. When a batch or a write from elsewhere leaves a block without an id (or two with one), the authority adds the fix as server steps in the same answer. Whole-document saves and conversions flush the live session first, so they include what others typed. A revision conflict keeps the draft.

Annotation-only saves do not rewrite task notes or running instructions. A model action gets bounded current document context and can read more through tools.

### Agent output and human notes

Run output is immutable evidence. A run's card on its task shows the agent's output and **What it did**, a link to that run's full trace in Runs (`/runs?run=<id>`); a run still going shows its live log in place. A task assigned to a team shows the team's card instead (`TaskTeamPanel` in `components/agent/job-card.tsx`): its state, roles and lead, *Open the thread*, Stop, and once it settled the lead's last reply and the links its runs reported ([06 With a team](06_MODULE_WORKSPACE_AND_SURFACES.md#with-a-team)). Human annotations keep their run/output anchors. Request changes or Redo creates a new assignment/attempt instead of rewriting an answer.

Context keeps saved output, annotations and current task instructions apart.

### Selection comments and inline questions

Selection comments keep quote/context anchors and report ambiguous or changed text. Owners and editors edit/resolve/delete according to access; viewers cannot comment or ask the assistant. `@ensemble` plus Enter explicitly sends a request; typing, autosaving, reopening and reading an earlier answer never run a model.

While it is typed in the caret's line, `@ensemble` shows as Ensemble's chip, the question is tinted and the line ends with *↵ Ask Ensemble* (an empty one says what it can do); these are editor decorations only (`components/editor/ensemble-ask.ts`), and only where Enter sends a request (a page, task or meeting notes, not a public link).

In the @ menu the row carries Ensemble's mark and an *AI* badge. Under it, for someone who turned on "Let Ensemble's AI read and learn my handwriting" and taught it a hand, are **Write this like me** (and **Draw this like me**, with a diagram habit set or learned and diagrams on): each starts the request as "@ensemble Write this like me: …", which asks for writing in their own hand ([stylus build D6](stylus-drawing-build.md#d6-ai-reading-drawings-and-drawing-like-the-person)). A held write that draws (writing in the person's hand, a diagram drawn their way) shows a picture of it under its line ("Picture of the writing in your hand", "Picture of the diagram"); a diagram drawn this way is attached under the answer once applied.

Comments never reserve document width or change the focus-mode reading column. Small gutter markers show thread counts; clicking a marker or highlighted text opens one compact, viewport-bounded thread overlay. Long quotes are limited to two lines; the thread scrolls independently. Close or Escape returns to writing.

Page comments and selection drafts use the same overlay, with edits, resolution and delete confirmation (`components/comments/comment-layer.tsx`, `.comment-*` rules in `app/globals.css`).

Inline requests use the normal assistant loop and scoped tools. Newly requested diagrams/plots can be created and attached inline under the existing policy; other held writes still need Apply. Request IDs stop retries from starting duplicate work. Failed drafts stay visible. A request needs a final answer; tool activity alone does not count as a reply.

Code: `components/comments`, `apps/hub-api/src/ensemble/`, `routes/comments.ts`.

### Manual and imported meeting notes

`/meetings` (`app/(hub)/meetings/page.tsx`, styles in `components/meetings/meetings.css`) keeps each meeting with what a plain page lacks: its calendar event, the people in it, the whole transcript and the next steps.

- **From your calendar** (`calendar-meetings.tsx`) shows timed events from `GET /api/calendar` for the last 7 days and the next 2 days, upcoming and live first; on phones it is one row that scrolls sideways. Each has **Take notes** (notes linked to the event and its attendees, or **Open notes** when they exist), **Join** while it is happening and has a join link, and, for a past meeting whose join link is Teams, Google Meet or Zoom (`providerForUrl` in `lib/api-meetings.ts`), **Get transcript** (or **Transcript** once imported). It uses only `id`, `title`, `start`, `end`, `allDay`, `joinUrl` and `location`.
- **Import** (`import-menu.tsx`) lists, from `GET /api/meetings/sources`: Upload a transcript, Paste a transcript, Microsoft Teams, Google Meet and Zoom (Connected, Turn on, Connect, or Not set up here when the server has no OAuth app), and Granola, Fireflies.ai, Fathom, tl;dv, Krisp, Jamie and Otter.ai (Connect opens Settings → Connections; once connected, Import 30 days). When the list fails to load the menu says so with **Try again**. Turn on and Connect switch on the suite product and return to `/meetings` (`useConnectApp` in `fetch-problem.tsx`); a sign-in that needs an admin's approval shows a notice with Paste from Teams.
- **Upload or paste** (`import-dialog.tsx`) reads the transcript first (`POST /api/meetings/transcripts/preview`): format, turns, speakers (You, In People, or Add to People, ticked only for full names the transcript lists as attendees; a stand-in such as *Unknown Speaker*, *Guest 1* or a room is never offered, and a full name finds someone saved by first name; `placeholderName`, `matchPerson` in `transcript-import.ts`), duration, items found, the first lines and any warnings; title and time can be changed before **Import meeting**. Paste from Teams shows how to copy the transcript from Teams' recap.
- **Teams, Google Meet, Zoom** (`remote-dialog.tsx`) lists recent meetings (`GET /api/meetings/remote/:provider`) with **Get transcript**, plus a field for a meeting link. When a transcript can't be read, `FetchProblem` shows why and the next steps the API returned: connect or turn on and approve, Ask the organizer (a `mailto:` with subject and body), Open in Teams or Meet, Paste from Teams, Upload. Explanations sit behind `InfoTip`.
- **The shelf** lists notes taken in Ensemble and imported meetings together, newest first, with a search over titles, notes, summaries, sources and speakers; imported meetings load 50 at a time (`GET /api/meetings/imported?skip=`, *Show older meetings*), and a meeting not loaded yet (a link from search or a notification) is read by id. Each card shows Delete on hover or keyboard focus (always on touch screens); it saves typing still waiting in open notes first, confirms and offers Undo (`DELETE /api/meetings/sessions/:id` or `DELETE /api/meetings/notes/:id` and `POST …/restore`). The meeting's proposed tasks nobody accepted go with it and come back on Undo; accepted tasks stay. On a phone a meeting opens at its top. Times show in the zone Settings names and the person's own locale (`meeting-time.ts`). With no meetings, a short welcome offers Upload a transcript, Paste from Teams and Start notes.
- **Notes taken in Ensemble** use the block editor with serialized, debounced saving (`notes-fields.tsx`), under the meeting's event (from `GET /api/meetings/sessions/:id`, however long ago, with Get transcript or Open transcript for an online meeting) and its people (each opening in Context by id, `?person=`). Delete is an icon beside Share. A title changed elsewhere is kept by the next save. Typed content also gets a Markdown projection for search and recap. Failed drafts stay in browser memory across in-app navigation, not a full reload.
- **Imported meetings** (`imported-notes.tsx`) are read-only source records apart from their **Project** (a picker; `PATCH /api/meetings/notes/:id` moves the meeting's open tasks too): source and time, the event, people (linked when in People; you are left out), summary, decisions, your action items and those waiting on others, each with **Make task** (`POST /api/meetings/notes/:id/tasks`, one task per item, which returns the task Ensemble's read already proposed for the same words) or **Review**/**Open task**; tasks the read proposed are listed only in Ensemble's read, and the transcript (`transcript-view.tsx`): collapsed when there is a summary, speaker-coloured and timestamped, with a search that keeps matching turns by words or speaker. Items found from phrases in speech say so behind an `InfoTip`.
- **Ensemble's read** (`meeting-ai.tsx`), on imported meetings and on notes taken in Ensemble once they end: the model's summary, the project it was about, decisions, your work from it and work waiting on others (each with its kind, the quoted words and their time, who asked, the due date; **Review** or **Open task** for a proposed task (an action item shows the read's task when it is the same ask: the closest wording that shares most words, not counting filler, out of the longer one), **Already tracked** for existing work, **Make task** otherwise; items whose words were not found say so), open questions, topics for next time, and people who were in it but not in People (each adds the person to the meeting, and to People when new: `POST /api/meetings/notes/:id/people`). For notes taken in Ensemble it also holds the recap: who was there, decisions and tasks still open with them, never the notes again (`buildMeetingRecap`). **Suggest tasks** (or **Read again**) asks for a read now (`POST /api/meetings/notes/:id/suggest`, or `…/sessions/:id/suggest` for typed notes); while it reads, the panel shows progress and refreshes on the `meetings` live event. A link to typed notes' meeting note (`?note=<id>` from a notification, the graph or an agent) opens the notes, and a `?session=<id>` that is not a session (an `ensemble://meeting/<id>` naming a note) is opened as a note. *From meeting* on a task, a project's meetings and the one-on-ones lens link to that meeting (`?note=`).

Today's meeting cues (`components/today/meeting-cues.tsx`) show the day of a meeting that is not today, the notes formatted and read-only with **Open notes** (`/meetings?session=`), and add **Last time** for a meeting of a series (the previous meeting's summary, its open tasks, what others owe and topics to raise, linking to it) with **Prepare**, and the prep brief once written ([03 §7](03_MODULE_CONTEXT_ENGINE.md#7-meeting-context)).

Meetings do not record the microphone or transcribe audio. Routes: [03 §7](03_MODULE_CONTEXT_ENGINE.md#7-meeting-context), imports: [03 §2.4](03_MODULE_CONTEXT_ENGINE.md#24-meeting-transcripts-files-pastes-teams-google-meet-and-zoom).

### Context graph

Graph (`components/context/graph.tsx`, layout in `lib/graph-layout.ts`) derives connections from saved records and mentions (`GET /api/context/graph`); it never starts a provider fetch.

Nodes are people, projects, repositories, tasks, deliverables, skills, meetings, pages, diagrams, plots and saved app items; links include project membership (with the role), task–project/repository/deliverable/skill, dependencies, work from a meeting, meeting attendees, work you wait on someone for (dashed, people-coloured), and mentions on pages (dashed).

**Find in graph** lights matching nodes (Enter selects the first). Clicking a node opens a resizable panel with grouped linked records (`GET /api/context/item`); a linked record on the graph is selected in place, so the panel walks the graph, and **Focus here** keeps only what is within one or two links (the hop count is in the focus chip).

The panel starts at 320px and normally resizes from 240 to 560px while leaving at least 240px for the canvas. Drag its edge, use the separator’s Left/Right keys, or the panel menu’s width buttons. Home or double-click resets, End maximizes, and Escape cancels a drag. Width is kept in `ensemble.graph.details.width`. At container widths of 470px or less the panel stacks below the canvas.

Wheel and pinch zoom handlers belong to the canvas, not the surrounding stage. The detail panel's linked-record region scrolls normally by wheel, touch or keyboard without zooming the graph, and contains its overscroll.

Double-click or **Open** opens a record where it lives: tasks, projects, deliverables and people in the side peek, meetings and pages on their page. Phones use the list view. Data and suppression: [03](03_MODULE_CONTEXT_ENGINE.md).

## 10. The Hub assistant

The floating dock is the shared conversation surface, including over task peeks. Floating, it resizes from its left edge, top edge or top-left corner (anchored bottom-right): drag, or focus an edge and use the arrow keys; double-click or Home restores the default size.

The size is kept in this browser (`ensemble.assistant.size`), never below 380 × 440 px or past the window less a 20 px margin, and refitted when the window changes (`components/assistant/use-panel-size.ts`).

Expanded, and on phones (640 px wide or less), it has no handles and a fixed layout; on a phone it fills the screen, top bar included, with an 8 px margin, has no Expand button (it would change nothing), keeps the page behind still while it is open (`html[data-assistant-open]`; its chat scrolls on its own, `overscroll-behavior: contain`), and going to another page (a link in an answer, the navigation) closes it so the page shows.

Typed mentions send kind/ID references; names without IDs are resolved conservatively in the current space. The composer tints mentions while typing, and a sent message shows its saved mentions as chips that open the record ([11](11_HOW_THE_ASSISTANT_WORKS.md#3-context-and-prompt-size)).

The paperclip uploads files into Files or chooses saved ones (`components/files/add-to-message.tsx`, never connected apps); files can also be dropped or pasted.

Up to 8 per message wait on a shelf above the box with progress, Cancel and Remove (`components/assistant/chat-attachments.tsx`), are sent as file mentions, and show under the sent message with links and image thumbnails; the model gets their text and pictures ([38](38_AGENT_READABLE_FILES.md)). Live connected-app reads need a separate explicit request.

Model menus choose the tier/model and show who pays. A failed turn is saved as an error with Retry, not as an assistant answer.

Routing, tool execution and Apply: [11](11_HOW_THE_ASSISTANT_WORKS.md). Action map: [34](34_ASSISTANT_ACTIONS.md).

## 11. Undo / redo

`apps/hub-api/src/lib/undo.ts` journals supported Hub writes transactionally, including grouped assistant changes. Undo/redo replays the journal; it does not call the model. It cannot reverse arbitrary external calls, invitations, imports already consumed elsewhere or filesystem side effects; each tool reports whether it supports Undo.

Conversions and history restores keep document identity and have their own safeguards.

## 12. Live agent activity and the stop button

Activity state and SSE show work actually running or waiting. The top bar's activity pill (`components/shell/activity-panel.tsx`) reads Idle, Working with the number of model calls and agent tasks running (Ensemble's mark animates, and holds still with reduced motion), Needs you, Queued, Paused or Offline; an amber dot on the mark means something is waiting for you while other work runs.

It opens a panel listing Waiting for you, Nodes, Model calls, Agent tasks and Queued, each row with its elapsed time and a stop button (a task row opens the task). A node's turn is listed under Nodes as that node at work (*Atlas is working*, with its face), and a run a node started shows the node beside its task; both open the node's chat in the Nodes tab (`href` and `node` on `GET /api/agent/state` rows: the turn's activity from `node/brain.ts`, the run's from `nodeJobs` in `node/shelf.ts`); one **Stop everything** button is at its foot, and Esc closes it. Stop everything stops current model and command work and starts nothing new (`POST /api/agent/pause`); queued work keeps its place, the pill reads Paused, and the same button reads **Resume**. There is no other pause control beside the pill. `POST /api/agent/stop-all`, which also clears the queue, stays for the API and the assistant. A remote request already accepted can finish.

Cancelling does not undo an external write or guarantee a billing refund. Saved work and retry: [05 §6](05_MODULE_TASK_ORCHESTRATOR.md#6-stop-interruption-and-retry).

## 14. Notifications and private reminders

Morning brief results are `routine` notifications, linking to the same editable routine. Reading or clearing one does not erase the latest reply shown on Today. Quiet-work nudges wait until the active brief's daily time, or 09:00 without an active daily brief (`cowork/service.ts`).

The top bar's bell (`components/shell/notification-bell.tsx`) lists **unread notifications only**: reading one removes it, and there is no history. Its tabs are Unread (everything), Needs me (agent questions and runs that stopped needing the person), Reminders (reminders, nudges, the morning brief, routine results) and Sharing; it opens on Unread. The Needs me tab's number is the sidebar badge's (everything the Needs me page holds, not the notices), and the tab opens with one line, "N things wait for you", that goes to the page. A warning that two runs change one folder at once (kind `folder_clash`, `workspace/folder-claims.ts`) has its own kind and stays until read; the daily quiet-work notice is one line, "N items have gone quiet", opening Today's Still relevant.

The panel sizes to its rows up to 560 px, then scrolls. Rows are grouped Today, Yesterday and Earlier. Opening a row marks it read; × (shown in place of the time when the row is pointed at or focused, or a sideways swipe on touch) dismisses it, and Clear dismisses the open tab. The badge counts unread notifications and turns amber while something needs the person.

An agent run that is stopped creates no notification (the board and Runs show it). One that finishes with its work waiting for the person (not marked done by the run) creates **Ready for review: <task>** (kind `review`, under Unread; `workspace/review-notice.ts`) unless Settings › Notifications › Nudges turns review notices off; a failed or interrupted one creates a "needs you" notification. A Code tab thread's turn notifies only while the person is away from the Code tab (`POST /api/agent/code-presence` every 20 s while it is visible; `noticeCodeTurn`), and opens the thread.

Runs an Ensemble Node started notify neither way (the node reports in its chat and carries on). A "needs you" notification names what it waits on (`subject`: `decision:<id>` or `task:<id>`), and the bell shows it only while that still waits, exactly as the Needs me page does (`hub-api notifications/needs.ts`): a question or permission answered, expired or stopped anywhere (Ensemble, Ensemble Node's chat, the editor), a node's own request, a node's request while **Show my nodes' requests in Ensemble** is off, or a task that is no longer blocked leaves the bell at once and is marked read. A change to a request, approval, task or run refreshes the bell live.

Reminders belong to the person, not to shared task context. A due reminder creates a notification. Platform delivery needs permission and a running browser tab or desktop app; quiet hours and OS Focus still apply. Snooze saves a real next time. Reminders are excluded from Context Bridge and search briefs.

See [07 §1.2](07_MODULE_GOVERNANCE_AUDIT_METRICS.md#12-private-reminders-and-platform-notifications).

## 16. Accounts and public signup

`routes/auth.ts` and `auth-oauth.ts` provide scrypt passwords and hashed-cookie sessions. `ENSEMBLE_SIGNUP_MODE` is `open`, `allowlist` or `closed`; allowlist reads `ENSEMBLE_SIGNUP_ALLOWLIST`. Local first-account adoption of placeholder data is separate from hosted registration, which never claims localhost data.

### Use Ensemble in several windows

**Three open places for Ensemble, one for Node.** The hosted Hub shell (`components/active-place-gate.tsx`) registers one place per tab/window, including the account's hosted web app inside a desktop window. Ensemble's `hub` and `desktop` places share a limit of three; Ensemble Node's `node` places have a separate limit of one, whether Node is open on its own site or in the Hub's Nodes tab (`PLACE_LIMITS` in `lib/active-places.ts`).

Three Ensemble places and one Node place may be open at once. A session-storage id survives reload, including where Web Locks are unavailable, so a reload stays the same place. A Web Lock gives a duplicated tab its own id; without Web Locks the copy can share the saved id. Heartbeats run every 10 seconds, again when the window is shown, and once as it is hidden, independently of space sharing. `ActivePlace` belongs to the account and session, not the open space. Three minutes without a heartbeat frees a slot (`PLACE_LEASE_MS` in `lib/active-places.ts`). The same window id is one place: a missed heartbeat, a short sleep, or a reload renews that row while its pool has room, and the window does not show the chooser. An ordinary session request from that window renews a lapsed lease the same way (`checkPlace`).

Closing releases it (`pagehide`, except when the browser keeps the page for back-forward cache). Sequence numbers prevent a delayed heartbeat from undoing a release. Ensemble's fourth place sees only Ensemble's surface/browser/computer labels and cannot enter until it chooses one to sign out, or continues here in that pool's least recently heard slot; a second Node window shows *Ensemble Node is open in another window* with **Use here** (which takes Node's place) and **Go to Today**, and work keeps running wherever it was. A replacement signs out as many of the pool's places as it takes to fit, the named one first and then the least recently heard, so it works even when a pool holds more live places than its limit (a lower limit deployed while they were open). Then a live place keeps its slot unless as many live places as the limit rank before it by window id; the others are refused and lapse when the lease expires. Replacement, release and expiry cannot take or move a slot in the other pool.

Eviction revokes that place, not the shared cookie or every tab; its next request/heartbeat stops it, keeping open drafts. A revoked place cannot reclaim a free slot without choosing to continue.

The lease API accepts `hub`, `node` and `desktop` surfaces and checks `x-ensemble-place` on ordinary session requests. Node's website registers its own windows and sends `x-ensemble-place-surface: node`; absent that header, requests use Ensemble's pool. Its EventSource names `place` and `placeAccount` in `/api/node/events`' query because EventSource cannot send custom headers.

Requests without a place id retain their existing contract. CLI/editor `ens_` keys, past sign-ins, local-only runtimes and space switches do not consume slots. Password change revokes all old sessions and renews the changing window's cookie; password reset revokes every session, and sign-out revokes that cookie's session. Their old place rows cascade away. Account export excludes leases.

### Keep working through a connection loss

An admitted window keeps offline editing available if its heartbeat fails, with a visible retry notice. A request from the same window renews a lapsed lease while its pool has room. Choosing a place is required when this window was replaced, or when continuing here would pass the limit. Pending page and settings drafts stay intact.

The Hub binds its window to the account read at startup (`accountId` in heartbeats and `x-ensemble-place-account` on requests). A shared-cookie account switch returns `PLACE_ACCOUNT_CHANGED` and reloads the window after keeping drafts, rather than applying an old account's cached edits to the new one.

### Sign in with Google, GitHub or Microsoft

Social buttons need `AUTH_<PROVIDER>_CLIENT_ID`/`_SECRET`.

Login uses browser-bound PKCE/nonce/single-use state and identity validation, and stores login mappings, not connector tokens. A verified provider email links accounts only under the ownership rules; a Microsoft email or username alone is not email verification. `?return=node` on the start route sends a sign-in begun on Ensemble Node back to `ENSEMBLE_NODE_WEB_ORIGIN` (never another URL); the account and session are the Hub's ([35](35_ENSEMBLE_NODE.md#2-accounts-and-sign-in)).

### Verify an email signup

Hosted email signup needs Resend delivery (`EMAIL_PROVIDER=resend`, `EMAIL_API_KEY`, `EMAIL_FROM`) and both Turnstile keys (`TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`). Verification codes are hashed, expire after 30 minutes and count attempts; a new code invalidates the old one.

The email links to the Hub's `/verify`, or to Ensemble Node's `/welcome` for a sign-up made there ([35](35_ENSEMBLE_NODE.md#2-accounts-and-sign-in)). Turnstile answers are accepted from the Hub's host and from `ENSEMBLE_NODE_WEB_ORIGIN`'s host. Unverified users can write workspace content but cannot use hosted models, connectors or agents. Signup readiness and registration policy are separate.

### Inbound support email

`EMAIL_FROM` stays the no-reply sender for account verification and password reset. The optional Resend forwarding route uses `EMAIL_FROM_SUPPORT`, a sender on the separately verified receiving domain; `EMAIL_FORWARD_TO`, a single inbox on another domain; `EMAIL_INBOUND_WEBHOOK_SECRET`, the webhook's signing secret; and `EMAIL_INBOUND_API_KEY`, a separate Resend full-access key for reading and sending mail. Set these only on the API server. Missing configuration leaves the route disabled without changing account mail.

The route forwards mail for the support sender's domain, including future aliases, except the configured no-reply address. It ignores messages from the forwarding inbox. The forwarded message shows the original sender and receiving alias, preserves Reply-To (falling back to the original sender) and includes the original body and attachments. In Gmail, use the matching **Send mail as** address in the reply's **From** field. Incoming mail, forwards and replies all count toward the same Resend sending and receiving quota as account mail.

### Choose a profile and take the tour

New accounts pick a profession/profile and a template. The tour (`components/onboarding/guided-tour.tsx`, replayed from the account menu's Take a tour) plays fictional scenes of the app on a preview canvas and never changes real work; Ask opens a draft without sending. Each scene runs on one clock (`tour-playback.ts`) with play/pause, restart, chapter dots and Back/Next.

One simulated pointer (`tour-pointer.tsx`, stops in `tour-cursor.ts`) aims at the scene's `data-film-target` elements, clicks and drags in step with the scene, and eases from where it is drawn across chapter changes, restarts and resizes. With reduced motion, scenes show their final frame, chapters cut and there is no pointer. Settings has no control to change the signup role.

### Manage account sign-in methods

Settings › Account manages the password, linked login methods (shown when the server offers any; the last way to sign in cannot be unlinked), a universal circular avatar picker (character, color and scenery) and export; deletion is in Settings › Data › Danger zone. Removing a method or deleting the account needs a recent session or password confirmation.

Social-only accounts can add a first password. Sign-out confirms and returns to login. Account deletion keeps only the monthly credit-enforcement amount and a minimal operational log ([07 §6](07_MODULE_GOVERNANCE_AUDIT_METRICS.md#6-data-erasure)); no profile snapshot or survey.

## 17. Linking a computer, and connecting editors

`/link` approves a CLI login showing the computer, platform and access requested, and returns correctly after sign-in. Editor access and task-running access are distinct; hosted task access needs a verified account. A sign-in from the phone app shows as one ("Sign in the Ensemble app on your phone"), and Settings → Connections lists signed-in phones under **Signed-in phones** with **Sign out** (`components/settings/phones.tsx`, [26 §4](26_CLI.md#sign-in-the-phone-app)). Settings' Connect this computer dialog shares pairing steps, a ten-minute code and renewal/error state across its entry points.

Connect guides offer CLI setup, a hosted MCP URL with a key (read, or read and change) or a source bridge.

Editor guides (VS Code, Cursor, Windsurf, JetBrains) add **Using an AI extension inside…** (`components/connect/extensions.tsx`, `lib/connect/extensions.ts`): Claude Code, Codex, GitHub Copilot Chat, Gemini Code Assist, Cline, Roo Code, Kilo Code and Continue, each with where it reads its MCP servers, the steps and config for the chosen way, how to check it and what to avoid; `?ext=<id>` opens one, and the Connect page links each.

**Need a hand?** (`components/connect/help.tsx`, `lib/connect/help.ts`) sends a setup question to the assistant in a new chat at the Medium tier, with the facts for that page (app, extension, way, OS, how many keys may make changes; never a key) as the turn's reference context. Device trust, lease lifetime, subscription calls and approvals: [25](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md).

Assignment choices/profiles: [06](06_MODULE_WORKSPACE_AND_SURFACES.md). Engines and handoff: [30](30_ENGINES.md). Pairing never exposes the hosted server's filesystem.

## 18. Downloads

Page/task exports, original-file downloads, space archives and account exports are separate operations. Exported timestamps carry an explicit offset where the format includes local time. A file-backed page can export back from the browser where supported; server assistant exports rebuild supported documents. Format limits: [32](32_FILES.md).

Space archives: [28 §5](28_ENSEMBLE_SPACES.md#5-deleting-and-exporting). Full export: Account. Downloads use the same access checks as reading.

## 4. Interaction patterns

Dialogs manage focus; tabs support keyboard navigation. Drag/drop and resize persist layout. A blank title restores the saved name or fails validation. Text scaling changes typography, not the root layout. Phone actions wrap within the viewport.

`InfoTip` opens bounded, portalled guidance on hover, focus or tap. Escape dismisses help before its containing dialog; a tap outside closes it. Routine explanations belong there rather than under every control; errors, security warnings and destructive-action confirmations stay visible.

Run queue cards keep titles, compact status/priority/Git choices, computer/model and live progress or errors; full summaries belong to the task/run.

### Open and close a side peek

Side peeks (`components/shell/peek.tsx`: tasks, pages, projects, deliverables) close on Esc, with ×, or with a plain click on the page beside them, like Notion. A drag, a text selection, a click in a menu or dialog, and the click that opens another card or row (which switches the peek) leave it open; full-screen peeks have nothing beside them.

### Use work views on a phone

Below 768 CSS pixels, Context tiles use full-width rows; the tab strip scrolls sideways only, fades at its right edge, keeps the open tab in view, and Add a tab is a + button. Record grids shrink to the available width. Runs stacks its live queues below 1024 pixels, Needs you first, with recent history below.

History actions sit below each title and metadata on phones; run sheets fill the phone width and scroll their content separately from their controls. Needs me choices wrap long answers and keep the recommendation badge inside the button. Code uses a dismissible Explorer/Find/Source control panel on phones, and the read-only run browser switches between Files and code.

Desktop panel preferences and saved tile sizes are unchanged.

Phone form fields use at least 16 px text to avoid Safari zooming the page on focus. The on-screen keyboard resizes the app rather than covering the field (`interactiveWidget: "resizes-content"` in `app/layout.tsx`), and on a phone Search and jump sits at the top of the screen. Search and jump opens above the assistant's panel.

On a phone, Pages is the full-screen `/pages` list, with New page and Import above the list; the Pages panel does not open there (`app/(hub)/layout.tsx`), and if the window narrows while it is open it fills the screen. A task or page peek fills the width without its resize edge or its Full screen button.

Below 641 pixels the page editor's gutter keeps only the block handle (blocks are added with /), so text gets the width.

On touch screens (`pointer: coarse`), a control marked `.tap-area` (the ⓘ of `InfoTip`, `Toggle`) answers a finger anywhere in at least 40 × 40 px around it without changing its look (not inside a sideways-scrolling strip, which would then scroll up and down).

It is opt-in, never a whole class of buttons or tabs: the zone is an `::after`, and a control that draws with its own `::after` (the selected Context tab's underline) would lose that drawing; and keyboard hints marked `.key-hint` are hidden where there is no hover. The floating Ask button hides while a dialog, the phone navigation, a sheet or full screen is open. On the Code tab, which has its own agent, the button and an open assistant panel step aside and come back as they were on any other tab.

The local browser regression `e2e/mobile-layout.mjs` covers 320, 390, 640, 768, 1024 and 1440 pixel widths against the in-memory API fixture `apps/hub-api/scripts/mobile-ui-fixture.ts`. It can include Ensemble Node through `NODE_WEB`; it never targets a hosted account.

`e2e/clean-surfaces.mjs` uses that fixture for help dismissal, compact task actions, persisted Today pins, project peek/full-page editing, blank-page creation and account-deletion guards on phones and desktop.

`e2e/draw-pen.mjs` drives the stylus ink layer (`components/ink`, [build doc](stylus-drawing-build.md#ink-layer-api)) with synthesised pen and touch input on the development-only harness `/dev/ink` (`app/dev/ink`, a 404 in production builds); `SHOTS=<dir>` saves screenshots. `e2e/draw-diagram.mjs` drives ink on the real diagram editor ([docs/21 Ink](21_BLOCK_DIAGRAMS_DSL.md#ink)) against a running API and web app, with `SESSION=<cookie>` for an account that has the drawings module on. `e2e/ink-budget.mjs` measures its stroke budget on the same harness, served by a production build made with `ENSEMBLE_INK_HARNESS=1` (which keeps the harness; a normal build answers `/dev/ink` with 404 and ships none of it). `e2e/annotate-pen.mjs` drives annotation on a file's screen ([32](32_FILES.md#annotate-a-pdf-a-picture-or-a-slide-deck)) on the development-only harness `/dev/annotate` (`app/dev/annotate`, a 404 in production builds). `e2e/write-like-me-asks.mjs` drives the person's ways to ask for writing and drawing in their own hand ([build doc D6](stylus-drawing-build.md#d6-ai-reading-drawings-and-drawing-like-the-person)) on a production build, against `apps/hub-api/scripts/like-me-e2e-api.ts` (the whole API on in-memory PGlite with a scripted model: the e2e writes the call it makes); `SHOTS=<dir>` saves screenshots.

### Read or dismiss a notice

Notices (`components/toast.tsx`) appear bottom centre, at most two at a time (a third pushes out the oldest; the same notice again replaces the earlier one), and close after 3 seconds, or 8 seconds when they carry an action such as Undo (`TOAST_MS`, `ACTION_TOAST_MS` in `lib/toast-bus.ts`); the accent bar runs down over that time.

Pointing at or focusing a notice pauses it, so Undo stays reachable; × closes it at once. A caller can ask for longer only for instructions that need reading (the PDF print fallback). A notice is only for what the screen does not already show: something failed, an Undo, a consequence or limit worth knowing (a link stopped working, the result lands in the bell, a computer was asked to stop), or the result of a sync or import.

Saving, copying, moving, assigning, approving, pushing or toggling something you can see change gets no notice.

Confirmations are specific to the action. Moving pages to Trash offers Undo; permanent deletion, account removal, sharing revocation and sensitive device permissions have their own confirmations. Ordinary autosave has none.

## 15. Waiting, previews and quiet status

Saving, waiting for a person, queued, active and failed each have their own indicator; reduced motion keeps them without animation. Error turns never enter model history. Pending proposals keep Apply; failed dependent work offers Retry remaining steps and is not labelled Applied.

## 1. Interaction principles

Tasks, pages and records keep one identity across views. Saved, pending, failed and completed states look different. Writing autosaves without calling a model; model sends, imports, approvals and irreversible actions are explicit. Drafts survive conflicts and errors. A queued job or a held assistant proposal is never shown as completed work.

Loading feedback uses the smallest affected region (`components/motion/loading.tsx`, `skeletons.tsx`, `slot.tsx`). Ordinary actions have a delayed local indicator; boards, Today, pages and plot frames preserve their structure. Initial failures replace loaders with Retry, while usable cached content remains visible through refresh failures. Next loading boundaries own route readiness.

Service outages, access failures, missing records and rate limits show short recovery messages. Initial workspace failures use `FailureScreen` (`components/load-error.tsx`) with Retry. Cached workspace content stays mounted during a later failure. The request client normalizes gateway HTML and runtime stacks, including Cloudflare tunnel responses, before they reach visible error copy (`lib/api.ts`).

Inline Ask on pages, tasks and comment threads shows a local wait. In the assistant, inline Ask and Code, the Ensemble mark indicates activity; streamed answers display their Markdown without a trailing caret. Assigned work animates in its focused detail, not in the assignment button. Queued work and requests waiting for a person stay still. Sizes and lifecycle: [Brand and motion](BRAND.md#motion). The top bar reads personal AI activity even when the optional Workspace module is hidden, distinguishes checking/unavailable from confirmed idle, and reconciles activity on lifecycle events and reconnects.

Activity events and ownership: [11](11_HOW_THE_ASSISTANT_WORKS.md).

## In the code

`apps/hub-web` implements the Hub browser UI loaded by the desktop shell. Settings is `app/(hub)/settings/page.tsx`.

### 5. State & data flow

React Query caches scoped API responses. SSE events invalidate/refetch queries and drive progress; they are not the database. Live editing has its own authority/version protocol (§13). Preferences hold layouts and UI choices; browser-only draft/position state is shorter-lived.

`lib/api.ts` centralizes requests and readable errors, including off-module errors. `lib/assistant-surface.ts` and view components publish bounded IDs, filters, selection and layout to the assistant; this context grants no authorization.

**Saves outside live documents.** The Hub keeps the last-read copy for task fields, people, projects, repositories, deliverables, manual meeting notes, skills, routines, plots, comments and preferences. Their ordinary saves send `_base`; row-locked writes merge disjoint fields and return 409 `SAVE_CONFLICT` for overlapping ones (`lib/save-conflict.ts`, `packages/shared-types/src/save-merge.ts`).

Nested objects merge by field; arrays and whole document blocks are compared as values. The dialog keeps both values until the person chooses. Keeping the saved value still applies non-conflicting changes, and a save with nothing changed against its `_base` keeps the stored value. A preference's `_base` is the copy its last save returned, not only the last list read: writes to one preference are sent one at a time (`put` and `deletePreference` in `lib/api.ts`), and a list read that started before a save finished does not replace it. Meeting and project editors keep pending drafts; settings keep theirs in session storage. `settings.changed` is account-private and refreshes the other windows.

Pages and task documents keep their live step/rebase protocol (§13); boards, diagrams and original files keep their revision/hash checks. Callers without `_base` retain their existing write contract.

### 6. API contract (hub-api → UI, abridged)

`apps/hub-api/scripts/route-inventory.json` (checked by `pnpm --filter @ensemble/hub-api route:inventory:check`) lists every registered route. This table groups the main entry points; files are under `apps/hub-api/src`. Sharing access is classed separately in `sharing/policy.ts`.

| Area | Routes / implementation |
| --- | --- |
| Inbound support email | `POST /api/email/inbound` accepts Resend `email.received` events, verifies the Svix signature over the raw body (five-minute timestamp tolerance), and deduplicates by Resend email ID. Returns 404 when disabled, 400 for invalid webhooks and 502 for retryable forwarding failures. No account session or space access; sharing class `open`. `routes/email-inbound.ts` |
| Shell and Today | `/api/shell` (account, open space, counts including `decisions` you can answer, `nodeApprovals` in the account's own space and `needsMe`, everything Needs me holds, `decidedForYouAt`, when Decided for you last got a question, modules, `hostCode`: whether this account may read this server's own Code and workspace folders), `/api/today/home` (with the merged calendar's `events`, `sync` and `calendarSources`); `routes/views.ts` |
| Open places | `GET /api/auth/places?surface=hub\|node\|desktop` (default `hub`); `POST /api/auth/places {id, seq, surface, accountId?}`; `POST /api/auth/places/continue {id, seq, surface, replace}` (`replace`: one listed window id or `"oldest"` in this app's pool); `POST /api/auth/places/release {id, seq, surface}`. Browser sessions only, sharing class `self`; `routes/active-places.ts`, §16 |
| Settings | `GET/PATCH /api/settings`; patches include `_base`, reads include `scope`. Overlapping guarded saves return 409 `SAVE_CONFLICT {current, patch, conflicts}`; `routes/settings.ts`, §3.9 |
| Calendar | `GET /api/calendar?from=&to=&tz=` (merged events with `sources`, each source's sync), `POST /api/calendar/sync`, `GET`/`POST /api/calendar/feeds`, `PATCH`/`DELETE /api/calendar/feeds/:id`; `routes/calendar.ts`, `calendar/*`, [03 §2.5](03_MODULE_CONTEXT_ENGINE.md#25-the-today-calendar) |
| Tasks and board | `/api/tasks`, `/api/tasks/:id`, `/api/tasks/:id/move`, `/pin`, `/reopen`, `/api/deliverables`, `/api/completed`; `routes/tasks.ts`, `board.ts`, `completed.ts` |
| Custom boards | `GET/POST /api/boards`, `GET/PATCH/DELETE /api/boards/:id`, `POST /api/boards/:id/pages` (`{ columnId, kind: "page" | "task" }`), `PUT /api/pages/:kind/:id/board`; `routes/page-boards.ts`, `pages/boards.ts`. Space viewers read; editors manage boards and membership |
| Board labels | `GET /api/labels?board=<id or ensemble>`, or `?task=`, `?page=`, `?deliverable=` for the list that item picks from → `{ board: { id, title }, labels: [{ id, name, color, count }] }`; `POST /api/labels` (`{ board, name, color? }`: 201, or 200 with the label the board already has by that name), `PATCH /api/labels/:id` (`{ name?, color? }`, 409 for a name the board has), `DELETE /api/labels/:id`; `routes/labels.ts`, `labels/board-labels.ts`. `PATCH /api/tasks/:id`, `PATCH /api/pages/:id` and `PATCH /api/deliverables/:id` take `labels` as names. Space viewers read; editors manage |
| Task documents | `/api/tasks/:id/page`, `/api/tasks/:id/page/collab`; `routes/tasks.ts`, `collab.ts` |
| Standalone pages | `/api/pages`, `/api/pages/:id`, `/api/pages/:id/collab`, `/api/pages/delete-many`, `/api/pages/:kind/:id/convert`; `routes/pages.ts` |
| Page history, copies, templates | `/api/page-versions`, `/api/page-versions/:id/restore`, `/api/pages/:id/duplicate`, `/api/pages/:id/template`, `/api/page-templates`, `/api/page-templates/:id/create`; `pages/version-routes.ts` |
| Comments and inline requests | `/api/pages/:kind/:id/comments`, `/api/comments/:id`, `/api/comments/:id/reply`, `/api/pages/:kind/:id/ensemble`, `/api/ensemble/replies`; `routes/comments.ts`, `ensemble.ts` |
| Context and entities | `/api/context/board`, `/api/context/graph` (`focus`, `depth`), `GET /api/context/item` (one record and its relations, [03 §5](03_MODULE_CONTEXT_ENGINE.md#5-shared-retrieval-and-briefs)), `GET /api/context/search` (the search box's `results`; with `kinds`, `near` or `limit` also the ranked `hits`), `/api/entities`, `/api/people`, `/api/people/:id/merge`, `/api/projects` (`DELETE /api/projects/:id` also removes, after 10 minutes in Trash, the Codex projects Ensemble made for it on the person's computers: `workspace/project-delete.ts`), `/api/repos`, `/api/artifacts`, `/api/preferences/:key`; `routes/context.ts`. `/api/project-links`; `routes/project-links.ts` |
| Morning brief/capture | `GET /api/brief/today` reads the built-in routine and latest reply without starting a turn; `/api/capture/preview`, `/api/capture`; `routes/cowork.ts` |
| Routines | `GET/POST /api/routines`, `PATCH/DELETE /api/routines/:id`, `POST /api/routines/:id/run`; `routes/routines.ts`; owner-only |
| Weekly recap | `GET /api/recap/week?date=YYYY-MM-DD` (the Monday–Sunday week containing the date, default this week, in the person's time zone): `done`, `decided`, `slipped`, `meetings`, `markdown` (finished items without a "(Done)" mark), `slippedTotal`, plus `narrative`, `stats`/`previous`, `days`, `rhythm` (7×24 active minutes), `surfaces`, `projects`, `highlights`, `ahead`, `agents`; `cowork/service.ts` (`weeklyRecap`), pure parts in `cowork/recap.ts`; `routes/cowork.ts` |
| Meetings | `/api/meetings/sessions` (`projectId` on create; `PATCH /api/meetings/sessions/:id` with `projectId` links or, with null, unlinks a project), `POST /api/meetings/sessions/:id/suggest`, `/api/meetings/imported?skip=`, `GET`/`PATCH`/`DELETE /api/meetings/notes/:id`, `POST /api/meetings/notes/:id/people`, `POST /api/meetings/notes/:id/suggest`, `POST /api/meetings/events/:id/prep` ([03 §4.3, §7](03_MODULE_CONTEXT_ENGINE.md#43-meeting-processing)), `POST /api/meetings/notes/:id/restore`, `POST /api/meetings/notes/:id/tasks`, `GET /api/meetings/sources`, `POST /api/meetings/transcripts/preview`, `POST /api/meetings/transcripts`, `POST /api/meetings/vendors/:vendor/import`, `GET /api/meetings/remote/:provider`, `POST /api/meetings/remote/:provider/import`, `POST /api/meetings/events/:id/transcript` ([03 §2.4](03_MODULE_CONTEXT_ENGINE.md#24-meeting-transcripts-files-pastes-teams-google-meet-and-zoom)); `routes/cowork.ts`, `meeting-notes.ts` |
| Needs me, reminders, notices | `/api/decisions` (the Hub asks with `?surface=hub`: every ask from the moment it is asked, with each run's and each node computer-tool question's `origin`, [35 §8.6](35_ENSEMBLE_NODE.md#86-cards-in-the-chat); `?status=auto`: Decided for you, each with its `link`), `/api/decisions/:id/decide`, `POST /api/decisions/:id/dismiss` (Decided for you), `/api/approvals` and `/api/approvals/:id/decide` (the `Approval` table; the Hub no longer calls them), `/api/node/approvals` (your nodes' cards from the moment they are asked, each with its `url`; empty outside your own space), `/api/tasks?needsMe=true` (undismissed waiting tasks), `/api/reminders`, `GET /api/notifications` (unread only, newest 60), `POST /api/notifications/:id/read`, `POST /api/notifications/read` (every unread one, or `{ ids }`); `routes/decisions.ts`, `misc.ts`, `board.ts`, `cowork.ts`, `tasks.ts` |
| Live updates | `/api/events` (SSE; `?client=` names the screen on a stream opened without a ticket), `/api/events/ticket`; `routes/misc.ts` |
| Settings/models | `/api/settings`, `/api/settings/modules`, `/api/models`, `/api/models/refresh`, `/api/models/test`, `/api/model-keys/:provider`; `routes/settings.ts`, `system.ts` |
| Spaces | `/api/spaces`, `/api/spaces/:id`, `/api/spaces/:id/switch`, `/api/spaces/settings/copy`, `/api/spaces/settings/sync`; `spaces/routes.ts`, [28 §3](28_ENSEMBLE_SPACES.md#3-routes) |
| Connectors | `/api/connectors/catalog`, `/api/connectors/:provider/start`, `/callback`, `/token`, `DELETE /api/connectors/:provider`, `PUT /api/connectors/:id/products`, `/api/connectors/apps`; `routes/connectors.ts`. `/api/connections/:id/sync`, `/api/fetch`; `routes/system.ts` |
| Vendor MCP | `/api/mcp-connections`, `/api/mcp-connections/:id`, `/api/mcp-connections/callback`, `/api/mcp-connections/:id/refresh-tools`; `routes/mcp-connections.ts` |
| Connected items | `/api/app-items/*`; operations in [31](31_CONNECTORS_IN_USE.md#6-api) |
| Files | `/api/documents` (`purpose: "page-image"` for images in pages, [32 §4](32_FILES.md#images-in-pages)), `/api/documents/:id`, `/original`, `/text`, `/content`, `/cells`, `/page`, `/style`, `/tags`, `/google-drive` (owner only); `routes/files.ts`. `/api/documents/import`; `routes/file-imports.ts` |
| Imports | `/api/imports/*`; preview/job/undo contract in [27](27_IMPORTS.md#6-api) |
| Plots and diagrams | `/api/plots/*`, `/api/diagrams/*`; `routes/plots.ts`, `diagrams.ts`, [20](20_PLOTS_DESIGN.md) |
| Drawings (ink) | `GET`/`POST /api/drawings/:kind/:id` (the target's drawing document, or make it; `:kind` is `page`, `task`, `project`, `meeting`, `diagram`, `file` or `whiteboard`), `PATCH /api/drawings/:kind/:id` (`{ background }`, the paper behind the ink; not for files), `GET …/pages/:pageId`, `GET …/pages/:pageId/elements?since=`, `POST …/pages/:pageId/elements` (the element write); the `drawing.changed` notice on `/api/events`; `routes/drawings.ts`, `drawings/store.ts`, the `drawings` module ([stylus plan](stylus-drawing-feature-plan.md#drawings-api-and-sync)) |
| Drawing style | `GET`/`PUT`/`DELETE /api/drawings/style`: the account's style profile (pen habits and handwriting glyphs, checked by `validateStyleProfile`), `personal` in a shared space. `PUT` needs the account's handwriting switch (403 otherwise) and names the `version` it replaces (0 for a first save; 409 when another save landed first); `GET`, `PUT` and `DELETE` take a signed-in page, the desktop app or the phone only (never another key), `PUT` and `DELETE` with a rate limit per account. Turning the switch off deletes the profile. `GET` also gives `learning` (the last learning pass, a coming one, the glyph keys it added); `POST /api/drawings/style/learn` is Learn now: 202 at once, the pass in the background (`learning.running`, then `learning.attempt`), 6 an hour per account (`drawings/style-learning.ts`). `routes/drawing-style.ts`, the `drawings` module ([stylus build D6](stylus-drawing-build.md#d6-ai-reading-drawings-and-drawing-like-the-person)) |
| Whiteboards | `GET`/`POST /api/whiteboards` (list, `?archived=1`; make), `GET`/`PATCH /api/whiteboards/:id` (rename, archive, restore, background), `PUT`/`GET /api/whiteboards/:id/files/:fileId` (pictures, PNG/JPEG/GIF/WebP under their SHA-256), `PUT`/`GET /api/whiteboards/:id/thumbnail`, `POST /api/whiteboards/:id/watch` (this screen on the board, and a place to draw for up to five people), `…/pointer` and `…/live` (cursors and strokes in progress, to that board's screens only); the `whiteboard` and `whiteboard.live` (who is on a board, for the lists) events and the `drawing.pointer`, `drawing.live` and `drawing.watchers` frames; `routes/whiteboards.ts`, `drawings/whiteboards.ts` ([stylus plan](stylus-drawing-feature-plan.md#whiteboard)) |
| Skills | `/api/skills` (`?view=list` without bodies), `/api/skills/:id` (`DELETE` to Trash, with Undo), `/restore`; library skills: `POST /api/skills/library`, `POST /api/skills/:id/update`, `POST /api/skills/:id/replace`, `PATCH /api/skills/:id/upstream`, and `POST /api/bridge/write/skills` for `ensemble skills add` ([04 §9](04_MODULE_SKILL_FORGE.md#9-library-skills)); `routes/skills.ts`, `skills/library.ts`. For editors and computers: `GET /api/bridge/skills/manifest` (`ETag`, `304`), `GET /api/bridge/skills/:id/body`, `GET /api/bridge/skills/find`, `GET /api/bridge/skills/:id/load`, and the device token's `GET /api/devices/self/skills/manifest` and `/skills/:id/body`; `skills/routes.ts` ([Context Bridge §5.7](CONTEXT_BRIDGE.md#57-keeping-skill-copies-in-step), [26 §3.1](26_CLI.md#31-your-skills-on-this-computer)) |
| Roles | `GET`/`POST /api/roles` (list; create, or from a catalog template with `templateId`), `PATCH`/`DELETE /api/roles/:id` (edit with `_base`; to Trash with Undo), `POST /api/roles/reorder`; `routes/roles.ts`, the `skills` module ([04 §8](04_MODULE_SKILL_FORGE.md#8-roles)) |
| Runs/metrics | `/api/runs?take=&skip=` (a team's step names its lead's run, `parentRunId`, and its `role`; a lead's turn has `team`; a run a node started has `node: {node, href}`, its face and its chat, [35 §8.19](35_ENSEMBLE_NODE.md#819-sessions-in-the-agents-tab-implementation-reference)), `/api/runs/:id` (with `node` too), `DELETE /api/runs/:id` and `POST /api/runs/:id/restore`, `/api/runs/:id/feedback`, `/api/metrics/summary?provider=<id>&days=14` (1–90 days), `/api/ledger/verify`; `routes/runs.ts`. `/api/metrics/credits`; `routes/included.ts` |
| Interaction log | `POST /api/telemetry` (the Hub's own usage events, signed-in browser sessions only; [07 §1.3](07_MODULE_GOVERNANCE_AUDIT_METRICS.md#13-the-operators-interaction-log-and-dashboards)); `analytics/telemetry.ts` |
| Keys | `GET/POST /api/tokens`, `PATCH /api/tokens/:id` (a Context Bridge key's switched-off tools, from a signed-in page), `DELETE /api/tokens/:id`; the account's phone keys are listed and revoked from any space it owns; `routes/auth.ts` |
| Assistant | `/api/assistant/tools`, `/conversations`, `/conversations/:id/messages`, `/turn`, `/apply`, `/conversations/:id/stop`, `PATCH /conversations/:id` (the chat's switched-off tools), `DELETE /conversations/:id` (also drops the chat's agent session on the person's computers); `GET /api/tools` (owner only), the Tools picker's catalog of connected apps and their tools ([Context Bridge §5.5](CONTEXT_BRIDGE.md#55-choosing-which-apps-an-agent-may-use)); `routes/assistant.ts`, `assistant/delete-chat.ts`, `assistant/tool-catalog.ts` |
| Layouts | `/api/layouts/:surface`, `/api/layouts/:surface/reset`; `routes/layouts.ts` (native desks use preferences instead) |
| Shelf subscriptions | `GET /api/subscriptions?view=shelf`: up to two signed-in provider IDs for the owner, ordered by finished agent jobs in this space over the past 30 days. `subscriptions/routes.ts` |
| Plan usage | `GET /api/subscriptions/usage[?deviceId=]`: each signed-in AI plan's latest usage windows on the person's own online computers, with Ensemble's runs' share; `POST /api/subscriptions/usage/refresh {deviceId}`: that computer reads them again (at most once a minute). Class `personal`; `subscriptions/routes.ts`, `subscriptions/usage-view.ts` ([30 §8.1](30_ENGINES.md#81-your-plans-usage-implementation-reference)) |
| Workspace/agent | `/api/workspace` (the queue, the waiting jobs and the last 14 days' `stopped` and `completed`, which the CLI's live view lists; `?live=1` live jobs only, for Runs), `/api/agent/cancel-queued`, `/api/agent/assign` (a task assigned to a team answers with the lead's `threadId`; `GET /api/agent/jobs?taskId=` adds the task's `team`), `/api/agent/sessions` and job/control routes; `routes/agents.ts`, `job-files.ts`. The Code tab agent's threads: `/api/agent/threads`, `/api/agent/threads/:id`, `/api/agent/threads/:id/save` (keep a reply on a page, a task, meeting notes or a deliverable), `/api/agent/threads/:id/steer` (a message while a turn works), `/api/agent/threads/:id/fork` (a new thread from a turn, in a new session with a handoff record), `/api/agent/threads/:id/watch` (an open thread answers its own requests; per screen with `client`), `/api/agent/code-presence` (the Code tab is in front of the person, so a thread's turn does not notify), `/api/agent/threads?bin=1` and `/api/agent/threads/:id/restore` (the 7-day Bin; `DELETE /api/agent/threads/:id` deletes one for good), `/api/agent/threads/:id/team/stop` (stops a lead's roles and an unfinished wake of it; a lead's thread lists its `children`, `plan` and `reports`, a child its `parent` and `role`); `routes/code-threads.ts` ([16 §9](16_CODE_TAB.md#9-the-agent), [Work as a team](16_CODE_TAB.md#work-as-a-team)); `/api/agent/projects` (`GET`, `POST` by name or id) and `/api/agent/projects/:id` (`PATCH` its folder or its team, `DELETE` off the sidebar): the Agents sidebar's Ensemble projects, `routes/code-projects.ts` |
| Node sessions in the Agents tab | `GET /api/node/agents-tab`, `POST /api/node/sessions/:id/continue {message}`, `POST /api/node/agent-threads/:id/hand-over {nodeId, mode, note?}`: the sessions a node manages, taking one back as a thread, handing a thread to a node; `routes` in `node/session-routes.ts`, [35 §8.19](35_ENSEMBLE_NODE.md#819-sessions-in-the-agents-tab-implementation-reference). |
| Node session deletion | `DELETE /api/node/sessions/:id {confirmed:true}`: owner's browser only; stops work and requires native-agent deletion acknowledgement on the computer. Project files stay; [35 §8.9](35_ENSEMBLE_NODE.md#89-session-control-from-the-card). |
| Code/terminal | `routes/code*.ts`, `terminal*.ts`; [16](16_CODE_TAB.md), [25](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md) |
| Trash/data | `/api/deleted`, `/api/deleted/restore`, `/api/deleted/empty`, `/api/data/delete`; `routes/system.ts` |
| Undo/redo | `/api/undo`, `/api/redo`; `routes/misc.ts`, `lib/undo.ts` |
| Sharing/presence | `sharing/routes.ts`; [29](29_SHARING.md#6-routes) |
| Device login/editor MCP | `routes/cli-auth.ts` (scopes `mcp`, `runner`, `web`, `transfer`, and `mobile` alone for the phone app, [26 §4](26_CLI.md#sign-in-the-phone-app); approval takes `canWrite`, `canUseApps`; `GET /api/auth/handoff?code=` turns the desktop app's one-time code into a session), `routes/mcp.ts`; `POST /api/connect/token` (`{name?, canWrite, canUseApps}`), `GET /api/connect/bridge`; `routes/connect.ts`; the Context Bridge's `/api/bridge/*` reads, `GET /api/bridge/whoami`, `GET /api/bridge/spaces`, `GET /api/bridge/files` (`q`, `on`, `limit`, `offset`), `GET /api/bridge/files/:id` (`text`, `offset`, `limit`, `original`), `GET /api/bridge/files/:id/original`, `GET /api/bridge/actions`, `GET /api/bridge/apps`, `POST /api/bridge/act/:name`, `/api/bridge/write/tasks` and `/api/bridge/write/files`, and `x-ensemble-space` naming another space a bridge, full or mobile key's account owns; `bridge/routes.ts`, `bridge/write-routes.ts`, `bridge/action-routes.ts`, `bridge/actions.ts`, `bridge/files.ts`, `bridge/spaces.ts` ([CONTEXT_BRIDGE](CONTEXT_BRIDGE.md)); [26](26_CLI.md) |
| MCP OAuth | `GET /.well-known/oauth-protected-resource`, `/mcp` suffix alias, `GET /.well-known/oauth-authorization-server`, `GET /oauth/authorize`, `POST /oauth/register`, `/oauth/token`, `/oauth/revoke`; protocol endpoints with their own client/code checks. `GET /.well-known/openai-apps-challenge` returns the configured public plaintext domain proof or 404. `GET/POST /api/mcp-oauth/consent`, `GET /api/mcp-oauth/connections`, `PATCH /api/mcp-oauth/connections/:id` (the app's switched-off tools), `DELETE /api/mcp-oauth/connections/:id`; signed-in browser, account-personal class, origin/CSRF on mutations. `routes/mcp-oauth.ts`, `mcp-oauth/*` |
| Desktop app | Account server: `GET /api/transfer`, `POST /api/transfer/rows`, `POST /api/transfer/finish` (a `transfer` key only; `transfer/routes.ts`). The computer's own runtime: `GET /api/desktop/account`, `POST /api/desktop/mode`, `POST /api/desktop/account/sign-in`, `/cancel`, `/handoff`, `GET /api/desktop/mcp` (launch token only) and the public `GET /api/desktop/connected`; `desktop/account.ts`, [DESKTOP](DESKTOP.md) §1 |
| Ensemble Node | `/api/node/*` (nodes and their memories `/api/node/nodes/:id/memory`, crews, rooms, messages, approvals and `GET /api/node/approvals` (a node's cards for its owner, from the moment they are asked) for Needs me, `POST /api/node/rooms/:id/watch` (a room open in front of the person, per screen with `client`: asks there hold their urgent alert a minute), `GET /api/node/assignable` for a task's owner field, `GET /api/node/shelf` for the Nodes shelf item (`node/shelf.ts`), plans, runs, activity, events, run and capture evidence with `POST /api/node/evidence/:id/release`, a run's live view `GET /api/node/live/:jobId`, takeovers and live views of a node's terminal or tab `/api/node/takeovers`, a turn's trace, outcome, placement and decisions for its node's owner `GET /api/node/turns/:turnId/trace`); originals `/api/node/files`, `/open`, `/target` and `/query`, account editor themes `/api/node/themes/current`, directory `/search` and `/openvsx`, selected-line node/session questions; and `GET /api/bridge/node`. `node/routes.ts`, `node/file-workspace.ts`, `node/file-routing.ts`, `node/editor-theme.ts`, `evidence/routes.ts`, `devices/live.ts`, `node/takeover-routes.ts`, `node/trace-routes.ts`, [35](35_ENSEMBLE_NODE.md#9-routes) |

Internal service routes need internal credentials; device routes need a scoped device token. Neither bypasses an app's normal authorization. File bytes, model keys and cookie/session headers never go into model prompts.

### 7. Component ownership

`components/editor`, `pages`, `task` and `comments` own documents; `board`, `desk`, `widgets`, `context` and `today` own work views; `assistant` owns chat/proposals; `agent`, `needs-me`, `code` own execution/review; `settings`, `connectors`, `sharing` own account/app controls. Shared primitives live in `components/ui.tsx`; shared models/validation in `packages/shared-types`.

### 8. Visual style

`packages/brand` owns marks, palettes and motion ([BRAND](BRAND.md)). Reduced motion is independent of theme. Menus and dialogs opened from the floating assistant sit on a layer above it, so model and mention menus stay clickable.

Mentions use one chip everywhere: pages, sent assistant messages and comments (`.mention` in `app/globals.css`, `components/mentions/mention-chip.tsx`). Each kind takes its hue from the `--kind-*` tokens, mixed soft and tuned for light and dark, so it reads under every color theme; the chip is inline and does not change line height.

Text boxes with the @ menu (assistant composer, comments, Quick capture) use `components/mentions/mention-field.tsx`: a copy of the text behind the transparent box tints picked mentions, a bare `@people:` prefix and the token being picked, while caret, selection, undo and IME stay native. Pages (`@page:`, a page on no task) and meeting notes (`@meeting:`) can be mentioned as well as tasks, people, projects, files and the rest (`/api/entities`).

Addresses in text are links.

`lib/linkify.ts` finds http(s) URLs, `www.` hosts, email addresses and Ensemble's record handles (`ensemble://<kind>/<id>`; no other schemes), trimming sentence punctuation and unbalanced closing brackets; `components/linkified-text.tsx` renders them in raw text (sent assistant messages, run trace errors and tool input and output, live job logs and events, plain task short descriptions, plain-text files, app item text, Morning brief, approval previews). Live job logs, run trace input and output and plain-text files keep every address as written (`plain`): a record or Hub address there is an underlined link that opens in this window.

Links to Ensemble's own records show as chips of the mention family (`lib/ensemble-links.ts`, `components/ensemble-link.tsx`, `.record-link` in `app/globals.css`), in `MarkdownText` and raw text alike:

| Written | Shows | Opens |
|---|---|---|
| `ensemble://<kind>/<id>`, bare or as a Markdown link's target | The kind's icon and the record's title | The record's Hub page (`refPath`; a person in Context's side peek, a repository in Repos, a board on Boards) |
| A Hub path that opens one record (`/tasks/<id>`, `/pages/<id>`, `/projects/<id>`, `/files/<id>`, `/diagrams/<id>`, `/plots/<id>`, with or without a trailing `/`, or a tile, `/board?board=`, `/meetings?note=` or `?session=`, `/context?person=` or `?repo=`, `/today?deliverable=`, `/skills?skill=`, `?peek=<id>&kind=` on a Hub screen), relative or on this Hub's own origin | The same chip | The record's own Hub page, as in the row above; meeting notes keep `?note=`. A path under those routes without a record's id (`/tasks/abc123`, `/pages/new`) stays an ordinary link |
| Another page of this Hub, bare (`https://<this hub>/settings?tab=connections`) | Ensemble's mark and the section's name | That page, without `openSpace`, `peek`, `kind` or `match`; a named Markdown link stays words |
| This environment's Ensemble Node site (the Nodes shelf's `nodeUrl`, else the hosted pair: app with node, test with node-test), a Hub `/nodes` path or `ensemble://room/<id>` | A Node chat chip | The Nodes tab, your own space's from a space shared with you, Node's site from the desktop app (`node-link.tsx`) |
| Ensemble's other hosted environment (`app.ensemblework.com`, `test.ensemblework.com` and their Node sites, when this Hub is not that one) | The kind's icon, "Task on test.ensemblework.com", an arrow | That environment, in a new tab; never rewritten to this one |

A chip's in-app address, and that of the Agents tab's record cards and Linked work (`recordLinks` in `lib/code-agent.ts`), is never the address as written: it is rebuilt from the record's kind and id (a uuid; a plot tile `<plot>/<tile>`), or from the Hub screen's own path, and checked to be one path on this origin (`hubHref`); anything else stays an ordinary link or text. The writer's words stay on the chip when they name the record; a bare address, an id, the kind alone or words like "here" show the record's title. Titles come from the @ menu's record list (`GET /api/entities`, one cached request for every link on screen, indexed once) and the boards list; a record not in them (an older one, a dropped task, one in Trash) is asked for once by itself (`GET /api/context/item` with one small relation, or the diagram, the plot space of a tile, or the skill), at most three at a time and twelve per message. While a reply is still streaming nothing is asked for by itself and nothing shows as unavailable. Until a title is known the chip shows the kind and the start of the id. A task's icon shows its status, in the board's words. A record this space does not have (in Trash, in another space, not shared) shows a quiet chip with "unavailable" after its words; it is not a link but a button whose accessible description says why, shown on screen on hover, focus, tap or click (a click keeps it open; Escape, leaving it or a tap elsewhere closes it). A long title is cut short on one line, with the whole title and the kind in the tooltip; the accessible name starts with the words on the chip, then the record's title when it differs, its kind and status. A kind has one icon everywhere: chips, cards, the @ menu and the Agents tab (`kindIcon`). A paragraph that is only one record link is a one-line card with the kind and status, except in an Agents tab reply, which lists its records as cards under it ([16](16_CODE_TAB.md)).

A plain click on a chip opens it in this window with the Hub's router, the same in a browser tab and in the desktop app, and the assistant stays open or closes as for any in-app link. Cmd, Ctrl, Shift and middle clicks keep the browser's own behaviour, since every chip has a real `href`. Any other web address opens in a new tab with `noopener noreferrer`. In a shared item or public link a record chip is not a link.

`MarkdownText` (assistant replies, Code tab agent replies, run output and reasoning, meeting recaps and AI summaries, shared meetings and skills, Markdown files) draws `$…$` and `$$…$$` with the page equations' rules and KaTeX (`components/math-text.tsx`), display equations under list items included. A task's short description or a project's summary that reads as Markdown shows formatted while it is not being edited (`components/pages/human-description.tsx`). Previews that show a line or two (Context cards, graph details, project and meeting cards, recap and Today tiles, notifications, search results) show Markdown as plain text (`markdownPlainText`). It also links bare and `<…>` addresses, but not inside code, with Ensemble's record links as the chips above. Other web addresses open in a new tab with `noopener noreferrer`; in-app paths stay in the tab. Clicking a link inside a clickable row or click-to-edit field opens only the link.

### 9. Tests

`pnpm --filter @ensemble/hub-web test` plus the relevant API tests cover behaviour changes. Browser scripts in `apps/hub-web/e2e` and `apps/hub-web/scripts` have their own prerequisites. The route inventory check covers registered endpoints, not every happy path.

### Public documentation API

`POST /api/docs/ask` answers questions from published docs only, with optional account-owned docs history. It creates no Hub chat and uses a separate rate-limited allowance. Optional browser sign-in saves history only in the docs chat; `/api/docs/session`, `/api/docs/chats`, `/api/docs/history` and `/api/docs/logout` validate the account session directly and never inherit a space, share or API-key identity. Its docs access class bypasses workspace identity and sharing resolution; other routes keep their existing sharing classes. See [Public documentation](40_PUBLIC_DOCUMENTATION.md#4-ask-the-docs).
