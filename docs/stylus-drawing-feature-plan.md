# Stylus-first drawing

Status: the original plan, kept for its research. The drawing surfaces it describes are now built in this repository behind the `drawings` optional module: ink in pages and diagrams, the Whiteboard tab, annotation over the file viewers, handwriting reading and drawing in the person's style (steps W1 to W8 of the build decisions). The phone and iPad app work lives in `ensemblework/ensemble-app`. Where this plan and the code differ, the code wins. The build follows [stylus-drawing-build.md](stylus-drawing-build.md), which changes several surfaces below (ink inside pages and the `/diagrams` canvas, a Whiteboard tab, annotation over the existing viewers) and wins where the two differ. It says where the feature sits in this repository, what each surface must do, what `@excalidraw/excalidraw` already provides, and what Ensemble has to build around it.

The client is the Ensemble Hub (`@ensemble/hub-web`, `apps/hub-web`) at [https://app.ensemblework.com](https://app.ensemblework.com). The Ensemble Node website (`https://node.ensemblework.com`, the separate `ensemblework/ensemble-node` repository) is framed in the Hub at `/nodes` by `apps/hub-web/components/nodes/node-frame-host.tsx`. This plan does not add the canvas to that site. There is no `apps/node-web` package and no `@ensemble-node/web` package here. What Node and the phone app (`ensemblework/ensemble-app`) need is in [Other repositories](#other-repositories-ensemble-node-and-ensemble-app).

### What the review changed

The first draft was checked against `main` of all three repositories and against the current `@excalidraw/excalidraw` release. The surfaces and goals are unchanged. These parts of the system design changed, each for a reason found in the code:

| Change | Why |
| --- | --- |
| Pages store one row per Excalidraw element, and saves send only the elements that changed ([Persistence](#persistence-and-data-model)) | hub-api refuses JSON bodies over 4 MiB (`bodyLimit` in `apps/hub-api/src/app.ts`). A dense notes page passes that as one scene. Element rows also make autosave and live collaboration one write path, so a second Hub tab merges instead of raising a conflict copy |
| Element merge, validation, and the scene helpers move to a shared package, `packages/drawing` (`@ensemble/drawing`) | The server has to merge and validate the same elements the client produces. A helper only in `apps/hub-web/lib/draw.ts` cannot be imported by hub-api |
| Drawing binaries, thumbnails, and snapshots are not Files rows ([Binaries](#binaries-thumbnails-and-snapshots)) | A hosted account has 20 files and 100 MB in total (`apps/hub-api/src/lib/hosted-limits.ts`). `Document` has no hidden flag, so every thumbnail would fill the Files grid, run text extraction, and count against that allowance |
| Annotation backgrounds are rendered from the original file when the page opens, not uploaded ([Annotation backgrounds](#4-annotation-backgrounds)) | The original is already stored. A copy per page doubles storage, and it can go stale when the file is edited |
| Text-ink attachments live in each stroke's `customData`, not in a separate column | `customData` is part of the element, so undo, copy, collaboration, and saves carry it with no second sync |
| The viewport is per person and stays in the browser. The page row keeps only shared settings | On a shared board, one person's zoom must not move everyone else's |
| Unsent changes wait in an IndexedDB outbox ([Autosave](#autosave)) | A `keepalive` request is capped at 48 KB (`apps/hub-web/lib/api.ts`), so leaving the page cannot flush a big save. iPad Safari also discards background tabs |
| Routes are `/draw` and `/draw/[pageId]` only ([Routes](#routes-and-the-desktop-export)) | `lib/app-routes.ts` allows one segment under a route, and the desktop export serves a `_` placeholder only for two-part paths. `/draw/annotate/[fileId]` would 404 |
| Live collaboration is decided: POST element batches up, a small change notice down on the existing `/api/events` stream, then fetch what changed ([Collaboration](#collaboration)) | There is no WebSocket server in hub-api, the desktop shell patches `fetch` and `EventSource` but not `WebSocket`, and page co-editing already works this way on the single API process |
| A per-space module, `drawings`, is the flag | `OPTIONAL_MODULES` in `packages/shared-types/src/modules.ts` already hides a module's sidebar links and makes its routes 404 |
| New sections: [Security](#security), [Search and agents](#search-and-agents), [Other repositories](#other-repositories-ensemble-node-and-ensemble-app), and a "Done when" list on every milestone | Shared boards accept other people's elements. Drawings must be findable and readable by nodes. Node and the phone app need their own steps |

## Overview and goals

`apps/hub-web` is a Next.js 15 App Router client (React 19, TypeScript, Tailwind 3, TanStack Query 5) in a pnpm workspace (`pnpm@12.6.0`, Node 22). `apps/hub-web/package.json` has `next@^15.5.4`, `react@^19.1.1`, `tailwindcss@^3.4.17`, and `@tanstack/react-query@^5.87.4`. `pnpm dev` serves the web app on port 3000. The web app has no health route of its own; `next.config.ts` rewrites `/health` to hub-api. On the web build, `apps/hub-web/next.config.ts` rewrites `/api/:path*` to hub-api (`NEXT_PUBLIC_HUB_API`, production `https://api.ensemblework.com`), and ordinary calls go same-origin through it (`apps/hub-web/lib/api.ts`). The live stream does not: the client gets a one-use ticket from `POST /api/events/ticket`, then opens `EventSource` straight to `NEXT_PUBLIC_HUB_API` because Vercel cuts proxied streams at about 120 seconds (`apps/hub-web/lib/events.ts`, `components/live.tsx`). The session cookie is the Hub session (`apps/hub-api/src/lib/auth.ts`, `lib/cookie.ts`): `HttpOnly`, `SameSite=Lax`, `Domain=ensemblework.com` in production.

Persistence, auth, and live events are in this same repository: `apps/hub-api` (`@ensemble/hub-api`, Fastify, Prisma, PostgreSQL, Redis), described in [01 · Stack and environment](01_TECH_STACK_AND_ENVIRONMENT.md) and [02 · Hub](02_MODULE_INTERACTION_HUB_UI.md). There is no `01_IMPLEMENTATION_GUIDE.md` and no `02_TECH_STACK_AND_ENVIRONMENT.md`. Account export and deletion are [07 · Governance](07_MODULE_GOVERNANCE_AUDIT_METRICS.md). Spaces are [28](28_ENSEMBLE_SPACES.md). Sharing and live presence are [29](29_SHARING.md). Files are [32](32_FILES.md).

The desktop app and the CLI run the same API on PGlite with an in-memory Redis stand-in (`apps/hub-api/src/lib/memory-redis.ts`). A drawing schema has to work there as well as on hosted Postgres. The desktop app bundles a static export of hub-web (`ENSEMBLE_DESKTOP_EXPORT=1` gives `output: "export"`, built by `scripts/export-desktop-web.mjs` into `apps/hub-web/out`, shipped as `web/` in `tauri.conf.json`). That build has no Next server, no rewrites, and no middleware. An injected script (`apps/desktop/src-tauri/src/site.rs`) rewrites `fetch`, `EventSource`, and `XMLHttpRequest` to the local API and adds the bearer token. It does not patch `WebSocket`. Any hub-web or API change reaches desktop users only through a desktop release.

Hosted hub-api is one process on one machine (`infra/deploy/ensemble-api.service`). `sseHub` is an in-process `EventEmitter`, and page co-editing already relies on that (`apps/hub-api/src/pages/collab.ts`: "production runs one API process").

Stylus drawing is a new surface on the Hub. The editor is the published React component `@excalidraw/excalidraw` (MIT), added as a dependency of `@ensemble/hub-web`. The current stable release is 0.18.1, a security fix on top of 0.18.0. Its peer range is `react ^17.0.2 || ^18.2.0 || ^19.0.0`, so the Hub's React 19.1 is accepted. Several things this plan would like exist only in the unreleased `next` snapshots (lasso, a controlled `activeTool` prop, pen stroke variability), and a partial eraser is still an open upstream PR. The `next` snapshots also rename `excalidrawAPI` and replace the export helpers. The plan pins 0.18.1 and keeps every call into the package in one adapter module, so a later upgrade changes one file ([Excalidraw integration](#excalidraw-integration)). Ensemble does not fork Excalidraw. One engine serves four surfaces. Each surface passes its own configuration into a fresh instance: `UIOptions`, initial `appState` (including the active tool), hidden tools where the pinned release allows it, and a host toolbar through Excalidraw's render props and children.

People draw with a stylus first: Apple Pencil, Samsung S Pen, and other tablet pens that the browser exposes as pointer events with `pointerType === "pen"` and a pressure value. A mouse, trackpad, or finger still works. Stylus-only chrome stays hidden until a pen is actually present (see [Typed text and ink](#typed-text-and-ink-on-one-canvas)).

### Goals

- A person can keep a notebook of drawing pages, each page one Excalidraw scene, listed with order, title, and thumbnail.
- On a page they can type real text and draw ink in the same scene, then circle or underline that text with the pen. Text stays an object. Ink annotates it. Moving the text carries the ink that belongs to it.
- The same component, configured per surface, also covers hand-drawn diagrams, a freeform collaborative board, and annotation of a PDF, image, or slide deck.
- Scenes persist in Ensemble's own storage (hub-api, with drawing binaries in drawing storage, not in the person's Files), with autosave that merges element by element, so two tabs and, later, two people never overwrite each other's strokes.
- The drawing code loads only in the browser, the same way the PDF, Word, and slide viewers already do.
- Drawings are findable in Hub search, readable by the assistant and by nodes, and openable from Node and the phone app ([Search and agents](#search-and-agents), [Other repositories](#other-repositories-ensemble-node-and-ensemble-app)).

### Non-goals

- Forking Excalidraw, or copying its collab server (the Firebase/`excalidraw-room` example upstream).
- Editing the bytes of a PDF, image, or slide. Annotation is an ink layer over a picture of the page.
- Word documents (`.doc`, `.docx`) and anything else the docx viewer handles. Annotation does not apply to them.
- A second ink canvas stacked above the Hub page editor, a contenteditable note, or a page body. Typed text and ink share one Excalidraw scene.
- Replacing Hub pages. A page is a `TaskPage` row (`task_pages`) edited by the TipTap block editor (`apps/hub-web/components/editor/block-editor.tsx`, opened from `apps/hub-web/components/pages/note-page.tsx` at `/pages/[id]`). Those stay block documents. A drawing page is a new record. It is not stored in `TaskPage.content`.
- Replacing block diagrams. `/diagrams` is the block-diagram DSL (`@ensemble/block-diagrams`, `apps/hub-web/components/diagrams/editor.tsx`, `BlockDiagram` in Prisma). The hand-drawn diagram surface does not mount inside that editor and does not write its `source`.
- Nodes writing scenes in the first milestones. Reading is in scope from milestone 1 through the same actions the assistant uses ([Search and agents](#search-and-agents)). The canvas does not move into the Node website: Node links into the Hub's `/draw` routes ([Other repositories](#other-repositories-ensemble-node-and-ensemble-app)).
- Putting scene tables under `/api/node`. That prefix is the Ensemble Node module (`apps/hub-api/src/node/`). Drawing is Hub content, next to pages and diagrams.

### Where this lives

None of the draw files exist yet. Paths below follow the folders this app already uses. They are the proposed place to add them, not files to look up today.

| Piece | Path |
| --- | --- |
| Dependency | `apps/hub-web/package.json` (`@excalidraw/excalidraw`, exact version `0.18.1`) |
| Adapter, the only module that imports the package | `apps/hub-web/components/whiteboard/excalidraw-canvas.tsx` (`"use client"`), loaded with `next/dynamic` and `ssr: false` from a client file (`components/whiteboard/load.ts`, `whiteboard-editor.tsx`). File viewers today use `React.lazy` inside the client module `apps/hub-web/components/files/file-preview.tsx`. That is not enough for Excalidraw: App Router still pre-renders a client module unless the dynamic import opts out of SSR |
| Pure drawing logic shared by web and API: stored element shape, merge rule, validation, `attachmentForStroke`, surface configs, Format X builders | new workspace package `packages/drawing` (`@ensemble/drawing`), no dependency on `@excalidraw/excalidraw`, added to `transpilePackages` beside `@ensemble/block-diagrams`. Tests in `packages/drawing/src/*.test.ts` |
| Hub-only helpers (pen detection, the outbox, thumbnail scheduling) | `apps/hub-web/lib/draw/*.ts`, tests listed by hand in the hub-web `test` script. That script names about 300 files explicitly and has no glob |
| Drawing home and editor | `apps/hub-web/app/(hub)/draw/page.tsx` and `apps/hub-web/app/(hub)/draw/[pageId]/page.tsx` plus `[pageId]/layout.tsx` with the desktop placeholder ([Routes](#routes-and-the-desktop-export)) |
| Annotation of a file | no route of its own. An Annotate action on `apps/hub-web/components/files/file-screen.tsx` (the `/files/[id]` toolbar) finds or creates the annotation document, then opens `/draw/<pageId>` |
| Workspace menu entry | a new destination in `apps/hub-web/components/shell/sidebar.tsx` (`TABS` and `SHELF_TOOLS`, beside Diagrams, Plots, and Files) and in `apps/hub-web/components/shell/navigation-destinations.ts`, shown only when the space has the `drawings` module. There is no `components/shell.tsx`, and there is no Sessions item. Routines is one of the existing sidebar tabs (`/routines`) |
| Flag | a `drawings` entry in `OPTIONAL_MODULES` (`packages/shared-types/src/modules.ts`). A space's module set is fail-closed, so leaving `drawings` out of every template and out of `FULL_MODULE_SET` keeps it off by default. That alone is not a gate: the Features section (`apps/hub-web/components/features/section.tsx`) offers a switch for every optional module except `workspace`, and `setOwnModule` (`apps/hub-api/src/lib/own-modules.ts`) lets any owner turn one on. Until launch, `drawings` is left out of that section and refused by `setOwnModule`, and test spaces get it from an admin script. Launch adds its `FEATURES` copy (`@ensemble/shared-types/features`) and the switch. `moduleForPath` maps `/draw` and `/api/drawings` to it, so the server returns 404 and the sidebar hides the link while it is off (`apps/hub-api/src/app.ts`, `sidebar.tsx`) |
| API client | `apps/hub-web/lib/api-draw.ts`, beside `apps/hub-web/lib/api-files.ts`. There is no `lib/hooks.ts`. TanStack Query is called from components, as `apps/hub-web/components/files/use-file.ts` does for files. Scene bodies stay out of the query cache |
| API | `apps/hub-api/src/routes/drawings.ts` and `apps/hub-api/src/drawings/` (store, merge, blobs). A new route is owner-only until it is classed in `apps/hub-api/src/sharing/policy.ts`. Every new route goes in both inventories: `apps/hub-api/scripts/route-inventory.json` (`route:inventory:check`, checked by `policy.test.ts`) and `apps/hub-api/src/test/route-coverage.ts` (`test:inventory:check`) |
| Assistant and MCP actions | `apps/hub-api/src/assistant/tools/drawings.ts`, registered in `assistant/registry.ts` behind the module, allowlisted for `ensemble_act` in `bridge/actions.ts` ([Search and agents](#search-and-agents)) |
| Self-hosted fonts | `apps/hub-web/public/excalidraw-assets/fonts/`, copied from `node_modules/@excalidraw/excalidraw/dist/prod/fonts` by a script, with the font licence files ([Excalidraw integration](#excalidraw-integration)) |

The drawing home uses four tabs: Notes, Diagrams, Boards, and Annotations. A document has one surface for its whole life, so the toolbar does not change underneath a scene. Annotations has no New button: an annotation is opened from a file, with one scene per source page, and the tab lists the files that have one. These tabs are new chrome. They are not the Room / My crew / Board tabs of the Node website, and they are not the Hub's `/diagrams` list.

#### Routes and the desktop export

Two routes, both under the `drawings` module:

- `/draw` is the home. The tab is a query parameter (`/draw?tab=notes`, `diagram`, `board`, `annotations`), not a path segment.
- `/draw/[pageId]` is the editor for every surface, annotation included. The page id finds its document, its surface, and its sibling pages. The page list beside the canvas is that document's pages.

Why only these two:

- `apps/hub-web/lib/app-routes.ts` lists `EXACT` paths and `ONE_SEGMENT` prefixes, and `middleware.ts` answers 404 for anything else. `/draw` goes in `EXACT`, and `/draw/` in `ONE_SEGMENT`. A path like `/draw/annotate/<fileId>` has two segments and would 404.
- The desktop build is a static export. Every dynamic folder there has a `layout.tsx` whose `generateStaticParams` returns `desktopPlaceholder({ pageId: "_" })` (empty on the web build, `lib/desktop-export.ts`). The page reads the real id with `useDesktopParam` (`lib/desktop-param.ts`) and renders nothing while it is `"_"`, as `app/(hub)/pages/[id]/page.tsx` does. Tauri's asset handler maps `/draw/<id>` to `draw/_/index.html` (`apps/desktop/src-tauri/src/assets.rs`), which works only for two-part paths.
- Opening the file's annotation through an action instead of a URL means a file can have exactly one annotation document, found by `source_file_id`, and the URL of every drawing has the same shape for Node and the phone app to link to.

Host chrome (page list, titles, save state, the custom tool row) uses the Hub tokens (`docs/BRAND.md`, `apps/hub-web/app/globals.css`, `apps/hub-web/lib/color-themes.ts`) and follows light and dark from `apps/hub-web/app/providers.tsx` (`APPEARANCE_KEY`). There is no `DESIGN.md` and no `components/appearance-provider.tsx`. Excalidraw's `theme` prop tracks that appearance. The canvas itself can keep Excalidraw's own drawing colours in the first version.

Drawing is a Hub route, in the Hub window. It is not inside the Node iframe. `apps/hub-web/next.config.ts` does not set `frame-ancestors` or a Permissions-Policy. `apps/hub-web/app/layout.tsx` sets `interactiveWidget: "resizes-content"` so the on-screen keyboard shrinks the app. It does not set `viewportFit: "cover"`.

`apps/hub-web/components/active-place-gate.tsx` leases a place for the Hub. Ensemble's pool admits three places at once, and Node's pool admits one. They are separate ([07](07_MODULE_GOVERNANCE_AUDIT_METRICS.md)). A Hub drawing route cannot assume the person has only one window. Two of their own Hub tabs can edit at the same time. The Node one-window lease does not apply to this route.

### What this repository does not have

Stated here so later milestones do not invent them:

| Looked for | What is here instead |
| --- | --- |
| `apps/node-web`, `@ensemble-node/web`, port 3300, `/chat` | `apps/hub-web`, `@ensemble/hub-web`, port 3000. No `/chat` route. Node chat is the other site, inside the `/nodes` iframe |
| `packages/document-viewers` | Viewers in `apps/hub-web/components/files/viewers/`. pdf.js helpers in `apps/hub-web/lib/files/` |
| `lib/file-buffers.ts` and a 700ms file buffer | No such module. The closest autosave is the block-diagram editor: an in-memory buffer, about 800ms, status on the canvas, 409 stops the save (`apps/hub-web/components/diagrams/editor.tsx`) |
| `uploadFile` / `fileOriginal` in one `lib/api.ts` | `filesApi.upload` and `filesApi.original` in `apps/hub-web/lib/api-files.ts`. Original bytes are `GET /api/documents/:id/original` |
| `GET /api/node/events` as the Hub stream | Hub live events are `GET /api/events` (`apps/hub-web/lib/events.ts`, `apps/hub-api/src/lib/sse.ts`). `GET /api/node/events` is the Node place stream (`apps/hub-api/src/node/routes.ts`) |
| `ShareableItem` | Sharing classes and `SHARE_RULES` in `apps/hub-api/src/sharing/policy.ts`. Pages and diagrams are class `shared` |
| `account_id` on content rows | Prisma `userId`, column `user_id`. On space content that id is the space, not always the signed-in account ([28](28_ENSEMBLE_SPACES.md)) |
| `RoomPage` and a room Board of Hub pages inside this client | `NodeRoomPage` links a Node room to a Hub `TaskPage`. The room UI itself is the Node website. `NodeRoomPage.pageId` is a plain string with no foreign key, but `apps/hub-api/src/node/room-pages.ts` reads it with `taskPage.findFirst`, so it cannot point at a drawing until that code learns a second kind |
| A WebSocket server | None. hub-api has no `@fastify/websocket` or `ws`. The only upgrade handler (`apps/hub-api/src/browser/public-proxy.ts`) refuses upgrades. The desktop shell does not patch `WebSocket` |
| A hidden or system flag on `Document` | None. `GET /api/documents` lists every row that is not deleted. Page images are ordinary rows. Hosted accounts have 20 files and 100 MB in total (`apps/hub-api/src/lib/hosted-limits.ts`) |
| A server-side PNG renderer | None (no sharp, no resvg). Diagrams have server SVG (`GET /api/diagrams/:id/svg`) and a client PNG download (`components/diagrams/export-image.ts`) |
| A Playwright config | None. `playwright-core` is a dependency, and hand-run scripts live in `apps/hub-web/e2e/*.mjs` (for example `diagram-canvas.mjs`, `mobile-layout.mjs`). They do not run in CI |
| A CSP on the web app | None. The desktop `tauri.conf.json` declares one with no CDN in `font-src`; whether the custom `ensemble:` protocol enforces it is unconfirmed, so drawing does not depend on a CDN either way |
| A drawing style profile | `Document.style` and `GET /api/documents/:id/style` are a `FileStyleProfile` for PDF or Word page conversion (fonts and page setup). They are not a profile of how a person draws |
| Redis as the SSE fan-out | `sseHub` is in-process (`apps/hub-api/src/lib/sse.ts`). Redis is for transient state, rate limits, and some pub/sub (device revocation uses `redis.duplicate()`). Page steps do not cross processes through Redis |

## Use cases and surfaces

Each surface is one Excalidraw instance plus host chrome. Requirements below are product behaviour. How much of it is stock Excalidraw is called out in [Shared foundation](#shared-foundation) and [Custom work](#custom-work-beyond-stock-excalidraw).

### 1. Draw to take notes

A notebook of pages. The person writes and draws on the page the way they would on a sheet of paper in a notes app, and they also type.

This is not the existing Pages list. `GET /api/pages` and `apps/hub-web/components/pages/pages-nav.tsx` list `TaskPage` notes and task pages. Those open the block editor. A drawing notebook is a separate list.

**Page list**

- The list shows every page of the open notebook: title, order, thumbnail, and a quiet updated time.
- Reorder by dragging. Order is a fractional index stored as text (`position`), generated with `generateKeyBetween` from the `fractional-indexing` package, the same scheme Excalidraw 0.18 uses for each element's `index`. A move writes one row and never runs out of room between two neighbours, which a halved float (`TaskPage.boardOrder`) does after enough moves in one place.
- Create, rename, duplicate, and archive. A new page opens on the pen for a stylus session and on the text tool when no pen has been seen (progressive enhancement, below).
- Empty notebook: one action, "New page", and a short line of what the page is for. No stylus lecture on a machine that has never sent a pen event.
- The list is a column on a wide window and a drawer on a phone, so the canvas keeps the width. The Hub sidebar already collapses to a phone sheet (`sidebar-mobile` in `apps/hub-web/components/shell/sidebar.tsx`). The file screen fills its column with `h-full min-h-0` (`apps/hub-web/components/files/file-screen.tsx`). The canvas page uses that same constraint.

**Writing on the page**

- Stylus-first. Apple Pencil, S Pen, and any pen the browser reports as `pointerType: "pen"` draw immediately, with pressure when the device sends it.
- Finger drawing works. Once a pen is active, finger and palm touches do not draw (palm rejection). A control can turn finger drawing back on, and the label says that palms will draw too.
- Mouse and trackpad draw with the same tools. They are normal input, not a degraded mode.
- Front row, easy to hit with a pen and hard to cover with a palm: pen, highlighter, eraser, colour, stroke width, and the text tool. Hit targets at least 44px. The row sits on the top or leading edge, not under the writing hand.
- Shapes (rectangle, ellipse, diamond, arrow, line) are secondary, in an overflow. They stay available. Notes are still one Excalidraw scene, so a box is allowed.
- Highlighter is a preset, not a separate engine: freedraw with a wide stroke and low opacity (around 40%). Colour and width still apply.
- Default tool in a stylus session is freedraw, locked so it stays down between strokes. Default tool before any pen is seen is selection, with text one tap away, so a laptop user can type without hunting past a pen.
- The eraser removes a whole stroke, the way an object eraser does in Apple Notes. Excalidraw 0.18.1 has no partial (pixel) eraser; upstream PR 10742 adds one. The plan does not build its own.
- A page has a size budget. Upstream reports iPad stalls from about 1,000 freehand strokes (issue 5788) and lag from about 5,000 elements (issue 7280). Milestone 0 measures the stroke count at which an iPad stops keeping up. Notes pages then carry a soft cap below that number: near it, the page says so and offers "Continue on a new page", the way a paper notebook turns over. Diagrams and boards show the same notice but do not split.
- iPadOS Scribble turns Pencil handwriting in a focused text field into typed text, and the web has no opt-out. Excalidraw edits text in a `textarea`, so with a text element open, writing with the Pencil may type into it. Milestone 0 records what happens. If it works, it is a feature (handwrite into a text element). If it eats strokes, the host closes the text editor when a pen stroke starts outside it.

**Typed text and ink together**

This is the Apple Notes behaviour this surface requires.

- The text tool inserts a real Excalidraw text element. It is editable, selectable, and resizable. It is an object in the scene, with its own id, box, and z-order.
- After typing, the person picks up the pen and circles, underlines, or highlights that text. The stroke is ink in the same scene, in the same coordinates, drawn above the text. The text can be edited again afterwards. The ink is still there.
- Ink that annotates a text block stays with that block. Moving or resizing the text moves the strokes that were committed against it. A stroke that clearly overlaps a single text element is attached to it when the pen lifts. A stroke that hits nothing stays ordinary ink. A stroke that hits two blocks stays unattached until the person groups it, so we never guess across two objects.
- The attachment is visible: selecting the text shows the ink that belongs to it, and selecting the ink shows which text it marks. Detach is an action on the selection.
- A separate ink layer over a Hub page fails this requirement. Both kinds of content have to hit-test, undo, and save as one scene.

Stock Excalidraw already stores text and freedraw as siblings, so circling works on day one. Carrying the ink when the text moves is custom. It is specified here and designed in [Custom work](#custom-work-beyond-stock-excalidraw). Milestone 1 ships the single scene and the attach-on-lift behaviour for the unambiguous case. Ambiguous overlaps stay unattached.

**Progressive enhancement**

- Stylus-specific UI renders only after this page (or this browser, for the session) has seen `pointerType === "pen"`, or when the saved page was last edited with a pen. That UI is: the pen-mode state, the palm-rejection hint, the "finger drawing will also draw palms" warning, and pressure coaching.
- A person with only a mouse, trackpad, or finger never sees that UI. They get the canvas, the text tool, the pen tool (it draws with the pointer they have), colour, width, eraser, and shapes in the overflow.
- The upgrade happens in place when a pen arrives. The page does not reload, and tools already in use stay put.
- Keyboard shortcuts for tools stay for everyone.

**Save and reopen**

- Autosave while they write. Reopen shows the same elements. The viewport (scroll and zoom) comes back for the same person in the same browser: it is kept per page in `localStorage`, not in the stored page, so on a shared board one person's zoom never moves anyone else's.
- Thumbnail updates after the scene settles, not on every point of a stroke.

### 2. Draw to make hand-drawn diagrams

A diagram tab on the drawing home. The person builds a picture out of shapes, connects the shapes with arrows they draw with the pencil, and writes freehand inside the blocks.

This tab is not `/diagrams`. That screen is `DiagramEditor` (`apps/hub-web/components/diagrams/editor.tsx`): a React Flow canvas over the block-diagram DSL, saved as `BlockDiagram.source` and `BlockDiagram.document` through `/api/diagrams`. Arrow binding, text in a shape, and live cursors there belong to that editor. They are not Excalidraw bindings. The hand-drawn tab does not call those routes and does not reuse that canvas.

**Toolbar and defaults**

- Shapes are the front row: rectangle, ellipse, diamond, arrow, line, text, and the pen. Eraser, colour, and stroke width sit with them.
- The pen is for connectors and for writing inside blocks, so it is present, and it is not the only thing on the bar.
- Default tool is selection, so a tap moves a shape instead of leaving a stray stroke. The arrow tool and the pen are locked while the person is using them.
- Arrow binding to shapes is stock Excalidraw (`startBinding` / `endBinding`) and is the way a connector sticks to a block. Typed labels use stock text-in-container where the pinned release supports it (text bound to a rectangle).

**Freehand inside a shape**

The person writes with the pen inside a block, and that ink belongs to the block. Moving the block moves the writing. Resizing the block keeps the writing inside it. The ink does not spill into the next block.

That behaviour is not stock Excalidraw. Freedraw elements are independent. They do not bind to a container, they do not clip to a diamond or ellipse, and resizing a parent does not reliably scale freedraw points. Frames and groups cover only part of this. The diagram surface must not pretend otherwise.

Requirements, once the research in [Custom work](#custom-work-beyond-stock-excalidraw) picks an approach:

- A stroke that starts and ends inside a block attaches to that block.
- A stroke that crosses the block's boundary stays outside and unattached.
- Move, duplicate, and delete of the block include its ink.
- Resize keeps the ink inside the outline. Scaling the strokes with the block is the desired result. Clipping without scaling is acceptable only as a documented fallback if scaling proves lossy, and the plan review should see a picture of that fallback before it ships.
- Undo reverses the stroke and the attachment together.
- Typed text inside a block uses Excalidraw's text container. Freehand inside a block is the custom part. Both can be present in one block: a typed title and handwritten notes under it.

Until that layer exists, the diagram tab can still ship shapes, bound arrows, typed labels, and ordinary freedraw on the canvas. The page says, in the empty state, that writing inside a shape is the point of the tab, and the milestone does not call itself done while ink is left behind when a shape moves.

### 3. Draw to collaborate

A board tab: a freeform whiteboard. Pen, shapes, text, and eraser are all first-class, none of them tucked away. Several people work on the same board.

**Single player, which ships first**

- Mixed tools on one bar: select, pen, text, shapes, arrow, eraser, colour, width. Image insert stays available (`UIOptions.tools.image` left on).
- One scene per board page, same page list as notes (a board can have more than one page; the first version can be a single page if the list is shared code).
- A board belongs to a space, like every drawing. A Node room can follow a board, the way a room follows Hub pages today (`NodeRoomPage`, given a `kind` column so it can point at a drawing; see [Other repositories](#other-repositories-ensemble-node-and-ensemble-app)). Who may open and edit the board is the space's sharing rule ([29](29_SHARING.md)), so there is one access path, not a second one through room membership. Whether room members who are not in the space get a grant to a followed board is an owner decision ([Decisions for the owner](#decisions-for-the-owner)).
- The same text-and-ink rule as notes: typed labels and pen marks share the scene.

**Live collaboration, designed here and built after single-player boards**

Excalidraw's realtime collab is not in the npm package (its FAQ points to discussion 3879). The public component exposes a boolean `isCollaborating`, an `onPointerUpdate` callback, `reconcileElements`, and `updateScene({ collaborators })`. excalidraw.com's own collab is a socket.io relay (`excalidraw-room`) with encrypted payloads and Firebase for files. That stack is out of scope to adopt.

What already exists, and what it does not do:

- Live presence is `GET`/`POST /api/presence`: an in-memory room per space, one API process, heartbeats from `apps/hub-web/components/sharing/presence-host.tsx` ([29 §5](29_SHARING.md#5-live-presence)). Block diagrams already draw other people's cursors in diagram coordinates (`apps/hub-web/components/sharing/live-cursors.tsx`, mounted by `components/diagrams/canvas.tsx`). Page carets are ProseMirror positions (`apps/hub-web/components/editor/remote-carets.tsx`). Neither channel carries Excalidraw elements.
- Page co-editing is ProseMirror steps: `GET`/`POST /api/pages/:id/collab` (`apps/hub-api/src/routes/collab.ts`, authority in `pages/collab-core.ts`), fanned out on `GET /api/events` as `page.steps`. A scene is not a ProseMirror document. Ink does not go on that protocol. The transport shape (POST up, SSE down) is the one drawings reuse.
- `GET /api/events` is one-way SSE through the in-process `sseHub`, reached directly with a ticket and patched for the desktop shell. That is the downstream channel for drawing events too, with their own event types. The design is in [Collaboration](#collaboration).

What the board needs once collab is built:

- Two or more people who can open the board see the same elements within a short interval (target: a stroke appears for others as it finishes, and presence moves immediately).
- Cursors: each other person's pointer, with their name and a stable colour. Local pointer updates come from `onPointerUpdate`. Remote pointers are ours to broadcast and to feed back through `updateScene({ collaborators })`.
- Identity is the Ensemble account already on the session cookie (or the bearer key on desktop and the phone). In a shared space, visibility stays the boundary in [29](29_SHARING.md): a route is owner-only until `policy.ts` classes it, and a single shared item is narrower still (`SHARE_RULES`).
- Reconciliation uses Excalidraw's per-element rule: higher `version` wins, and a tie goes to the lower `versionNonce` (`reconcile.ts` upstream). The server applies the same rule from `@ensemble/drawing`, so autosave and live edits share it. Deleted elements are kept as small tombstones so an older copy cannot bring them back. A client that kept editing an element offline after someone else deleted it holds a higher version and does bring it back; that is Excalidraw's rule, and the plan accepts it. `serializeAsJSON` drops deleted elements in both of its modes, so it is never the save path.
- The Hub allows three places per account, so the same person can open a board in two Hub windows. That is the same case as two people, handled by the same merge. The Node one-window lease does not cover this.
- Offline or a dropped stream: unsent elements stay in the outbox ([Autosave](#autosave)) and are sent on reconnect. Per-element merge resolves every overlap, but when it discards more than a handful of the person's own offline edits, the page says how many were replaced by newer edits and offers "Keep mine as a copy". Nothing is overwritten silently.

Single-player boards are useful before any of that exists. The tab does not wait on live collaboration to let one person draw, and because autosave already merges per element, the jump to live is a new event type and cursors, not a new storage model.

### 4. Draw to annotate

The person opens a PDF, an image, or a slide deck they already have, and draws on it with the stylus. The file's content stays as it was. Ink and typed labels sit on top.

**In scope**

- PDF. `apps/hub-web/components/files/viewers/pdf-viewer.tsx` already rasterises pages with pdf.js onto canvases. `apps/hub-web/components/files/file-preview.tsx` loads it with `React.lazy` (there is no `packages/document-viewers` package and no `next/dynamic` on that viewer). The worker is `apps/hub-web/lib/files/pdf-worker.ts`, loaded from `apps/hub-web/lib/files/pdfjs.ts`. Annotation reuses that render, then places each page as a locked image in its own Excalidraw scene. Locked means Excalidraw `locked: true` on the image element: it cannot be moved, resized, or deleted from the canvas. The host can still change pages. The page picture is rendered from the original file each time the page opens and is never uploaded ([Annotation backgrounds](#4-annotation-backgrounds)).
- Raster images the preview already shows. `viewerFor` in `apps/hub-web/lib/files/formats.ts` sends `kind: "image"` formats from `FILE_FORMATS` (`packages/shared-types/src/files.ts`) to `apps/hub-web/components/files/viewers/image-viewer.tsx` when `preview` is not false. That set is png, jpeg, gif, webp, avif, and bmp, plus svg and ico. Annotation as a locked bitmap is specified for the raster types (png, jpeg, gif, webp, avif, bmp). SVG is not a bitmap, and ico is an icon: this plan does not annotate them. HEIC and TIFF are not previewed (`preview: false`), so they are out.
- One Excalidraw scene per source page, matching the storage rule. A 20-page PDF is 20 scenes under one annotation document, with the page list as the page scrubber. Page size follows the rendered page, including the viewer's zoom only as a display scale. The stored scene is in page coordinates.
- Tools: pen, highlighter, eraser, colour, width, text. Shapes in an overflow, as on notes. The same text-and-ink rule applies: a typed callout is a text element, and a circle around it is ink in the same scene, attached when the overlap is unambiguous.
- The original file is never rewritten. Download still returns the untouched bytes: `filesApi.original` reads `GET /api/documents/:id/original`. The file toolbar's download control is `DownloadButton`, defined in `apps/hub-web/components/files/viewers/shared.tsx` and rendered by `apps/hub-web/components/files/file-screen.tsx`.
- Entry point: an Annotate action on the file toolbar in `file-screen.tsx`, for a previewable PDF or a raster image. It calls `POST /api/drawings/annotations { sourceFileId }`, which returns the file's existing annotation document or creates it, and opens `/draw/<pageId>` on the page the viewer was showing. The action is absent for Word, for slides until the slide research lands, and for any file `viewerFor` sends to the details card.
- When the original changes (a file edit or a new upload over it), its `sha256` no longer matches the one recorded on the annotation document. The ink stays, drawn over the new pages, and the page says "This file changed after these notes were made, so marks may not line up". The annotation has no copy of the old pages to fall back to, so the notice is the whole behaviour. A page that no longer exists in the new file keeps its ink on a blank page.

**Slides**

`apps/hub-web/components/files/viewers/pptx-viewer.tsx` reconstructs a deck as HTML and CSS from `parsePptx` in `apps/hub-web/lib/files/pptx.ts`. It does not produce a bitmap. An ink layer needs a picture of each slide to lock as the background.

That conversion is research, called out in [Custom work](#custom-work-beyond-stock-excalidraw). Likely path: render the deck to PDF or to one image per slide, then use the PDF/image pipeline above. Legacy `.ppt` is already refused by the preview ("Open it in PowerPoint and save it as .pptx to preview it here." in `packages/shared-types/src/files.ts`). `.key` says to export from Keynote as `.pptx` or PDF. `.odp` says to save as `.pptx`. Keynote and OpenDocument slides are out of this milestone.

**Out of scope**

- `.doc` and `.docx`, and the docx viewer (`apps/hub-web/components/files/viewers/docx-viewer.tsx`). `.doc` already has no preview ("Open it in Word and save it as .docx to preview it here."). No annotate action, no scene, no "coming soon" on those files. "Convert to a page" (`file-screen.tsx`, `apps/hub-web/lib/files/pdf-to-page.ts` and `docx-to-page.ts`) makes a `TaskPage`. That is a different action and stays as it is.
- Selecting text inside the PDF to copy it, reflowing a slide, or editing an image's pixels.
- Annotating a file the person cannot already preview.

## Shared foundation

### Excalidraw integration

Add `@excalidraw/excalidraw` to `apps/hub-web` with pnpm at the exact version `0.18.1` (`pnpm -F @ensemble/hub-web add -E @excalidraw/excalidraw@0.18.1`). Its peer range already accepts React 19, so that question from the first draft is closed. The spike's exit is: a canvas renders in `next dev` on port 3000, `next build` succeeds for the web build and for the desktop export (`ENSEMBLE_DESKTOP_EXPORT=1`), and the bundle numbers below are recorded. Downgrading the Hub's React, and forking Excalidraw to patch it, are both refusals. Moving to a `next` snapshot is also a refusal for milestone 1: those builds rename `excalidrawAPI` to `onExcalidrawAPI`, replace `exportToBlob` and friends with `exportScene`, and upstream measured them slower on freehand scenes (issue 12437).

Facts about 0.18.1 the build has to respect:

- The package is ESM only (`"type": "module"`, no `require` export). Upstream asks for TypeScript `moduleResolution` of `bundler` or `node16` and, under webpack, `resolve.fullySpecified: false`. The spike checks both against `apps/hub-web/tsconfig.json` and the existing `webpack` hook in `next.config.ts`, and checks whether `transpilePackages` needs the package. Any change stays local to that config and is written down in the spike note.
- There are open upstream reports of "window is not defined" under Turbopack with Next 15.5 (issues 9907 and 9908). The spike runs with the bundler the Hub already uses for `dev` and `build` and records the result.
- Fonts load from `window.EXCALIDRAW_ASSET_PATH`, and otherwise from `https://esm.sh/@excalidraw/excalidraw@<version>/dist/prod/`. Ensemble self-hosts them: a script copies `dist/prod/fonts` into `apps/hub-web/public/excalidraw-assets/fonts/`, and the loader sets `window.EXCALIDRAW_ASSET_PATH = "/excalidraw-assets/"` before it imports the adapter. That keeps the desktop app working offline, keeps drawing from calling a third-party CDN, and does not depend on whether the desktop CSP is enforced. The folder is 12.4 MB in 229 `woff2` files in seven families, most of them subsets of the CJK font Xiaolai, which load only when those characters appear. The script is `apps/hub-web/scripts/excalidraw-assets.mjs`; `--check` (in hub-web's `test` script) fails when the copy differs from the installed package. The tarball ships no font licence files, so the script writes each family's `LICENSE.txt` from the font's own name table (copyright and licence description) and the licence text in `scripts/font-licenses/`: Cascadia, Lilita, Nunito and Virgil name the SIL Open Font License 1.1 in the font; Comic Shanns carries its MIT text; Excalifont and Xiaolai name none and are OFL-1.1 as Excalidraw's font metadata states. A family whose licence is neither in the font nor in the script's list stops the copy. Two families are left out, and `--check` fails if they appear: Assistant, Excalidraw's own interface font, which webpack emits from the package's `index.css`; and Liberation Sans 1.05 (GPL-2.0 with the font exception), which 0.18.1 uses only for server-side export (fontFamily 9, `serverSide`). The editor never makes text in it; text that arrives with it (from elsewhere, or pasted: the adapter's `onPaste` maps it before Excalidraw inserts it) is drawn in Helvetica (2, a local font) and saved so the next time anyone edits it, so no browser fetches it from the CDN fallback. Any path under `/excalidraw-assets/` that is not one of the copied files answers a plain 404 from the Hub's middleware (`lib/excalidraw-assets.ts`, from the list in `manifest.json`), never the Hub's page, so a missing font fails at once. Text is sized again on the screen that shows it. A text's stored width is what it measured where it was typed, perhaps before Excalifont had loaded there, and Excalidraw cuts a text off at its width; so the adapter measures texts again when the board opens, when copies arrive from elsewhere, and whenever a font finishes loading (`document.fonts` `loadingdone`, after Excalidraw has dropped what it measured with the stand-in font). It keeps their versions, so nothing is written back for it; the stored size changes when someone edits the text. `manifest.json` beside the fonts lists them. Excalidraw always adds its CDN as a last fallback URL in each `@font-face`; with the local copy present the browser never reaches it. The desktop asset server's `mime_of` (`apps/desktop/src-tauri/src/assets.rs`) knows `woff2` and `woff` but not `ttf` or `otf`; every copied file is `woff2`, and the script refuses any other.

Load path, matching Excalidraw's own Next.js App Router notes:

1. The adapter module (`components/whiteboard/excalidraw-canvas.tsx`, `"use client"`) imports `Excalidraw`, the CSS (`@excalidraw/excalidraw/index.css`), and the utils (`exportToBlob`, `restoreElements`, `newElementWith`, `CaptureUpdateAction`). It is the only module that imports the package, types included; the rest of the Hub uses its interface in `components/whiteboard/canvas-types.ts`. Nothing under `components/shell/`, `components/pages/`, `components/editor/`, or `app/layout.tsx` imports it, and `components/whiteboard/whiteboard.test.ts` checks both.
2. A client route file imports the adapter with `next/dynamic` and `{ ssr: false }`, plus a loading state consistent with `file-preview.tsx` (the existing `Spinner` from `apps/hub-web/components/ui.tsx`). Excalidraw's own example calls `dynamic(..., { ssr: false })` from a Server Component; Next 15 refuses that, so the call sits in a `"use client"` file. `React.lazy`, which the file viewers use, does not opt out of App Router pre-rendering.
3. The adapter's parent has a real height. Excalidraw fills its parent; an unsized flex child collapses to nothing.

The adapter is also the upgrade seam. It exposes a small interface of our own (mount with elements and files, apply remote elements, set tool, export a picture, subscribe to change and pointer-up). A later move to 0.19 changes the adapter and its tests, not the surfaces.

The component is uncontrolled after mount. `initialData` (elements, appState, files) applies on mount. Later edits go through `onChange`, the `onPointerUp` subscription, and the imperative API from the `excalidrawAPI` callback (`updateScene`, `addFiles`, `setActiveTool`, `getSceneElementsIncludingDeleted`). Remounting to push a new `initialData` is reserved for switching pages (`key={pageId}`), because `initialData` does not apply again.

Every `updateScene` call names its history behaviour with `captureUpdate` (0.18 replaced `commitToHistory`):

- `CaptureUpdateAction.IMMEDIATELY`: a step the person can undo on its own, for example inserting agent-made elements after they confirm.
- `CaptureUpdateAction.EVENTUALLY` (the default): folded into the next undoable step. Used when the host moves attached ink after the person moved its text, so one undo reverses both.
- `CaptureUpdateAction.NEVER`: never undoable. Used for loading a page, applying another tab's or person's elements, and resolving file ids into pictures. Remote edits must not land on the local undo stack.

`onChange` fires for points inside a stroke. The host does not copy the whole scene on each call. It keeps a map of element id to `version` and, when the change settles, diffs it against `getSceneElementsIncludingDeleted()` to find the elements that changed ([Autosave](#autosave)). The scene is not put in the TanStack Query cache.

Theme follows `apps/hub-web/app/providers.tsx`. `UIOptions.canvasActions` turns off `loadScene`, `saveToActiveFile`, `export`, `saveAsImage`, `clearCanvas`, and `toggleTheme`, so the person never gets a second save path to a `.excalidraw` file on disk. Ensemble is the store. Pictures for thumbnails, snapshots, and Format X are made by our code (`exportToBlob`).

`aiEnabled={false}` hides Excalidraw's text-to-diagram and magic-frame features, which would call excalidraw.com services. The Mermaid-to-Excalidraw entry stays (0.18.1 always shows it); it converts locally, and renders diagram types it cannot convert as SVG pictures, which are rasterised to PNG before they are stored ([Security](#security)). `validateEmbeddable={false}` refuses every web embed ([Security](#security)). `onLinkOpen` routes element links through the Hub's own link handling. `generateIdForFile` returns the SHA-256 of the bytes, so the same picture inserted twice is stored once.

`window.EXCALIDRAW_EXPORT_SOURCE` is set to `https://app.ensemblework.com` so exported JSON names Ensemble.

### Per-surface configuration

One adapter, four config objects, defined as data in `@ensemble/drawing` and tested. The adapter reads the document's surface and passes:

| Knob | What it controls | Notes limit |
| --- | --- | --- |
| `initialData.appState.activeTool` | Tool selected on mount, and `locked` | Notes + stylus: `{ type: "freedraw", locked: true }`. Notes without a pen: selection. Diagram: selection. Board: selection. Annotate: freedraw when a pen is present |
| `initialData.appState.currentItemStrokeColor`, `currentItemStrokeWidth`, `currentItemOpacity` | Pen colour, width, highlighter opacity | Highlighter is these fields plus freedraw, applied by the host toolbar |
| `initialData.appState.penMode` | Stock palm rejection | `true` only after a pen has been seen |
| `UIOptions.canvasActions` | Menu entries: `loadScene`, `saveToActiveFile`, `export`, `saveAsImage`, `clearCanvas`, `changeViewBackgroundColor`, `toggleTheme` | All off except background colour on boards. Theme follows the Hub |
| `UIOptions.tools` | Tools the editor itself hides | 0.18.1 honours only `image`. Off on notes until image insert ships, on for boards and diagrams. Shapes, the web-embed tool, and the laser cannot be hidden this way |
| Form factor | Compact (tablet) vs desktop chrome | 0.18.1 has no `UIOptions.getFormFactor`: the editor switches to its compact chrome by its own container's size (`isMobileBreakpoint`), so a narrow editor gets it with no prop |
| `aiEnabled`, `validateEmbeddable` | AI features and web embeds | `false` on every surface |
| Children and render props | Host UI | `renderTopRightUI` for the writing tools, `Footer` for save state on a phone. `MainMenu` only for Ensemble actions (duplicate page, archive). `WelcomeScreen` off |

A controlled `activeTool` prop exists only in `next` snapshots (PR 11665). On 0.18.1, `setActiveTool` from the imperative API sets the tool.

Because 0.18.1 cannot hide rectangle, diamond, and the rest, the stock tool bar stays on every surface and the host row adds what it lacks (the highlighter preset, the short palette, pen-sized targets, the finger-drawing switch). Hiding the stock bar with CSS against Excalidraw's class names is a last resort, written down as fragile, and only used if a surface review says the duplicate bars are confusing. It is not the plan of record, and it is not a reason to fork. The milestone 1 screen review looks at both bars together on an iPad and a phone.

Surface configs are plain data: `{ id, defaultTool, hostTools, overflowTools, canvasActions, imageTool, penModeWhenPenSeen }`. Adding a surface is a new object, not a boolean prop on one canvas (`isNotes`, `isDiagram`, and the rest). A notes page composes the notes toolbar, a diagram page composes the diagram toolbar, both inside the same provider of scene state.

Suggested component split:

- `DrawProvider` holds the page id, the dirty set, the outbox, save status, and the adapter handle. Children anywhere under it can rename the page or show "Saved".
- `DrawFrame` is the sized canvas plus the host toolbar for that surface.
- `PageList`, `SaveState`, and `AnnotatePager` sit beside the frame and read the provider.

State management stays in the provider. The adapter does not know whether the elements came from Postgres, from PGlite, or from a fixture.

### Stylus, pen input, and palm rejection

Excalidraw already listens to pointer events. In 0.18.1, the first event with `pointerType === "pen"` sets `penDetected` and `penMode`, once; the person can turn `penMode` off. Freedraw stores the pen's pressure per point in `pressures[]`. `simulatePressure` is set when the stroke's first pressure is exactly 0.5 (the value browsers send when they have no real pressure), and the stroke then tapers by speed. Tilt is not used. With `penMode` on, a touch pointer only works with the selection, text, and image tools, so a finger can move a shape or place a caret while the pen is the drawing instrument; touch never starts freedraw or a shape. A maintainer confirms this is the palm rejection (issue 11322). While freedrawing in pen mode, pinch zoom is frozen (PR 11536, open, would change that). Upstream iPad issues to watch: a stylus tap nudging selected items (12757) and drawing latency (11323).

That is the base. The host adds:

- A session flag, `penSeen`, set from a pointer listener on the frame (capture phase) the first time `pointerType === "pen"` arrives. This drives progressive enhancement and is stored on the page when a pen stroke is saved (`lastInput: "pen" | "pointer"`).
- A short cooldown after the pen lifts (on the order of 300ms, tuned on device). Palm touches often arrive just after the pen leaves the glass, which is a moment stock `penMode` can miss if it has been toggled or if the pen pointer cancelled. During the cooldown, `pointerType === "touch"` does not start freedraw. The spike verifies whether stock `penMode` is enough; the cooldown ships only if a device shows the hole.
- `touch-action: none` on the frame so the browser does not scroll the page under a stroke, plus `-webkit-touch-callout: none` and `user-select: none` on the frame (not on the text editor) so a long press does not raise the iOS callout or loupe. Excalidraw sets `touch-action: none` on its own canvas; the host shell must not be the scroll parent of an in-progress stroke. The app already shrinks with the keyboard (`interactiveWidget: "resizes-content"` in `apps/hub-web/app/layout.tsx`). `viewportFit: "cover"` is not set.
- Hover (`pointerType === "pen"` with pressure 0 and no buttons) does not start a stroke. Excalidraw's own pointer-down path is the authority; the host does not synthesize a down from hover.
- Apple Pencil double-tap and squeeze stay with the OS. Mapping them to eraser is a later enhancement, not a requirement.

Finger drawing is allowed whenever `penMode` is off. The control that turns `penMode` off is one of the stylus-specific controls, so it appears only after a pen has been seen. Its label tells the truth: fingers will draw, and so will a resting palm.

**Device matrix for the spike and for milestone 1**

| Device | What to check |
| --- | --- |
| iPad, Safari, Apple Pencil | `pointerType === "pen"`, pressure varies across a stroke, palm ignored, page does not scroll, no long-press callout or loupe on the canvas. The canvas is a Hub route, not inside the Node iframe, so this pass is the Hub page itself |
| iPad, stroke budget | Handwrite until panning or inking visibly lags. Record the stroke count, the element count, the saved payload size, and frame time at 500, 1,000, 2,000, and 4,000 strokes. That number sets the notes page cap |
| iPad, Scribble | Pencil writing with a text element open: does it type, and does it eat the next stroke |
| Android tablet, Chrome, S Pen | Same as iPad, plus a note of whether Samsung Internet differs. Record the real `pointerType` and `pressure`: if the pen arrives as `touch`, palm rejection is not promised on that browser |
| Desktop mouse and trackpad | Drawing and text, no stylus chrome |
| Desktop app (Windows, with a pen if one is at hand) | The same page in the Tauri webview from a `desktop.yml` build: fonts load from the bundle with no network, pen events arrive |
| Phone, finger only | Page list drawer, tools reachable, no stylus chrome |
| Pen then finger | Palm rejected; explicit "draw with finger" restores touch drawing |

Hardware passes stay the proof for stylus behaviour. Chromium can also synthesise pen input: the DevTools Protocol's `Input.dispatchMouseEvent` takes `pointerType: "pen"`, `force`, `tiltX`, and `tiltY`, and `playwright-core` reaches it through `context.newCDPSession(page)`. A hand-run script, `apps/hub-web/e2e/draw-pen.mjs`, in the style of `diagram-canvas.mjs`, uses that to check the parts that are ours: stylus chrome hidden before a pen event and shown after one, a pen stroke saved with `lastInput: "pen"`, touch refused for freedraw once `penMode` is on, and attach-on-lift for a circle around a text element. It does not prove Safari behaviour.

iPadOS also rejects palms before events reach the page. The browser fallback still matters for devices and browsers that forward the palm as touch.

### Typed text and ink on one canvas

Shared by every surface that has both a text tool and a pen. Notes are the strictest case. Diagrams, boards, and annotation follow the same rule so the four surfaces do not invent four text models.

- Text is an Excalidraw text element created by the text tool. It has a box, it accepts the keyboard, and it participates in undo.
- Ink is a freedraw element (or a highlighter preset of one) in the same `elements` array.
- Z-order puts a new stroke above the text it crosses, which is Excalidraw's normal "new element on top".
- Hit testing stays Excalidraw's: the selection tool can pick the text or the stroke. The text tool edits the text even when a stroke sits visually on it. If a stroke makes the text hard to hit, the person selects the text from the attached-ink affordance (select text from its ink, and the reverse).
- On pointer-up (the adapter's `onPointerUp` subscription), a pure helper `attachmentForStroke(stroke, textElements)` in `@ensemble/drawing` decides. It returns a text id when the stroke's bounds overlap exactly one text element and the overlap is more than a sliver. It returns nothing otherwise. The helper is unit-tested with boxes, including a miss, a single hit, a two-text hit, and a highlighter that only clips a corner.
- The attachment is a shared group plus a marker: the stroke and the text get a common entry in `groupIds`, and the stroke carries `customData.ensemble = { attached: true }`. The link itself is the group id, on purpose. Excalidraw gives pasted and duplicated elements new ids and remaps their `groupIds`, but copies `customData` unchanged, so a marker that named a text id would still point at the original after a paste. A flag with no id cannot go stale: the attached text is the one text element that shares the stroke's innermost marked group. `customData` has been part of every element since Excalidraw 0.13, survives `restore` and copy, and is ignored by any other Excalidraw, so the scene still opens anywhere. Because the group and the marker are element fields, the attachment saves, merges, and syncs with the stroke, with no second store. Milestone 0 confirms both survive undo, redo, copy, paste, and duplicate.
- Deleting the text leaves its ink as ordinary ink: the host clears the marker and the now single-member group. Applying it on move and resize is custom work. The helper is stock data in, stock data out, and is safe to land with the first notes milestone.
- Progressive enhancement wraps the chrome, not the capability. Without a pen, the person types and can still draw a circle with the mouse. The relationship between the text object and the stroke is the same.

## Custom work beyond stock Excalidraw

These are the gaps to design explicitly. Everything else in the requirements should stay on the public component API.

### 1. Ink that moves with the text it annotates

Stock behaviour: text and freedraw are siblings. Circling a sentence works. Dragging the text leaves the circle where it was.

Approach to prototype in milestone 1, in this order:

1. On attach, put the text and the stroke in a shared Excalidraw group (`groupIds`) and mark the stroke with `customData.ensemble.attached`. Grouped elements move together, and undo knows them. The marker tells our groups from the person's own, and shows when the person has ungrouped from Excalidraw's menu (marker present, no shared group): the host then clears the marker, so the attachment is detached, not silently restored. Risk: a group also scales together, which may be what we want for a circle around a sentence and wrong for a long underline under text that reflows.
2. If reflow breaks groups, drop the group and link the pair by an id kept in `customData` on both the stroke and the text. Excalidraw does not remap that id, so the host re-keys link ids among pasted and duplicated elements, and clears a link whose partner is missing. When `onChange` shows the text's `x`/`y` changed, the host translates the attached strokes by the same delta with `updateScene({ captureUpdate: CaptureUpdateAction.EVENTUALLY })`, so the follow-up move folds into the same undo step as the text move. Resize of the text box reflows glyphs inside Excalidraw; the underline's width has to be updated by us. That is the unknown: how much of the stroke to stretch vs leave as a mark that no longer fits.

Unknowns: a stroke that underlines one line of a multi-line text element; editing the text so the words move out from under the ink; two people moving the same text at once. Because the marker is on the stroke and the move is ordinary element edits, collaboration needs no extra protocol: each client applies the follow-up locally only for its own drags, and the other side receives the moved elements.

### 2. Freehand ink bound inside a shape

Stock behaviour does not do this. Options to research before the diagram milestone commits. The spike writes a short note with a screenshot of each viable option.

| Option | What it gives | What it does not give | Unknown |
| --- | --- | --- | --- |
| Frame (`frameId` on children) | Elements dropped in a frame move with the frame. Frames clip to a rectangle | Clip follows the frame rectangle, not a diamond or ellipse. Resizing a frame does not, on current upstream behaviour, scale children. Confirm on the pinned version | Whether freedraw dropped inside a frame survives duplicate, undo, and collab without extra code |
| Group (`groupIds`) | Move and scale together, including freedraw points | No clip. A stroke can visually leave the shape. Ungroup is one gesture | Scale quality of freedraw (point spacing, pressure) |
| Misuse text-container binding (`containerId`) | Text already binds this way | The renderer ignores `containerId` for freedraw. This would be depending on an accident | Likely a dead end. Record it so nobody retries it quietly |
| Marker plus a transform on `onChange` | Each stroke carries `customData.ensemble = { inShape: "<shapeId>" }`. On move, translate points. On resize, scale points to the shape's new box and refuse points outside the outline. The follow-up uses `captureUpdate: EVENTUALLY`, so it is one undo step with the person's move | Fights the editor's own mutations if we are not careful. Ellipse/diamond clip is a geometry test we write, in `@ensemble/drawing` | Rotated shapes, and two people resizing the same shape |
| Custom element type or a fork of the renderer | Full clip and hit testing | Requires a fork or a private element the next upgrade will drop. Refused as the plan of record | None |

Recommendation to test, not to assume: frame or group for a rectangular block in the first diagram increment, the marker transform if the review wants ink to stay inside non-rectangular shapes. A custom element type is the escalation if both of those fail the resize requirement, and it is an explicit decision because it raises the cost of every Excalidraw upgrade.

### 3. Highlighter and the notes tool row

No highlighter tool in the package. The host sets `currentItemOpacity`, `currentItemStrokeWidth`, and `setActiveTool({ type: "freedraw", locked: true })`. The row is host React, using the buttons in `apps/hub-web/components/ui.tsx` where they fit, with pen-sized targets. Colour is a short palette defined with the drawing module (black, a highlighter yellow, and a few ink colours). There is no Node colour list in a `DESIGN.md` to copy. Full Excalidraw colour picker can live behind the palette. Hub theme tokens (`docs/BRAND.md`) style the chrome, not the ink.

### 4. Annotation backgrounds

The page picture is derived, not stored. The original file is already in Files, so a second copy of every page would double storage, count against a hosted account's allowance, and go stale when the file is edited.

- When the annotation document is created, the server records `source_sha256` and the page count, and the client records each page's size in PDF points (or the image's pixel size) on its `drawing_pages` row. The stored scene is in those page coordinates.
- The server writes each page's background element when it creates the annotation (`POST /api/drawings/annotations`), with the fixed element id `background` on every page: an image element, `locked: true`, lowest z-order, the size of the page, `customData.ensemble.role = "background"`, and a deterministic `fileId` of the form `src:<sourceFileId>:<sha256 prefix>:<pageIndex>`. Two tabs opening a new annotation therefore cannot make two backgrounds. The element is a few hundred bytes. Its pixels are not.
- On open, the client sees a `src:` file id, renders that page from the original with the existing pdf.js path (`apps/hub-web/lib/files/pdfjs.ts`, worker `pdf-worker.ts`) or decodes the image, caps pixels the way `pdf-viewer.tsx` already does (`MAX_PIXELS = 16_000_000`), and hands the picture to Excalidraw with `addFiles`. Nothing is uploaded. Neighbouring pages render ahead on idle, one at a time.
- The scene's viewport is the only camera, so ink and the page zoom together. Do not stack a second Excalidraw camera on top of the pdf.js canvas; two live canvases of a large page are the memory risk on iPad. Pages that scroll out of reach are dropped from the file map so a 50-page PDF never holds 50 bitmaps.
- Clients cannot change a background, but Excalidraw may still bump its version on its own: re-indexing in `updateScene`, the canvas menu's "Unlock all", or an image that failed to load. The server answers any such write by superseding it with its own copy at a version above the client's, so the client's merge takes the server copy back and the page never gets stuck on a refused element. The host also re-locks the background and keeps it first in z-order, so "Send to back" cannot hide ink under the page.

The pdf.js worker and Excalidraw's canvas have to coexist. The spike measures memory on a 50-page text PDF and on a scan-heavy PDF, opening pages in order and jumping around.

### 5. Slides to pictures

Research item. `pptx-viewer.tsx` is a DOM reconstruction, so a screenshot of that DOM (foreignObject or a library that walks it) will miss fonts Ensemble does not load. A conversion to PDF, done where Ensemble already converts documents, produces pages the PDF path understands. Owner of that conversion is hub-api or the existing viewer pipeline (`apps/hub-web/lib/files/pptx.ts` on the client, `apps/hub-api/src/lib/office/pptx.ts` on the server), decided in the research note. Until it exists, the Annotate action does not appear on `.pptx`.

### 6. Presence and scene sync

Designed under [Collaboration](#collaboration). None of the element sync is imported from the npm package. `isCollaborating={true}` only changes Excalidraw's UI chrome. `/api/presence` can show that someone is on the board. It does not merge elements.

### 7. Thumbnails

`exportToBlob` (`mimeType: "image/webp"`, `maxWidthOrHeight` 480) from the client, after a save settles, scheduled on idle, at most once every 30 seconds per page. iPad Safari cannot encode WebP (`toBlob` answers PNG), so the whiteboard falls back to JPEG there. The result goes to `PUT /api/whiteboards/:id/thumbnail` (whiteboards; the ink surfaces have none yet) and is stored as drawing storage ([Binaries](#binaries-thumbnails-and-snapshots)), not as a Files row. The Files grid shrinks a picture in the browser for its own cards (`smallPicture` in `apps/hub-web/components/files/use-file.ts`) and does not store a thumbnail id, so there is nothing there to reuse. A missing thumbnail shows a neutral page mark. Failure to thumbnail does not fail the scene save. A thumbnail records the page `seq` it was made from, so a list can tell a stale one, and the next person to open the page refreshes it.

The same pass can make the reading-size snapshot that agents use ([Search and agents](#search-and-agents)), at a larger size and only when `snapshot_wanted_at` on the page is newer than its last snapshot.

## Persistence and data model

Ensemble stores the drawings. The Hub is the editor. The API lives in this repository's hub-api, next to pages (`/api/pages`) and diagrams (`/api/diagrams`), not under `/api/node`.

Every drawing table, child tables included, has `userId` (`user_id`) with a Prisma relation to `User` and `onDelete: Cascade`, the way `BlockDiagram` does it. (`TaskPage` is the odd one: it has no Prisma relation, and its cascade is a database-only foreign key, `task_pages_account_lifetime_fkey`, added by the migration `20261006010000_account_data_lifetime`.) `exportAccountData` in `apps/hub-api/src/lib/account-data.ts` exports every model with a `userId` scalar, and `deleteAccountData` deletes every `userId` table by name, so a child row that relied on a join would be missed by one of them. On space content, `user_id` is the space. The signed-in person is recorded separately, the way `TaskPage.editorAccountId` records who last edited a page.

Drawing pages are not Hub pages. Hub pages stay the block documents the editor already saves.

Names below are proposals for a new Prisma migration under `apps/hub-api/prisma/migrations`. There is no drawing model in `schema.prisma` now. Every statement has to run on PGlite as well as on hosted Postgres.

### Why one row per element

The first draft stored each page as one `scene` JSON value, saved whole with a page revision and a 409 on mismatch. Three facts in the code argue against that:

- hub-api refuses request bodies over 4 MiB (`bodyLimit` in `apps/hub-api/src/app.ts`; only uploads, collab steps, plots, and a few others override it). A handwritten page of a few thousand freehand strokes, each with dozens to hundreds of points and pressures, reaches that as one JSON value. Every autosave would resend all of it.
- A `keepalive` request is capped at 48 KB in `apps/hub-web/lib/api.ts` (the platform limit is 64 KiB), so the save on `pagehide` that the first draft relied on cannot carry a whole page.
- The same person can have the page open in two Hub places, and the board surface later adds other people. A page-level 409 turns each of those into a conflict copy, and live collaboration would then need a second, element-level write path anyway.

Excalidraw already gives every element an `id`, a `version` that rises on each change, a random `versionNonce`, and since 0.18 a fractional z-order `index`. Storing those as rows lets the server keep the newest copy of each element with one conditional upsert. A save sends only the elements that changed. A second tab, an offline outbox, and a collaborator all go through the same write.

The cost is that opening a page reads one row per element. Milestone 0 measures that next to the stroke budget. If a dense page loads too slowly, the page row gains a cached copy of its live elements at a known `seq`, refreshed on idle, and a load becomes that copy plus the rows written since. That is an optimisation to add on evidence, not part of milestone 1.

### Tables

**drawing_documents**

| Column | Purpose |
| --- | --- |
| `id` | Public id |
| `user_id` | Space that owns the document. Matches `TaskPage.userId` |
| `surface` | `notes`, `diagram`, `board`, or `annotation` |
| `title` | Notebook / diagram / board / "Notes on <filename>" |
| `source_file_id` | For `annotation`, the Files id (`Document.id`) that was marked up. Null otherwise. Unique per space for annotations, so a file has one annotation document |
| `source_sha256` | For `annotation`, the original's hash when the document was made, to notice a changed file |
| `created_by`, `updated_by` | Account ids, when the space is shared |
| `created_at`, `updated_at`, `archived_at` | List and archive |

There is no `room_id`. A room follows a drawing through `NodeRoomPage` ([Other repositories](#other-repositories-ensemble-node-and-ensemble-app)).

**drawing_pages**

| Column | Purpose |
| --- | --- |
| `id` | Page id, used in `/draw/[pageId]` |
| `document_id` | Parent |
| `user_id` | Same space as the document |
| `position` | Fractional index as text. Reorder updates one row |
| `title` | Default "Page 1", "Page 2", or the source page number for annotation |
| `seq` | Big integer, starts at 0, rises by one for each accepted element batch. The page's change counter |
| `settings` | JSON: `viewBackgroundColor`, `gridSize`. Shared by everyone who opens the page. The viewport is not here |
| `source_page_index`, `page_width`, `page_height` | Annotation only: which source page, and its size in page coordinates |
| `element_count`, `approx_bytes` | Kept on each write, for the page budget and the list |
| `search_text` | Title plus the typed text elements in reading order, for Hub search |
| `last_input` | `pen` or `pointer`, for progressive enhancement on reopen |
| `thumbnail_seq`, `snapshot_seq` | The `seq` the stored thumbnail and snapshot were made from |
| `snapshot_wanted_at` | Set when an agent asks for a page whose snapshot is stale. The next Hub client on the page makes one on idle |
| `swept_through_seq` | Tombstones written at or before this `seq` have been removed. A catch-up from an older `seq` gets 410 and reloads the page |
| `created_at`, `updated_at`, `updated_by`, `archived_at` | List, presence, archive |

**drawing_elements**

| Column | Purpose |
| --- | --- |
| `page_id`, `element_id` | Primary key together |
| `user_id` | Same space as the page |
| `version`, `version_nonce` | Copied from the element, used by the merge |
| `z_index` | Excalidraw's fractional `index`. A page loads in `(z_index, element_id)` order |
| `is_deleted` | Tombstone. A deleted element keeps only `id`, `type`, `version`, `versionNonce`, `index`, and `isDeleted` in `data`; its points are dropped |
| `data` | The element as Excalidraw produced it, JSON. Includes `customData.ensemble` (attachments, background role) |
| `seq` | The page `seq` of the batch that last wrote this row. Indexed with `page_id` for "changes since" |
| `updated_by`, `updated_at` | Who last changed it |

**drawing_blobs**

| Column | Purpose |
| --- | --- |
| `id` | Row id |
| `user_id` | Same space as the document |
| `document_id` | Parent document |
| `page_id` | Set for `thumbnail` and `snapshot`. Null for `image`, which any page of the document may reference |
| `role` | `image`, `thumbnail`, or `snapshot` |
| `file_id` | For `image`, Excalidraw's file id, which `generateIdForFile` makes the SHA-256 of the bytes. Unique per document |
| `mime`, `size`, `sha256` | Checked on upload |
| `bytes` or `blob_key` | Bytes in Postgres (desktop, CLI, local) or in Azure Blob under the `drawings/` prefix when `ENSEMBLE_FILE_STORAGE=azure-blob`, through `apps/hub-api/src/lib/blob-store.ts`, mirroring `apps/hub-api/src/files/originals.ts`. The hourly sweep (`jobs/blob-sweep.ts`) learns the prefix |
| `created_at`, `created_by` | |

Both fractional keys, `drawing_pages.position` and `drawing_elements.z_index`, are compared byte by byte, as Excalidraw compares them. The database's default collation (`en_US.utf8`) sorts them differently (it puts `a0` before `Zz`), and a page loaded in the wrong order makes Excalidraw repair its indices and bump versions on every open. The migration SQL declares both columns `COLLATE "C"`, and every `ORDER BY` on them names it as well. PGlite accepts the same SQL.

One page holds one scene. A notebook is an ordered list of pages. Annotation of a 12-page PDF is one document and 12 pages, each holding one locked background element plus the ink and text on that page.

Hub page history (`PageRevision`, coalesced within five minutes, at most 30, in `apps/hub-api/src/pages/history.ts`) stores block-editor JSON. Diagram history (`BlockDiagramRevision`) stores one DSL snapshot per version. Neither table stores drawing elements. Drawing history, when it exists, is its own table.

### The element write

`POST /api/drawings/pages/:pageId/elements` with `{ clientId, elements, lastInput? }`. `elements` are whole elements, not diffs, so a repeated request is harmless.

1. Ids are de-duplicated within the batch (the highest version is kept), because `ON CONFLICT` cannot touch one row twice in a statement. Every element goes through `validateElement` from `@ensemble/drawing` ([Security](#security)) on its own. A refused element is answered in `refused: [{ id, reason }]`, and the rest of the batch goes on. A well-formed edit or delete of an element already on the page is always accepted; the page budget refuses only new elements, so a person over it can still erase their way back.
2. In one transaction, the page row is locked (`SELECT … FOR UPDATE`, as `apps/hub-api/src/pages/store.ts` does), and each element is upserted with `INSERT … ON CONFLICT (page_id, element_id) DO UPDATE … WHERE` the incoming copy wins: a higher `version`, or the same `version` and a lower `version_nonce`. That is Excalidraw's own rule (`reconcile.ts` upstream). The statement goes through `$queryRaw` with `RETURNING element_id`, so the server knows which rows it wrote; `$executeRaw` returns only a count. The codebase already uses `ON CONFLICT` (`apps/hub-api/src/included/budget.ts`) and has many raw statements. If at least one row was written, `seq` rises by one and those rows carry it. A batch where everything lost or was refused leaves `seq` alone and sends no notice, so watchers never see a gap that is not there.
3. The response is `{ seq, accepted, superseded, refused }`, where `superseded` holds the server's copy of each element that lost. The client applies those with `captureUpdate: NEVER`, removes refused elements from the canvas with a note saying why, and drops all three kinds from the outbox.
4. After commit, a `drawing.changed` notice (`{ documentId, pageId, seq, clientId }`) goes out on `/api/events` ([Collaboration](#collaboration)). It carries no elements; clients with the page open fetch what changed. `search_text`, `element_count`, `approx_bytes`, and `last_input` are updated in the same transaction when they change.

A batch is at most 1,000 elements and 2 MiB, half the global body limit; the client splits larger sets. Correctness does not depend on one API process: the conditional upsert is the arbiter. Only the event fan-out is in-process, as it already is for page steps.

Reads:

- `GET /api/drawings/pages/:pageId` returns the page row, its live elements, the `seq` they reflect, and the list of image file ids with their mime types.
- `GET /api/drawings/pages/:pageId/elements?since=<seq>` returns every row written after `seq`, tombstones included. A client that sees a gap in event `seq` numbers, or comes back from offline, catches up with it.

Tombstones stay as small rows so an older copy of a deleted element cannot bring it back. A sweep removes tombstones older than the outbox's maximum age ([Autosave](#autosave)) and moves `swept_through_seq` forward; a catch-up from before that gets 410, and the client reloads the page. Remote tombstones go through `restoreElements` before they reach Excalidraw, and `validateElement` accepts the tombstone shape (`id`, `type`, `version`, `versionNonce`, `index`, `isDeleted`) as well as full elements.

### Binaries, thumbnails, and snapshots

Drawing binaries are not Files rows:

- A hosted account has 20 files and 100 MB in total across its spaces (`apps/hub-api/src/lib/hosted-limits.ts`). A notebook's thumbnails alone would use that up.
- `Document` has no hidden flag. Every row shows in the Files grid and in search, and gets text extraction and a summary unless `summarize: false`.
- Room messages and the phone app already show Files rows to people. A thumbnail is not something a person filed.

So drawing bytes live in `drawing_blobs`, with the same storage backends as Files originals:

- Images a person inserts on a whiteboard: `PUT /api/whiteboards/:id/files/:fileId`, JSON with base64 like `filesApi.upload`, at most 4 MB (Excalidraw's own cap on an inserted file), 64 MB per whiteboard and 512 MB of drawing pictures per space. The server checks that `fileId` is the SHA-256 of the bytes, sniffs the type, and accepts png, jpeg, gif, and webp only. SVG is refused ([Security](#security)); the editor rasterises it to PNG first and points the image element at the PNG's hash. `GET /api/whiteboards/:id/files/:fileId` serves them with access checked through the whiteboard, and `Cache-Control: private, immutable` because the id is the content hash. The editor saves an image element only after its picture is stored.
- Thumbnails: `PUT /api/whiteboards/:id/thumbnail` (`{ seq, data }`), WebP or JPEG, at most 256 KB, one per page, replaced in place; one of an older `seq` than the stored one is ignored and one past the page's `seq` refused. `GET /api/whiteboards/:id/thumbnail` answers it with an `ETag`.
- With the server's blob store on (`ENSEMBLE_FILE_STORAGE=azure-blob`), the bytes go under `drawings/<space>/<document>/` and the hourly blob sweep (`jobs/blob-sweep.ts`) removes those no `drawing_blobs` row holds; otherwise they sit on the row.
- Snapshots: the reading-size picture agents use, same rules as thumbnails, at most 2 MB, made only on demand.

A scene that references a missing image shows Excalidraw's broken-image placeholder for that element and still shows the ink. On load, the client fetches the images the page references and passes them in `initialData.files`, or with `addFiles` after the first paint when there are many.

How drawing storage counts on the hosted plan (inside the Files allowance, or a separate drawing allowance in `hosted-limits.ts`) is an owner decision ([Decisions for the owner](#decisions-for-the-owner)). Either way it has a cap, and the 413 reads like the Files one ("Drawings can hold up to … MB of pictures").

### What is stored, and what is not

Stored: each element as the editor produced it, including `version`, `versionNonce`, `index`, freedraw `points`, `pressures`, and `simulatePressure`, and `customData.ensemble`. Page settings: background colour and grid.

Not stored: the viewport (it is per person, in `localStorage` under the page id), selection, the open menu, the active tool, collaborators, and the in-progress `newElement`. Tool choices (colour, width) are a per-person preference in the browser; losing them is acceptable.

A whole-page Excalidraw file is assembled only when one is needed (a later "Download as .excalidraw", the Format X transform path), by `toExcalidrawFile(page, elements, files)` in `@ensemble/drawing`:

```json
{
  "type": "excalidraw",
  "version": 2,
  "source": "https://app.ensemblework.com",
  "elements": [],
  "appState": { "viewBackgroundColor": "#ffffff", "gridSize": null },
  "files": {}
}
```

`serializeAsJSON` is not used for saving: it drops deleted elements in both of its modes, and the merge needs tombstones.

### Versioning

- Elements merge one by one on `version` / `versionNonce`. There is no page-level 409 for drawing content and no conflict state in the editor.
- Page and document fields (title, position, settings, archive) are ordinary `PATCH` saves with the existing field-merge guard (`_base` and the `SAVE_CONFLICT` 409 in `apps/hub-api/src/lib/save-conflict.ts`).
- Named history (scrubbable versions) is a later table, `drawing_page_revisions`, holding the live elements at a `seq`, written on a coarse cadence (a checkpoint after a stretch of continuous editing, plus an explicit checkpoint). It is not written on every save. Retention has a cap; page history's cap is 30 checkpoints, and drawing history can follow that order of magnitude. Restoring a checkpoint writes its elements back with versions above the current ones, so the restore is an ordinary edit that other tabs receive. It is out of milestone 1.

### Autosave

The diagram editor (`apps/hub-web/components/diagrams/editor.tsx`) is the model for timing: about 800 ms after the last change. Drawings add a dirty set and an outbox:

- The provider keeps a map of element id to `version`. When a change settles (pointer-up, or 800 ms without changes), it compares that map with `getSceneElementsIncludingDeleted()` and adds every element whose version moved to the dirty set. Points inside an active stroke never cause work, because the stroke's element is not compared until the pen lifts.
- The dirty elements are written first to an IndexedDB outbox (database `ensemble-draw`, keyed by account, space, page, and element id), then sent. An element leaves the outbox when the server's answer shows that version accepted, superseded, or refused. Before anything enters the outbox, `sanitizeForSave` from `@ensemble/drawing` drops element types the server refuses (with a note to the person), strips unknown `customData` keys (library items can carry them), rasterises SVG pictures to PNG, and holds an image element back until its bytes are stored, so the outbox never holds something the server will refuse forever. Page co-editing already keeps per-tab drafts in `sessionStorage` (`apps/hub-web/components/pages/use-collab.ts`); a drawing outbox is larger and has to outlive the tab, so it is IndexedDB.
- A finished stroke is sent about 250 ms after the pen lifts, so a mark is safe even if the next thought takes a while. One request per page is in flight at a time; changes made meanwhile wait for the next batch.
- The provider's id-to-version map is updated on every apply (another client's elements, superseded copies, its own accepted ones), so applied elements never look dirty and are never echoed back. It also keeps `known`, the highest `seq` it has fully applied, including the `seq` in its own responses. A notice or response that skips past `known + 1` triggers `GET …/elements?since=<known>`.
- On `visibilitychange` to hidden and on `pagehide`, the outbox is already on disk. If what is unsent fits under the 48 KB `keepalive` cap it is also sent with `keepalive`; otherwise it goes on the next open. iPad Safari discards background tabs, and this is the case the outbox is for.
- On open, the provider reads the outbox for that page, merges it over the server's elements with the same rule, shows the result, and sends it.
- Signing out first tries to send what is unsent. If anything is still unsent, the page says how many changes would be lost and asks before signing out; only then is that account's outbox cleared.
- A permanent refusal (403 after removal from the space, 404 after the module is turned off or the page is archived elsewhere) stops sending for that page. The page shows "Couldn't save" and offers "Download my version", an `.excalidraw` file built by `toExcalidrawFile`, so nothing is dropped silently.
- The outbox keeps an entry for at most 30 days. Older entries are offered as that download, then dropped. The tombstone sweep waits at least that long.
- `apps/hub-web/lib/leave-guard.ts` is asked to guard leaving only when the outbox could not be written (IndexedDB unavailable or full). Do not add a second `beforeunload` listener beside it.
- Status in the page chrome: "Saving", "Saved", "Saved on this device" (offline or failing, with the reason in the server's words), and "Couldn't save" when even the outbox failed.
- Thumbnails are a second, slower pass and never block a save.
- Switching pages writes the dirty set to the outbox (fast), lets the request finish in the background, and mounts the next page with `key={pageId}`.

### Drawings API and sync

Built (session W1), following [stylus-drawing-build.md](stylus-drawing-build.md#data-model-and-routes), which replaced the earlier sketch of `/api/drawings/pages/:pageId/…` routes. Element types, validation, the merge and anchors are `@ensemble/drawing` ([packages/drawing/README.md](../packages/drawing/README.md)).

**Tables** (migration `20261218100000_drawings`): `drawing_documents` (`target_kind` `page`, `project`, `meeting`, `diagram`, `file`, `template` for a page template's ink, or `whiteboard`; `target_id` unique per space and kind, null for a whiteboard; `source_sha256`; `background`, the paper behind the ink, null for none), `drawing_pages` (`position` and `seq`, `settings`, file page index and size, counts, `search_text`, `last_input`, `swept_through_seq`), `drawing_elements` (key `page_id`, `element_id`; `version`, `version_nonce`, `z_index`, `is_deleted`, `data`, `size`, `seq`, `anchor_lost_at`) and `drawing_blobs` (no routes yet). `position` and `z_index` are `COLLATE "C"`. Every table has `user_id` with a cascading relation to `User`, so account export and deletion cover them. Triggers delete a target's documents when the page, project, meeting, diagram, file or page template row is deleted.

**Routes** (`apps/hub-api/src/routes/drawings.ts`, store `src/drawings/store.ts`). `:kind` is a literal segment, one route pattern each: `page`, `task` (a task's page, by the task's id), `project`, `meeting`, `diagram`, `file`, `whiteboard` (the document's own id).

| Route | Does |
| --- | --- |
| `GET /api/drawings/:kind/:id` | `{ document, target }`: the target's document and its pages (no elements), or `null` when nothing is drawn there; `target` is the stored target, `{ kind, id, taskId, title }` (a task's page id for `task`, the document's id for a whiteboard), even before anything is drawn |
| `POST /api/drawings/:kind/:id` | Find or make the document: 201 when made, 200 when found. A file sends `{ pages: [{ width, height }] }` (page coordinates, at most 2,000) and gains pages when a longer list arrives. A task whose page was never written answers 409 `no_page`; a whiteboard is made by W6's routes (`createWhiteboard` in the store) |
| `PATCH /api/drawings/:kind/:id` | `{ background }`, one of `DRAWING_BACKGROUNDS` (`@ensemble/shared-types/drawing-backgrounds`): sets the paper behind the ink, making the document when needed, and answers `{ document, target }`. Every document view carries `background` (`none` when unset). A `file` answers 400 `no_background` ([build doc](stylus-drawing-build.md#data-model-and-routes)) |
| `GET …/pages/:pageId` | `{ document, page, seq, elements }`: the live elements in z-order (lost ink included; the host hides it) and the `seq` they reflect, read as one snapshot. `page` has `settings`, `elementCount`, `lastInput`, `budget` |
| `GET …/pages/:pageId/elements?since=<seq>` | `{ seq, elements }`: rows written after `since`, tombstones included. 410 `reload` when tombstones past `since` were swept or more than 5,000 rows or 16 MiB changed: read the page again |
| `POST …/pages/:pageId/elements` | The element write: `{ clientId, elements, lastInput? }` → `{ seq, wrote, accepted, superseded, refused, kept }`; `seq` is this batch's own only when `wrote`, otherwise the page's current one; `kept` holds the stored copy of each refused element the page already has, for the sender to put back. At most 1,000 elements and 2 MiB (400 `too_many`, 413 `too_large`); each element is validated on its own (`refused: [{ id, code, reason }]`); pages, projects, meetings, diagrams and files take `freedraw` only and a whiteboard every allowed type (`type`); anchors must suit the target, `text` or `block` on pages, projects and meetings, `node` on diagrams, none on files and whiteboards (`custom_data`); no change, a delete included, may move an element's version more than `VERSION_JUMP_MAX` past the stored one, or past 0 for an id the page does not have (`version`); new elements past `INK_PAGE_LIMIT`, and new or growing live elements past `INK_PAGE_BYTES` (32 MiB of UTF-8 JSON) on the page or `INK_SPACE_BYTES` (512 MiB) across the space's drawings, are refused (`budget`; shrinking, and erasing a mark the page has, go through). A delete of a mark the page never had (drawn and erased before it was sent) is accepted without writing a row. The space total is read at most every 30 seconds and kept current by this process's writes, so the space cap is soft: writes on other pages at the same moment can pass it by a batch each; images need their `fileId` in `drawing_blobs` (`file`). Under the page's row lock each element is upserted only when it wins the merge; an identical copy counts as accepted. `seq` rises by one when anything was written. 404 `archived` on an archived document or page |

Every route resolves the target in the request's space (not in Trash) and checks that the page belongs to that target's document, so a page id from elsewhere is 404. The routes are class `shared` in `sharing/policy.ts`, like their targets; `SHARE_RULES` give page, task and diagram shares their item's ink at their role, a meeting share read-only, and a board share task pages' ink ([29](29_SHARING.md)). Element writes have a rate limit per person and page, whichever route names the page (`ENSEMBLE_RATE_DRAWINGS_LIMIT` per `ENSEMBLE_RATE_DRAWINGS_WINDOW_SEC`, 600 a minute). A page's `search_text` is rebuilt from at most 2,000 typed text elements and about 100,000 characters, cut in SQL, when one of them changes.

**Notice.** After a write, and after the retention pass deletes lost ink, `drawing.changed` goes on `/api/events` with `{ kind, id, taskId, documentId, pageId, seq, clientId }` and `about: { kind, id }` naming the target (`id` is the document's for a whiteboard). It carries no elements. A background change sends the same notice with `background` added, `clientId` null and the page's current `seq`. `shareSees` in `lib/sse.ts` sends it to page, diagram and meeting shares of that item, task shares of that task, and board shares for task pages. hub-web re-dispatches it on `window` as `DRAWING_CHANGED_EVENT` (`lib/events.ts`).

**Lifecycle.** A target in Trash hides its ink; restoring brings it back; purging deletes it (triggers). Duplicating a page or diagram, saving a page as a template and making a page from one copy the live ink with its element ids, and the background (`copyInk`); when the copy would pass the space's ink total, the record is copied without its ink and the answer carries `inkLeftBehind: true`. `markLostInk(db, { space, target, ids })` (inside the save's transaction; it locks the target's page rows first, as the element write does) marks ink whose block (text and block anchors) or node is not in `ids` and clears the mark when it is back; every diagram write (`PATCH`, restore, and the assistant's `hub_update_diagram` and `hub_edit_diagram`) calls `judgeDiagramInk` in its own transaction, and every page, project and meeting write whose block ids changed calls `judgePageInk`, which reads the ids from the stored content under the same lock (the build doc's D2, "Block ids"). The retention pass deletes ink lost for 30 days (as tombstones one version up, so open tabs drop it) and removes tombstones older than 30 days, moving `swept_through_seq`, one page at a time with the page row locked first (as the element write does).

**Sync in the Hub** (`apps/hub-web/lib/draw/`). `useDrawingSync(kind, id, { pageIndex, pageSizes, onRemote, onReset, onRefused, lastInput })` returns `{ sync, snapshot }` for one canvas: a target, and for a file its page index. The canvas mounts with `snapshot.elements` once `snapshot.loaded` and calls `sync.update(changed)` when a stroke ends or a change settles (the whole scene works too: only elements newer than the copy known here are taken, so a scene passed before it applied a remote change sends nothing stale). `onRemote(elements)` replaces the canvas's copies by id with these, as given and without an undo step: other tabs' and people's changes, the server's winning copies, the stored copy of a refused edit (older than the canvas's copy: the edit is reverted, the mark stays, since everyone else still sees it), and this tab's own elements when saving cleaned them (a dropped unsafe link). The store has already merged them, so the host does not merge again. `onReset(elements)` replaces the scene after a page is read again. `onRefused(refusals)` removes elements that were never stored and can never be; a refused change to a stored element never reaches it, and `budget` refusals are not "never": erasing makes room. A refused edit is put back only while the copy the tab knows is still the refused one or older than the stored one, so a newer copy that arrived meanwhile stays; a refused copy the canvas passes again is not resent. Show `SAVE_LABELS[snapshot.status]`:

| `status` | Label | When |
| --- | --- | --- |
| `saving` | Saving | Changes are in the outbox and on their way |
| `saved` | Saved | Nothing waits |
| `device` | Saved on this device | This tab's changes wait because the server cannot be reached or refused for now (with `reason`); retried with backoff, and on `online` and a reopened stream |
| `failed` | Couldn't save | Refused for good (401, 403, 404, 410), or the server is away and this browser has no outbox. `sync.exportFile()` builds "Download my version" |
| `off` | Drawing is turned off in this space | The module is off: nothing is sent and the outbox keeps the changes |

Inside, `DrawingSync` (`sync.ts`) reads the target's document if it has one, replays this device's outbox over the server's elements with the merge rule (`snapshot.replaced` counts changes that lost to newer edits; entries past 30 days are not sent but offered in `snapshot.stale` and `exportFile`), and makes the document on the first stroke. A change goes through `sanitizeForSave`, into the IndexedDB outbox (`outbox.ts`, database `ensemble-draw`, one entry per account and space, canvas and element), and to the server 250 ms later, one request at a time, split into batches the server accepts. A notice for its canvas with a higher `seq` triggers `?since=` (one that arrives while the page is being read is caught up after); a write answer that did not write, or skips past the applied `seq`, does too; 410 reads the page again, and a failed catch-up or read is retried with backoff. Its own notices (same `clientId`) are skipped. Host callbacks that throw are logged and do not stop the store. Outbox entries are keyed by the stored target once the server has named it (in the document answer, even before anything is drawn), and a task page's entries under its task's key are replayed too, so a task page opened as `task` or as `page` sees the same unsent marks, its first strokes made offline included. When the tab is hidden or closed, a batch under the 48 KB keepalive limit is sent with `keepalive`; anything larger waits in the outbox for the next open. Without IndexedDB, or when writing to it fails (`snapshot.outboxFailed`), leaving the page with unsent marks asks first (`useLeaveGuard`). Tests: `lib/draw/sync.test.ts`, and `lib/draw/outbox.test.ts` on `fake-indexeddb`.

### Whiteboard

Built (session W6), following [stylus-drawing-build.md](stylus-drawing-build.md#d4-whiteboard-a-new-tab-with-live-collaboration). Behind the `drawings` module like every drawing route.

**Routes** (`apps/hub-api/src/routes/whiteboards.ts`, store `src/drawings/whiteboards.ts`; class `shared` in `sharing/policy.ts`, like diagrams). A whiteboard is a drawing document of kind `whiteboard` with one page; its elements go through `/api/drawings/whiteboard/:id`, which takes every allowed element type.

| Route | Does |
| --- | --- |
| `GET /api/whiteboards` | The space's whiteboards, newest first (`?archived=1`: the archived ones), at most 500: title, who made and last changed it, page id, `seq`, element count, `thumbnailSeq`, background |
| `POST /api/whiteboards` | Makes one (`{ title? }`, spaces tidied, at most 200 characters) with its page: 201 |
| `GET /api/whiteboards/:id` | One whiteboard, archived or not |
| `PATCH /api/whiteboards/:id` | `{ title?, archived?, background? }`: rename, archive or restore, or set the shared background colour (`drawing_pages.settings.viewBackgroundColor`, a hex colour or `transparent`; null clears it). An archived whiteboard can be read; the element write answers 404 `archived` |
| `PUT` / `GET /api/whiteboards/:id/thumbnail` | The list's picture ([Binaries](#binaries-thumbnails-and-snapshots)) |
| `PUT` / `GET /api/whiteboards/:id/files/:fileId` | Inserted pictures ([Binaries](#binaries-thumbnails-and-snapshots)) |

Each change publishes a `whiteboard` event (`{ id }`) on `/api/events`; open lists and boards read again (`components/live.tsx`), and a list also reads again, at most every 3 seconds, on `drawing.changed` for a whiteboard.

**Hub** (`apps/hub-web/components/whiteboard/`, `app/(hub)/whiteboard/`). `/whiteboard` lists the boards as cards with their thumbnails on the board's own paper colour (turned for the dark theme the way Excalidraw turns its canvas), search, Recent or Name order, Whiteboards or Archived, and a menu to rename, archive (with Undo) or restore. `/whiteboard/[boardId]` is the editor: a bar with the title (renamed in place), the save state (`SAVE_LABELS`) and "Download my version" when saving stopped, and the canvas. The sidebar entry, Jump to and the hover prefetch show only with the `drawings` module (`moduleForPath`); hovering it starts loading the adapter.

- The canvas mounts once `DrawingSync` has read the page, with its live elements, the shared background, and the Hub's theme, fitted to the board (never zoomed past 100%). `onSettle` (pointer-up at once, otherwise 800 ms after the last change, never mid-gesture) hands the scene to `sync.update`; an image element waits until its picture is stored. `onRemote` copies replace the canvas's by id as given (the store has merged; an edit the server refused comes back as its stored copy), except an element the person is changing at that moment or changed since the last settle: they are sorted by z-order and restored with Excalidraw's `restoreElements` without repairing bindings (a batch holds only what changed, so a label arriving alone keeps its container), then the scene is ordered by `index`. Applying them never hides a change of this tab's still waiting to settle: the adapter keeps, per element, the version it last handed to `DrawingSync` or took from it, and an element whose version differs is the next settle's to send, whatever arrives meanwhile (a shape dragged and held still, or a rectangle drawn and held, while another tab's change lands, is saved when the pointer lifts). A copy that arrived for an element still in the person's hands waits for that settle: it goes on the canvas if the person changed nothing after all, and otherwise this tab's copy goes out lifted above it, as if the edit had come first. `onReset` replaces the scene; `onRefused` (elements never stored) takes them off the canvas and says why.
- Leaving settles first: the editor's layout cleanup (before `DrawingSync` flushes as it unmounts) and capture listeners on `pagehide` and `visibilitychange` (before the sync's own) hand the last change over, so a label typed just before leaving or closing the tab is saved. Archive waits for pictures still uploading, settles, and waits until `DrawingSync` has nothing unsent and nothing in flight before it archives (a send after the archive would be refused); if saving cannot finish within 15 seconds it does not archive and says so. Leaving a board whose thumbnail is older than its page makes one from the scene as it was.
- Pictures: `generateIdForFile` is the SHA-256 of the bytes; a picture stored under another id (an SVG made a PNG, a large photo Excalidraw downscaled, one pasted with another id) has its elements re-pointed, and the first id is remembered so the same file inserted again is re-pointed on settle. Others' pictures are fetched as their elements arrive and added with `addFiles`. "Download my version" includes the pictures.
- Files dropped on the canvas: a picture goes in as a plain picture, and nothing else is taken ("Only pictures can be dropped on a whiteboard."). Excalidraw would load an `.excalidraw` file, or a PNG or SVG it exported with the scene inside, in place of the tab's scene, out of `DrawingSync`'s sight; the adapter stops the drop, draws such a PNG again without the scene (an SVG loses its scene marker), and hands Excalidraw the plain picture. Text, links and library items dropped keep Excalidraw's own handling.
- Pen first: the first pen touch on a board still on the selection tool switches to the pen before Excalidraw sees it (Excalidraw then turns on its own `penMode`), and the device remembers it (`ensemble.whiteboard.pen`): the next board opens with the pen and pen mode on.
- Two erasers. While an eraser is in hand a chooser sits by Excalidraw's eraser button (`eraser-choice.tsx`; under it when the tool bar is at the top, over it when the bar is pinned to the bottom): **Object**, Excalidraw's own eraser, removes whole strokes and shapes; **Pixel** (`pixel-eraser.ts`, Excalidraw's custom tool `pixel-eraser`) rubs out pen strokes only where it passes, within 10 screen pixels of its path. It cuts each freedraw element it crosses (not locked ones, never shapes, text or pictures) where the line leaves its reach, between points too, and replaces it with a new freedraw element for each part left (a new id, the original's style, group and link, pressures kept in step, placed after the original in z-order); parts under half a scene unit are dropped and the original is written erased, one version up. The cuts show while it rubs (without undo steps), and at pointer-up the whole gesture goes into Excalidraw's history as one step and the settle that follows sends it once, the erased strokes and the new parts, through `DrawingSync` like any edit, so other screens get it as the usual element write and `drawing.changed`. A pen's eraser end (`button` 5 or `buttons & 32`, `isEraserEnd`) uses the eraser last taken up on this device, remembered in `localStorage` `ensemble.whiteboard.eraser`: Excalidraw's own by default, or, once the pixel eraser was chosen, a pixel eraser gesture on the canvas whatever tool is in hand, which stays in hand afterwards (the press is taken before Excalidraw, which would switch to its object eraser). With the pixel eraser in hand Excalidraw's eraser button shows as selected.
- On a desktop (`(hover: hover) and (pointer: fine)`), the pointer on the canvas is the pen's dot, as wide as its line at the current zoom and in its colour (the dark theme's colour on a dark board), and each eraser's circle (`tool-cursor.ts`, applied over Excalidraw's own pointer by `whiteboard.css`); it gives way while the view is panned with the space bar or the middle button. Touch screens (`(hover: none), (pointer: coarse)`) hide the tools' keyboard shortcut numbers, as Excalidraw's phone bar already does; a pen or finger rubbing with the pixel eraser shows its circle on the board. `apps/hub-web/e2e/whiteboard-erasers.mjs` checks both erasers, one undo step, the pointer and the shortcut numbers on a running Hub.
- Read-only (`viewModeEnabled`): a viewer of the space, an archived board, a drawing module turned off, or saving stopped for good.
- `onLinkOpen` opens records, Hub pages and `ensemble://` handles in the Hub (`ensembleLink`, as links in pages do); other links keep Excalidraw's own handling. The canvas menu holds the shared background colour and, for editors, Archive whiteboard. The Library button is hidden (by its class name, `.default-sidebar-trigger`; checked on an Excalidraw upgrade): it offers libraries.excalidraw.com, whose "Add" nothing here receives. In the dark theme Excalidraw's tool bars and menus use the Hub's surfaces.
- The sidebar shows Whiteboard as a full row under Pages and Boards (not among the pinnable tools); the Hub's floating Ask button keeps above Excalidraw's footer (`data-launcher-floor`, sized from the footer).

**Live collaboration** (`src/drawings/whiteboard-live.ts`, `components/whiteboard/live.ts`). In memory in the API process, like the event stream and presence.

| Route | Does |
| --- | --- |
| `POST /api/whiteboards/:id/watch` | `{ client, open, edit }`: this screen has the board open (at once, then every `renewMs`, 15 s, and when the tab comes back) or no longer (`open: false`, sent with `keepalive` on `pagehide`). `edit` asks for one of the board's `WHITEBOARD_LIVE_EDITORS` (5) places. Answers `{ editing, limit, screens, renewMs, expiresMs, people }` (`screens`: how many screens have the board open, this one included). Class `live`: a viewer of the space watches without asking for a place; an archived board gives none. Members only: someone shared one item or holding a public link gets the 404 a board outside the space gets. A person keeps at most `SCREENS_PER_PERSON` (8) screens on a board, a new one dropping only their own oldest; a board with `SCREENS_MAX` (200) refuses a new screen with 429 `board_full` rather than dropping anyone. Its own limit per person and board (`ENSEMBLE_RATE_WHITEBOARD_WATCH_LIMIT`, 60 a minute) |
| `POST /api/whiteboards/:id/pointer` | `{ client, pointer: { x, y, tool, down } }` in scene coordinates, at most about twelve a second; 204. `client` must be a screen of this person watching the board (409 `not_watching` otherwise) |
| `POST /api/whiteboards/:id/live` | `{ client, stroke, pointer? }`: a freehand stroke in progress, the points drawn since the sender's last frame (`from` is the index of the first, at most 600 a frame, `pressures` the same length) with its position, colour, width and opacity, about ten a second, `done` when the pen lifts; 204. Same `client` rule |

- **Places.** A place is a person's: their tabs share it. Five people on one board means the space is shared with at least four others; a space can be shared with up to five ([29](29_SHARING.md) §1), so a sixth person can be on a board without a place. A screen not renewed for `WATCH_EXPIRES_MS` (45 s) is dropped by a sweep every 5 s, and a person keeps their place while any of their screens is there. Free places go to the people waiting, first come first served, without their asking again. Removal from the space (`onMemberRevoked`) drops their screens at once. The element write on a whiteboard (`routes/drawings.ts`), pointer and live frames answer 409 `editor_place` to someone without a place; `DrawingSync` keeps such marks in the outbox (Saved on this device) and the editor asks for a place again. The editor also asks again at once when the event stream reopens (`LIVE_REOPENED_EVENT`: the API restarted and lost who was here), and opens the board again when the page comes back from the back/forward cache (`pageshow` with `persisted`); a closed board renews nothing. While people draw, only one of them may archive the board (409 `drawing_now` otherwise; the editor offers Archive only to a screen with a place or when nobody draws): archiving would end everyone's drawing. The places cap drawing, not renaming or the background colour.
- **Frames.** `drawing.pointer`, `drawing.live` and `drawing.watchers` (`{ kind: "whiteboard", id, limit, screens, people }`, sent when who is on the board, who draws or how many screens there are changes) go on `/api/events` with `Frame.watchers`: `lib/sse.ts` delivers them only to streams whose ticket named a watching screen (`POST /api/events/ticket { client }`, `liveClientId()` in `lib/events.ts`), never the sender's own, so they reach only that board's screens. A screen sends pointer and live frames only while another screen is on the board (`screens` above one). They go through the Hub's origin like every request (it carries the session wherever the API runs), as fire-and-forget requests: a 401 stops this screen's frames and never sends the person to sign in (`request(..., { noSignInRedirect: true })`). They have their own limit per person and board (`ENSEMBLE_RATE_WHITEBOARD_LIVE_LIMIT`, 1,200 a minute), the element write keeps its own, and the three routes log only warnings. A receiver keys strokes by `accountId:client:id`, keeps only frames that follow on from what it has (`from` equal to its point count: a lost or out-of-order frame, or a stroke joined midway, waits for the finished element), and stops a stroke growing at 4,000 points. A stream opened without a ticket (the phone app's, with its key) names its screen with `GET /api/events?client=`.
- **On screen.** Others' cursors are drawn over the canvas (`LiveLayer` in the adapter), keeping their size on screen, with each person's name and the colour the board gave them (distinct on a board, from `colorFor`); Excalidraw is given no collaborators, since 0.18.1 colours cursors by a hash of the id and ignores the colour it is given. Their strokes in progress are drawn over the canvas, inside its scroll and zoom (one CSS transform, so panning redraws no outline; each stroke's outline is worked out again only when a frame brings it points), by the ink renderer, `InkOverlay` (`components/ink/overlay.tsx`), which draws Excalidraw's own freehand outline, so a stroke looks the same before and after it lands, turned like the canvas in the dark theme; they are never added to the scene, and each leaves when its element arrives through `onRemote`, after 3 s without a frame, or 6 s after its pen lifted. `isCollaborating` is on while the event stream is connected. The bar lists who is on the board, drawing first and watching faded, with how many places are taken; Excalidraw's own avatar row stays empty, and is hidden too (by its class names, `.UserList__wrapper` and the phone menu's `.UserList-Wrapper`, with `!important` because Excalidraw's stylesheet loads after the Hub's), since the board shares no viewport to follow. A person without a place opens the board read-only with the notice "5 people are drawing on this whiteboard: …. You can watch, and you can draw once one of them leaves.", and the canvas waits for the first watch answer, so nobody starts a stroke that cannot be saved. The list's cards show who is on each board; a change of who is on a board sends `whiteboard.live`, which reads the lists again (not each open board's record, which `whiteboard` does).


**Whiteboard stroke budget** (`apps/hub-web/e2e/whiteboard-budget.mjs`). Boards of handwriting-like freehand strokes (70 to 110 points each, with pen pressure) are written through the element write, then opened in the editor on a production build, in headless Chromium at 1440 × 900 on the build computer. For each size: the page read (size and time), the time from navigation until the board shows saved and has painted (the Hub shell included), frame times while panning and zooming (60 wheel scrolls, then 20 zoom steps), and frame times while a stroke is drawn on top, which is then checked as saved:

| Strokes | Page read | Read time | Open to interactive | Pan and zoom frames: median / 95th percentile, over 34 ms | Drawing frames: median / 95th percentile, over 34 ms |
| --- | --- | --- | --- | --- | --- |
| 500 | 1.1 MB | 208 ms | 2.5 s | 17 ms / 17 ms, 0% | 17 ms / 17 ms, 1% |
| 1,000 | 2.2 MB | 330 ms | 2.8 s | 17 ms / 17 ms, 0% | 17 ms / 17 ms, 1% |
| 2,000 | 4.3 MB | 687 ms | 3.7 s | 17 ms / 33 ms, 1% | 17 ms / 17 ms, 2% |
| 4,000 | 8.7 MB | 1.5 s | 6.0 s | 17 ms / 83 ms, 19% | 17 ms / 17 ms, 2% |

Drawing stays at 60 frames a second at every size (Excalidraw draws the stroke in progress on its own layer). Panning and zooming stay smooth to 2,000 strokes; at 4,000 one frame in five is slow and the board takes 6 seconds to open, with 8.7 MB to read. So `WHITEBOARD_PAGE_LIMIT` (`packages/drawing/src/limits.ts`) is 4,000, the same as `INK_PAGE_LIMIT`, not the plan's first 10,000: a board of 10,000 strokes would be over 20 MB to read, well past where panning stays smooth in desktop Chromium, and an iPad is slower. Shapes and text weigh far less than handwriting, so the count only binds on boards drawn mostly by hand. An earlier run on the same computer under heavier load gave the same picture (4,000 strokes: 95th percentile 117 ms, 20% slow frames, 7.1 s to open). The owner's iPad run confirms or moves the number.

## Security

Boards are shared, and later agents write elements, so the server treats every element as untrusted input. The rules live in `validateElement` in `@ensemble/drawing`, used by the element write, by agent insertion, and by the client before it applies remote elements.

- **Element types.** Allowed: `rectangle`, `ellipse`, `diamond`, `arrow`, `line`, `freedraw`, `text`, `image`, `frame`. Refused: `embeddable`, `iframe`, `magicframe`, and anything unknown. In the editor, `validateEmbeddable={false}` refuses every web embed (0.18.1 cannot hide the web-embed tool) and `aiEnabled={false}` removes the features that make `iframe` and `magicframe` elements.
- **Shape of the data.** Coordinates, sizes, and angles are finite numbers inside a bound. Freedraw `points` are pairs of finite numbers, at most 10,000 per element, and `pressures` is absent or the same length. Text is at most 20,000 characters. `customData` may hold only the `ensemble` key with known fields, at most 4 KB. A page refuses new elements past twice its stroke budget; edits and deletes still go through.
- **Links.** An element `link` may be `https:`, `http:`, `mailto:`, or a Hub path. Excalidraw sanitises links when it renders, but Node and the phone app show drawing text outside Excalidraw, so the server refuses other schemes instead of relying on one renderer.
- **Pictures.** Inserted images are png, jpeg, gif, or webp, sniffed from the bytes, never SVG; the client rasterises an SVG to PNG first. An `image` element is accepted only when its `fileId` exists in `drawing_blobs` for the same document, or is a `src:` background id for the document's own source file.
- **Backgrounds.** Only the server writes an element with `customData.ensemble.role = "background"`. A client write to one is superseded, not refused, so it cannot block the page ([Annotation backgrounds](#4-annotation-backgrounds)).
- **Access.** Every route resolves the page to its space and checks the caller against that space, and an element batch cannot name another page's elements. `sseHub` (`apps/hub-api/src/lib/sse.ts`) sends a frame to every member of the space unless the frame says otherwise, so every drawing frame carries `about: { kind: "drawing", id: documentId }` (which a single-item share matches in `shareSees`) and `ownerOnly: true` until `policy.ts` classes the drawing routes. Notices carry no content: a member who cannot open the page learns nothing a list would not show. Removal from a space ends the stream through the existing `sseHub.close`.
- **Rate.** Element writes and pointer posts are rate-limited per account and page with the existing Redis limiter, which works on the desktop stand-in too.
- **Personal data.** Drawings are space content. Account export includes every drawing table, blobs included, because each has `user_id`. Deletion removes them through the cascade and the `deleteAccountData` list. `search_text`, thumbnails, and snapshots are derived data and go with their page.

## Search and agents

Drawings join Hub search and the actions the assistant and nodes use, so a drawing is not a dead end for the rest of Ensemble.

**Search.** Hub search is `rankedSearch` in `apps/hub-api/src/context/graph/search.ts`: `ILIKE` per kind over a text column (pages use `searchText`, diagrams `title` and `source`, files `filename` and `summary`). Drawings add:

- `drawing_pages.search_text`, kept on each write: document title, page title, and the typed text elements in reading order.
- A `drawing` kind in `SEARCH_KINDS` and a branch in its query, behind `hasModule(ctx.modules, "drawings")` the way the diagram branch is, plus `moduleForKind("drawing")` in `packages/shared-types/src/modules.ts`; a path case in `context/graph/refs.ts` (to `/draw/<pageId>`); the kind in `searchHub` (`apps/hub-api/src/bridge/service.ts`); `recordContent` support (`apps/hub-api/src/workspace/mentioned.ts`); and the `ensemble://drawing/<pageId>` handle in `workspace/context-tools.ts`.

Handwriting is not searchable until recognition exists (step 5 of [Format X](#phased-recommendation)). Typed text is.

**Assistant and node actions.** Tools are defined with `defineTool`, registered in `apps/hub-api/src/assistant/registry.ts` by module, and exposed to `ensemble_act` through `BRIDGE_ACTIONS` and `ACTION_GROUPS` in `apps/hub-api/src/bridge/actions.ts`. Drawings add `apps/hub-api/src/assistant/tools/drawings.ts`:

- `hub_list_drawings`: documents and pages with titles and surfaces.
- `hub_get_drawing`: one page as text, the way diagrams already reach a model as their source ([38](38_AGENT_READABLE_FILES.md)). Surface and titles, typed text in reading order, shapes with their labels, arrows as "A → B" from `startBinding` / `endBinding`, which ink is attached to which text, and a count of freehand strokes. When a fresh snapshot exists it goes along as an image part, read from `drawing_blobs` by `apps/hub-api/src/files/model-input.ts`, not from a Files row.
- Write actions (`hub_add_drawing_elements`) wait for the transform path in [Style learning and interactive output](#style-learning-and-interactive-output). Until then, only the two read actions are allowlisted for `ensemble_act`.

There is no server-side renderer to make the snapshot, and the plan does not add one. A snapshot comes from a client: when an agent asks for a page whose snapshot is older than the page's `seq`, the tool answers from the text and says the picture is out of date, and sets `snapshot_wanted_at` on the page so the next Hub client to open it makes a fresh snapshot on idle.

## Other repositories: ensemble-node and ensemble-app

The canvas lives in one place, the Hub. Node and the phone app link to it, show drawings, and read them. Each repository's work is its own pull request, made after the Ensemble API it needs has merged. When a contract between them changes, both sides change together, as the Nodes tab did (`private/node-in-ensemble/BRIDGE.md`).

### ensemble-node

What is there today (`ensemblework/ensemble-node`, `apps/node-web`):

- No drawing, canvas, or ink code, and no Excalidraw or tldraw dependency.
- Inside the Hub, Node sends `open { path }` over the embed bridge for any Hub link (`lib/embed.ts` `toHubPath`, `lib/embed-client.ts` `routeHubClick`). A `/draw/<pageId>` link opens in the Hub with no bridge change. Standalone, it opens a new tab.
- Record references are typed in `lib/entity-text.ts` (`KINDS`, `refHref`, the `KIND_WORDS` pattern). Hub links go through `ENSEMBLE_LINKS.inSpace` (`lib/config.ts`), which switches the Hub to the right space first.
- The room Board (`components/chat/room-board.tsx`) lists the linked space's tasks, "Pages the room follows" (`NodeRoomPage`), and decisions.
- A room message can carry up to 8 files from the sender's own Files. Other members see only a file's name, kind, and size (`fileChipView`, `canShowPicture` in `lib/attachments.ts`).

Steps:

| Step | What | Rides with | Done when |
| --- | --- | --- | --- |
| N1 | A `drawing` kind in `lib/entity-text.ts` (`KINDS`, `refHref` to `/draw/:pageId`, `KIND_WORDS`) and an `ENSEMBLE_LINKS` helper | Milestone 1 | A room message that mentions `ensemble://drawing/<id>` shows a chip that opens the page in the Hub's `/draw` route, both embedded and standalone |
| N2 | "Drawings the room follows" on the room Board. hub-api: a `kind` column on `NodeRoomPage` (`page` or `drawing`), `apps/hub-api/src/node/room-pages.ts` reading drawings for that kind, and the thumbnail in `GET /api/node/rooms/:id/pages`. node-web: a Drawings group in `room-board.tsx` linking through `ENSEMBLE_LINKS.inSpace` | Milestone 4 | Following a board from the Hub shows it on the room Board with its thumbnail, and opening it lands on the board inside the Hub |
| N3 | Nodes read drawings through `ensemble_act` (`hub_list_drawings`, `hub_get_drawing`). No node-web change | Milestone 1 (API side) | A node asked about a notebook page answers from its typed text |

Not planned: Excalidraw inside node-web, and sharing a PNG of a drawing as a room file. A file would use the sender's Files allowance, and other members would see only its name. The link is the share.

### ensemble-app

What is there today (`ensemblework/ensemble-app`):

- Expo SDK 58, React Native 0.88, React 19.3, expo-router. "Expo Go first" (`AGENTS.md`): no native module outside Expo Go, no EAS iPhone builds, no paid Apple or Expo plan.
- The app is iPhone only: `app.json` sets `"supportsTablet": false` and portrait. There is no iPad, so there is no Apple Pencil in the app today.
- The page editor is a `"use dom"` DOM component (`src/dom/page-editor/page-editor.tsx`, TipTap) hosted by `src/screens/pages/page-editor-host.tsx`. Props are re-sent on each render, so content goes in once per `contentKey`. The web view cannot attach the API key; data comes in through native props.
- The app calls hub-api with a `mobile` bearer key (`src/api/client.ts`). Each module has its own zod schemas; there is no shared client package.
- Pages & Boards has tabs `Pages`, `Boards`, `Projects` (`src/screens/pages/pages-list.tsx`). PDFs, Office files, and images open in Quick Look (`docs/SYSTEM_DESIGN.md`); on a tablet a PDF, a PowerPoint deck or a picture can also open for annotation (A4).
- `@shopify/react-native-skia` is in the app and in Expo Go, but no native ink library reads or writes Excalidraw elements, so it is not a second drawing engine for this feature.

Steps:

| Step | What | Rides with | Done when |
| --- | --- | --- | --- |
| A1 | A fourth tab, Drawings, in Pages & Boards: documents and pages with thumbnails. A route `src/app/(tabs)/pages/drawing/[pageId].tsx` (and the tab bar's `deeper` check) shows the page's snapshot full screen with pinch zoom, plus "Open on a computer or tablet" through the existing hand-off | After milestone 1 | On the iPhone in Expo Go, a notebook made on the web lists with thumbnails, and a page opens and is readable |
| A2 | An editor as a DOM component, `src/dom/drawing-editor`, running the same Excalidraw 0.18.1 with fonts bundled into the component. Native fetches the page and passes elements in once per page. Element batches come out through a callback prop, and native posts them with the key and keeps the outbox. Finger drawing only on iPhone | After milestone 1's device passes, and after a measurement of how long a dense page takes to cross the DOM bridge | On the iPhone, a person draws on a notes page with a finger and the strokes are on the web page when it is reopened (live once milestone 5 exists) |
| A3 | iPad and Apple Pencil in the app: `supportsTablet: true` and a tablet layout pass over every screen. WebKit maps a Pencil touch to `pointerType: "pen"` with pressure in `WKWebView`, which a DOM component uses; that is from WebKit's source and is unconfirmed on a device | Only if the owner decides it ([Decisions](#decisions-for-the-owner)) | The device matrix's iPad rows pass inside the app as they do in Safari |
| A4 | Annotation on tablets: on an iPad, Annotate in a PDF's, a deck's or a picture's sheet in Files opens it in a DOM component (`src/dom/file-annotate`) that draws its pages with pdf.js, its slides with the web's PowerPoint reader (`lib/files/pptx.ts`, vendored) and slide preview, and lays one bounded ink frame over each page or slide in its own units, as the web's annotation does. Two fingers pinch and pan to zoom while a pen draws. The ink is the file's drawing (`/api/drawings/file/:id`, one drawing page per source page or slide) through the phone's key, and the web's "This file changed after these marks were made" shows there too. A phone keeps Quick Look only | After A3 | On an iPad, marks made on a PDF or a deck in the app are on the web's file page, and the web's are in the app |

Server asks for the app, in the format of the app's `docs/SYSTEM_DESIGN.md` §13 (the next number is S14):

| # | Change | Needed for |
| --- | --- | --- |
| S14 | `GET /api/drawings`, `GET /api/drawings/:documentId`, and the thumbnail and snapshot reads accept `mobile` keys. Today no drawing routes exist | A1 |
| S15 | `drawing.page` (title, thumbnail, archive) and `drawing.elements` events on `/api/events` reach the phone's event client (`src/api/events/`). Today no drawing events exist | A1 lists stay current; A2 live |
| S16 | `GET /api/drawings/pages/:pageId`, the `elements` read and write, and image reads accept `mobile` keys | A2 |

## Open questions and risks

### Licensing

`@excalidraw/excalidraw` is MIT. Depending on the npm package, without copying the source into this repo, is the intended use. MIT attribution stays with the package; we do not add a fork's `NOTICE` because there is no fork.

Self-hosting the fonts means Ensemble redistributes them. The package ships no font licence files, so the copy script writes one per family ([Excalidraw integration](#excalidraw-integration)): OFL-1.1 for Cascadia, Excalifont, Lilita, Nunito, Virgil and Xiaolai, and MIT for Comic Shanns. Liberation Sans (GPL-2.0 with the font exception) and Assistant are not copied, so Ensemble redistributes no GPL font.

Excalidraw+ (the hosted paid product and its SDK docs) is a different offering. This plan uses the open-source package only.

The upstream collab stack (`excalidraw-room`, Firebase) has its own deployment and third-party services. We do not ship it, and we do not copy its credentials or its Firebase schema.

A custom element implementation, if the diagram research ever went that far, would be Ensemble code on top of the public API. The moment it requires a patched copy of the package, the work stops for a review. That review's default answer is to wait or to narrow the requirement.

### Mobile Safari and Android performance

- iPad Safari is the primary stylus target. Known sharp edges: the page scrolling under the canvas, `100vh` vs `100dvh` with the keyboard, pencil hover synthesising extra moves, and memory stalls when a canvas plus a PDF page are both live. The annotation design uses one canvas (the scene) to avoid the second. The Hub layout already uses `interactiveWidget: "resizes-content"` and `min-h-screen` on `body`.
- The largest risk to the notes surface is stroke count. Upstream reports iPad stalls from about 1,000 freehand strokes (issue 5788), lag from about 5,000 elements (7280), and a renderer that walks the whole scene on every viewport change (10512). The `next` snapshots are slower still on freehand (12437), which is one more reason to stay on 0.18.1. Milestone 0 measures the real budget. If an iPad cannot hold one full handwritten page, notes on Excalidraw stop there for an owner decision ([Decisions](#decisions-for-the-owner)) instead of shipping a notebook that freezes.
- Android Chrome with an S Pen is the second target. Some WebViews report the pen as `touch`. If `pointerType` is never `pen`, pressure and palm rejection cannot tell the pen from a finger. The spike records the actual `pointerType` and `pressure` on a Galaxy tablet. If the pen arrives as touch, palm rejection cannot be promised on that browser, and the UI does not claim it.
- Freedraw points grow without bound on a long page. Element rows keep each save small, but load time and memory still grow with the page. Simplifying points on save is allowed if the visual change is invisible at 1x; it is a measured follow-up, not a guess in milestone 1.
- The Node iframe is not on this path. The canvas is a Hub route. A parent that captures touch would matter for the desktop webview (`apps/desktop`), the phone app's DOM component, and any future embed. `node-frame-host.tsx` is the Hub framing Node, which is the opposite direction, and it does not host this editor.

### Pressure support

- When the pen sends `pressure` between 0 and 1, Excalidraw stores it per point in `pressures[]` and varies the width along the stroke.
- When the browser sends exactly `0.5` at the start of a stroke (what browsers send without real pressure), the stroke uses `simulatePressure`, which tapers by speed. The stroke still appears. The UI does not promise pressure sensitivity on a device that failed the spike.
- Mouse input uses the simulated taper. That is acceptable.
- 0.18.1 has no stroke-variability setting (`currentItemStrokeVariability` arrived only in `next`, PR 11507). The highlighter preset cannot switch pressure off through the API. The spike checks whether a wide, low-opacity freedraw with pen pressure reads as a highlighter. If it reads as a brush, the host rewrites each highlighter stroke's `pressures` to one constant value at pointer-up (an element edit with `captureUpdate: EVENTUALLY`, so it is part of the same undo step), which gives an even width.

### Bundle size

Excalidraw is a large client bundle (the editor, rough.js, perfect-freehand, and CSS), plus about 13 MB of fonts that load on demand. It must not load on `/pages`, `/today`, `/files`, or the shell.

- The dynamic import is the boundary. Nothing under `apps/hub-web/components/pages/`, `apps/hub-web/components/editor/`, `apps/hub-web/components/shell/`, or `apps/hub-web/app/layout.tsx` may import `@excalidraw/excalidraw` or the adapter.
- The spike records the route's first-load JS for `/draw/[pageId]` and confirms `/pages/[id]` is unchanged (compare `next build` output before and after the dependency). There is no `/chat` route in this app to compare.
- The desktop app bundles `apps/hub-web/out`, fonts included. The spike records how much the installer grows.
- Preload on intent: the sidebar's `NavItem` already calls `prefetchHref` (`apps/hub-web/lib/prefetch.ts`) on hover. The `/draw` entry there also starts the adapter's dynamic import.
- CSS is imported from the adapter only, so it is in the async chunk.

### Server-side rendering

App Router pre-renders client components on the server unless they are behind `ssr: false`. Excalidraw touches `document`, `canvas`, and `Path2D` at import time. A direct import from a route file fails the build or the prerender.

The rule: the only module that imports `@excalidraw/excalidraw` is the adapter, and the only way a route reaches the adapter is `next/dynamic(..., { ssr: false })` called from a client file. File viewers are `"use client"` modules loaded with `React.lazy`. That pattern is not the opt-out Excalidraw needs. Logic used by tests and by hub-api (`validateElement`, the merge rule, `attachmentForStroke`, `toExcalidrawFile`) lives in `@ensemble/drawing` and never imports the package. That package declares the few structural element types it needs itself, so neither the test runner nor hub-api ever loads Excalidraw.

`app/(hub)/draw/...` pages can be `"use client"` route files, the way many Hub pages are, and still must dynamic-import the canvas. `"use client"` alone is not enough.

### Collaboration

Decided, so milestones 1 to 4 build toward it. Built in milestone 5.

- **Up:** element batches with `POST /api/drawings/pages/:pageId/elements`, the same write autosave uses. Cursors with `POST /api/drawings/pages/:pageId/pointer`, at most about ten a second per person while the pointer moves, never stored.
- **Down, elements:** a `drawing.changed` notice (`{ documentId, pageId, seq, clientId }`) on the existing `GET /api/events` stream, scoped with `about` and `ownerOnly` as [Security](#security) says. A client with that page open and `known` below the notice's `seq` fetches `GET …/elements?since=<known>`. A client ignores notices carrying its own `clientId`. The notice costs one extra request per remote batch, and it means drawing content never rides a stream that reaches people who are not on the page. If milestone 5 measures that round trip as too slow, the next step is the pointer filter below, used for elements too.
- **Down, cursors:** `drawing.pointer` frames are frequent, so they must not reach every member of a space. Milestone 5 gives each stream a client id on its ticket, and `POST …/watch { open, client }` (renewed while open, the same body as the room and thread watch routes) tells `sseHub` which page that client is on; a new `Listener` filter delivers pointer frames only to clients watching that page.
- **Apply:** remote elements go through `restoreElements`, then `reconcileElements(local, remote, appState)` from the package, then `updateScene({ elements, captureUpdate: NEVER })`, and the provider's version map takes their versions. A reconnected stream triggers a catch-up from `known`.
- **Cursors:** `updateScene({ collaborators })` with each person's pointer, name, and a stable colour from their account id. Excalidraw draws them in scene coordinates, so no overlay is needed. Diagram live cursors are the visual precedent, not a component to reuse.
- **Presence:** `/api/presence` keeps doing "who is here" for the space. The page watch routes pointer frames and shows who is on the page.

Why this and not the others:

| Approach | Decision |
| --- | --- |
| POST up, a notice down on SSE, fetch, merge by element version | Chosen. It is how page co-editing already works. `/api/events` is reached directly with a ticket, survives Vercel's proxy limit, and is patched for the desktop shell. The merge is the one autosave already uses |
| A new WebSocket from hub-api | Not now. hub-api has no WebSocket server, the Next rewrite cannot carry an upgrade, and the desktop shell patches `fetch` and `EventSource` but not `WebSocket`. It is new infrastructure for a gain (lower upstream overhead) that the cursor throttle mostly removes |
| Extend `POST /api/presence` | No. In memory, per space, and it does not store elements. Kept for "who is here" |
| Reuse page collab (`/api/pages/:id/collab`) | Refused. The steps are ProseMirror |
| Yjs or another CRDT | Refused. A second source of truth beside the element rows, a heavier dependency, and nothing in this repo speaks it |
| Polling the page | Only as the fallback while the stream is down, through `?since=` |
| Upstream `excalidraw-room` | Refused. A separate service, Firebase in the reference deployment, another auth system |

Scale: `sseHub` is in-process, and production runs one API process. If hub-api ever runs more than one, page steps and drawing notices move to Redis pub/sub together (device revocation already uses `redis.duplicate()`). The element merge is already correct across processes because the database decides it.

Also open: maximum page size and maximum live cursors. Propose a soft cap (the measured stroke budget, eight live cursors drawn, the rest as avatars) and measure before freezing it. The same person can already have three Hub places, so "one editor" is not a cap the lease provides.

### Format X schema

The export schema is undecided. [Format X](#format-x) compares image, stitched long image, PDF, raw scene JSON, and a custom structured format, and recommends a phased pair (picture plus scene JSON) until real questions show what that pair cannot carry. The custom format's fields stay open on purpose. Do not freeze a schema in the first export milestone.

### Interactive output spike

Generating in the person's style needs a prototype spike before it is a milestone. The spike has to insert real Excalidraw elements, including freedraw points, and show that those elements erase, move, resize, and accept new ink. A raster reply from the model fails the spike. Privacy, how many drawings are enough, and opt-in / deletion are still open inside [Style learning and interactive output](#style-learning-and-interactive-output).

### Decisions for the owner

Each has a recommendation. None blocks milestone 0.

1. **Notes if the iPad budget is low.** If milestone 0 shows an iPad stalls before one full handwritten page: (a) keep Excalidraw and make notes pages small, with "Continue on a new page"; (b) narrow notes to typed text with light ink; or (c) evaluate another engine for notes only. Recommended: decide with the milestone 0 numbers in hand; (a) if the budget is at least a few hundred strokes.
2. **Hosted storage for drawing pictures.** Count drawing bytes inside the hosted 100 MB, or give drawings their own allowance. Recommended: count bytes toward the same 100 MB so the plan has one storage number, but not toward the 20-file count, since thumbnails are not files.
3. **Room members outside the space.** When a room follows a board, may room members who are not in the space open it? Recommended: not in milestone 4. They see its title and thumbnail on the room Board and ask for access through the space's sharing.
4. **iPad in the phone app (A3).** Recommended: not now. The Hub in iPad Safari is the stylus path; revisit after milestone 1's device passes.
5. **Phone app editing (A2) or view only (A1).** Recommended: A1 first; A2 after the DOM-bridge measurement.

## Suggested build sequence

Ordered milestones. Each is reviewable on its own and has a "Done when" list; a milestone is not done while any line is unmet. None of them starts until this plan is accepted. The spike is the first code; it is still behind that review. Every UI milestone attaches screenshots of each changed screen to its pull request, looked at before merge.

**Milestone 0. Spike, behind the `drawings` module, no nav entry**

- Pin `@excalidraw/excalidraw@0.18.1`. Adapter module, dynamic import from a client file, self-hosted fonts with their licences.
- One page under `/draw/[pageId]` that mounts fixture elements, on the web build and on the desktop export.
- A seeding script writes pages of 500, 1,000, 2,000, and 4,000 handwriting-like strokes as element rows, to time the load and the mount.
- Done when:
  - A spike note (`docs/stylus-drawing-spike.md`) records versions, the bundler result, bundle numbers for `/draw/[pageId]` and `/pages/[id]` (unchanged), the desktop installer growth, and the font licences.
  - The device matrix is filled in, with screenshots from an iPad with Pencil, an Android tablet with S Pen, and a desktop browser.
  - The stroke budget is a number, with frame times, and page load times from element rows at each seeded size.
  - Memory on an iPad is recorded for a 50-page text PDF and a scan-heavy PDF rendered as annotation backgrounds, opening pages in order and jumping around.
  - `customData` is shown to survive undo, redo, copy, and paste.
  - Scribble behaviour is recorded.
  - Fonts load with the network off, in the browser and in a `desktop.yml` build.
  - The note ends with a go or no-go line for notes on Excalidraw (decision 1).

**Milestone 1. Notes**

- `packages/drawing`: `validateElement`, the merge rule, `attachmentForStroke`, surface configs, `toExcalidrawFile`, with tests.
- Migration for the four tables, on Postgres and PGlite. Routes for documents, pages, the element write and reads, watch, images, and thumbnails. `drawing.elements` and `drawing.page` events, so two tabs stay in step. Both route inventories.
- UI: drawing home (Notes tab), page list, editor, host tool row (pen, highlighter, eraser, colour, width, text), save state, thumbnails, outbox, progressive enhancement, page budget notice. Sidebar entry when the module is on.
- Text and ink in one scene. `attachmentForStroke` plus group-on-attach for the unambiguous case. Palm rejection via `penMode`, plus the cooldown only if milestone 0 showed a hole.
- Search and the two read actions. ensemble-node N1 and N3.
- Done when:
  - `@ensemble/drawing` tests cover the merge (higher version wins, a tie goes to the lower nonce, a tombstone is not undone by an older write), validation (each refused type and bound), and attachment (miss, single hit, two-text hit, corner clip).
  - hub-api tests cover the routes, access from another space (refused), account export and deletion including drawing rows, and both inventories pass.
  - Two Hub tabs on one page: strokes made in each appear in the other, and none are lost.
  - On an iPad: strokes made offline, tab closed, page reopened online, and the strokes are there.
  - A page at the stroke budget saves with no request over 2 MiB.
  - Hub search finds a page by its typed text, and `hub_get_drawing` returns that text.
  - Stylus chrome is absent on a desktop browser and appears on an iPad after the first pen stroke, without a reload. `apps/hub-web/e2e/draw-pen.mjs` passes.
  - With the module off, `/draw` and `/api/drawings` return 404 and the sidebar has no entry.
  - The page works in a `desktop.yml` build.
  - ensemble-node N1: a drawing mention in a room opens the page in the Hub.

**Milestone 2. Annotate PDF and images**

- Annotate action, find-or-create annotation document, backgrounds rendered from the original, one scene per page, changed-file notice.
- Done when:
  - Annotate on a PDF and on a PNG opens `/draw/<pageId>` on the page that was showing.
  - Annotating adds no Files row and no blob for any background (counted before and after).
  - Download of the original returns the same bytes (equal SHA-256).
  - Jumping around a 50-page PDF on an iPad stays inside the memory measured in milestone 0.
  - After the original is edited, the notice shows and the ink is still there.
  - The action is absent on Word, PowerPoint, SVG, HEIC, and TIFF files.
  - Text callouts follow the milestone 1 attachment rule.

**Milestone 3. Diagrams**

- Shape-first toolbar, stock arrow binding, stock text containers, Diagram tab.
- Research note, with pictures, of frame vs group vs marker transform for ink inside a shape. Implement the option the note recommends. Non-rectangular clip is explicitly in or explicitly deferred in that note.
- Done when:
  - Moving, duplicating, and deleting a shape carry its handwriting.
  - Resizing a rectangle keeps its handwriting inside it.
  - One undo reverses a stroke and its attachment together.
  - The block-diagram editor on `/diagrams` is unchanged.

**Milestone 4. Boards, single player**

- Board tab, mixed toolbar, image insert into drawing storage under decision 2. Rooms follow boards (ensemble-node N2, hub-api `NodeRoomPage.kind`).
- The drawing read routes are classed `shared` in `policy.ts` (as pages and diagrams are), so space members can open a board; writes stay owner-only until milestone 5.
- Done when:
  - Inserted png, jpeg, and webp pictures are stored once each, served through the drawing, and counted as decision 2 says.
  - A crafted request with an `embeddable` element, an SVG picture, or a `javascript:` link is refused.
  - A followed board shows on the Node room Board with its thumbnail and opens in the Hub for any member of the space, read-only for everyone but the owner.
  - The empty state does not promise live cursors.

**Milestone 5. Collaboration**

- Pointer route, the client-id page filter in `sseHub` for `drawing.pointer` frames, collaborators in the editor, catch-up on gaps, sharing classes for the drawing write routes in `policy.ts`, and `ownerOnly` dropped from drawing notices.
- Done when:
  - Two accounts in a shared space see each other's strokes and cursors on one board.
  - A person removed from the space stops receiving notices and cursors at once (`sseHub.close`), and their next write is refused.
  - Offline edits merge on reconnect, with the "replaced by newer edits" notice when it applies.
  - After an API restart, open pages catch up through `?since=` with nothing lost.
  - `isCollaborating` is on only while the stream is up.

**Milestone 6. The rest, in any order**

Each item ships on its own, with its own "Done when":

- **PPTX annotation** (and only PPTX), once a deck can be turned into page pictures without a hand-built exporter in the client. Done when: Annotate appears on a `.pptx`, each slide opens as a page with the slide as its background, and nothing new is stored in Files.
- **Coarse version history** (`drawing_page_revisions`). Done when: a page lists checkpoints up to the cap, a restore brings the old elements back as an ordinary edit, and another open tab receives the restore.
- **Format X ask path.** Done when: asking about the open page sends one snapshot plus its typed text, the answer appears beside the canvas, the page's `seq` is unchanged, and a multi-page ask sends only the pages the person chose.
- **Format X transform path.** Done when: agent-made elements pass `validateElement`, appear only after the person confirms, undo in one step, and can be erased, moved, and drawn over like any stroke.
- **ensemble-app A1** (it can start any time after milestone 1). Done when: as in the A1 row of [ensemble-app](#ensemble-app).
- **ensemble-app A2**, after its DOM-bridge measurement. Done when: as in the A2 row.
- **ensemble-app A3**, only if decision 4 says so. Done when: as in the A3 row.
- **Style learning**, after its spike. Done when: the spike's two halves pass as [Style learning and interactive output](#style-learning-and-interactive-output) describes, and the feature is off until the person turns it on.

Manual device passes ride along with milestones 0, 1, 2, and 5. Unit tests cover the pure logic, the hand-run `draw-pen.mjs` script covers the pen paths Chromium can synthesise, and stylus behaviour on real hardware is checked on hardware, not mocked as a green unit test.

## Format X

Format X is an export of any drawing (a notes page, a diagram, a whiteboard, or an annotation) made so an AI agent can answer a question about it or transform it. This section is the engineering shape of the Format X call. It does not add a route or a dependency.

The export is a layer in front of the agent, not a new file format the canvas edits. The scene in Ensemble storage stays the source of truth. Format X is a view of that scene, chosen for the question, with the person's context and their query attached. The same layer covers every surface, because every surface is already one Excalidraw scene per page.

### Options

Five candidates. They can be combined. The table is the comparison the call asked for.

| Option | Fidelity | Token cost | How well models read it | Editability | Size | Privacy |
| --- | --- | --- | --- | --- | --- | --- |
| Flat image | One page as pixels. Pressure, ids, and "this sentence is a text element" are gone. Typed text is only as readable as the raster. | One vision image per page. Moderate for a single page. A notebook of separate images multiplies it. | Vision models see layout and rough handwriting. They miss small writing and they invent words when the ink is ambiguous. They cannot point at an element id. | A picture cannot be erased or moved on the canvas. Round-trip is a new drawing. | A PNG at the thumbnail size we already plan is small. A page at the annotation pixel cap (`MAX_PIXELS` in `apps/hub-web/components/files/viewers/pdf-viewer.tsx`) is large. | The drawing content goes to the model provider. Little extra metadata, unless we leave EXIF. Easy to send one page and hold the rest back. |
| High-res long image | Pages stitched in order into one tall image. Cross-page flow is visible. Fine strokes shrink or the file becomes enormous. | The worst of the set. One giant image is often downscaled by the model, so the resolution we paid for is discarded. Tiling it is many images again. | Useful for "what is this notebook about" at a glance. Poor for a word in the margin on page 7. | Pixels. The stitch is not a scene. | Largest visual artifact. A 30-page note can exceed what Files and the model both accept. | The whole notebook leaves in one blob. Harder to minimise. A shared board stitched this way mixes every author's ink. |
| PDF | Page order kept. Text elements can be real PDF text. Ink is vectors or an embedded image of the strokes. Annotation backgrounds can be the page images we already render. | Often better than a long image: the agent reads extracted text and only rasters pages it must see. Depends on the agent's PDF tool. Some pipelines turn every page into an image anyway, and then the cost matches flat images. | Strong for summaries and for typed notes. Weak for "move the third box" and for handwriting we did not transcribe. Ensemble already knows how to show a PDF (`pdf-viewer.tsx`); that does not mean the model sees the same canvas. | A PDF is a handoff file. It is not the live scene. Importing it back into Excalidraw loses groups, bindings, pressure, and our text-ink attachments. | Moderate when text is text and ink is compressed. Large when every page is a full-resolution scan plus ink. | Same content as the drawing, plus document metadata (titles, page count). Strip author and account ids from PDF info. |
| Raw Excalidraw scene JSON | The editor's own elements: text, shapes, arrows, freedraw points, pressures, ids, bindings. Wrapped with page order, this is a complete copy of what we store. | High on ink-heavy pages. A freedraw stroke is dozens or hundreds of points, and a notes page can hold thousands. Shape-and-text diagrams are cheap. Viewport chrome and binary `dataURL`s add cost and must be omitted. | A capable model can follow a short schema we document in the prompt. It reads text elements and arrow bindings well. It does not "see" a stroke from coordinates the way a vision model sees a PNG, so handwriting questions fail unless we also send a picture or a transcription. Our own agent can be taught the wrapper. A general model will drift from the schema. | The best of the set for a transform. The agent can return elements in the same shape, and we insert them. A lossy rewrite of points still comes back as elements, which the person can fix with the pen. | Small for diagrams. Large for notebooks. Still smaller than a high-res stitch if we drop deleted elements and files. | The full structured drawing, including wording in text elements and the shape of someone's handwriting as points. Tombstones and file ids must be stripped so we do not send deleted content or storage keys. |
| Custom structured format | Whatever we decide to lift out: page order, typed text, recognised handwriting, shapes, which arrows connect which shapes, colours, annotation targets (source file, page index, the text element an ink stroke marks). Recognition is an interpretation and can be wrong. | Lowest when it is a summary. Rises if we keep geometry and recognition together. This is the format to use when the question is semantic and the points are noise. | Best for questions a person would ask in words ("what points at the database", "summarise page 2"). Worst when the schema is unstable or the model trusts a bad transcription. Handwriting recognition has to be labelled as uncertain in the payload. | A graph of meanings is not a canvas. Turning it back into elements is a second generation step. It complements scene JSON. It cannot be the only artifact when the agent is supposed to draw. | Smallest. | The most sensitive derived form. Building it may send ink to a model once to recognise it and again to answer. The result is easy to log. It also describes how the person draws, which is the input to style learning. Treat it as derived personal data. |

### Phased recommendation

The schema of a custom format stays undecided until we have seen real questions. Shipping it first would freeze the wrong fields.

1. **Ask path, first.** For a question, send one PNG per page the person included (the same `exportToBlob` path as thumbnails, at a reading size, not the annotation pixel cap) plus the typed text elements in order, verbatim. Attach the context envelope below and the query. Vision covers layout and handwriting-as-a-picture. The text list covers words the model would otherwise misread. Do not stitch pages. A multi-page question sends several images with their titles, or asks the person to narrow the selection when the count is high.
2. **Transform path, beside it.** When the person wants the agent to add or change drawing, send a compact scene JSON (the page's live elements via `toExcalidrawFile`, deleted elements removed, files referenced by id and not inlined) and accept element JSON back. The PNG can ride along so the model sees what the points look like. Insertion is specified in [Style learning and interactive output](#style-learning-and-interactive-output) and is the same pipe for a one-off transform that does not use a style profile.
3. **PDF, when a file is the point.** A downloadable PDF of a notebook or of an annotated document, for a person or an agent that already takes PDF. Build it after annotation can raster a page, so notes and markup share one renderer. It is a handoff, not the edit format.
4. **Long image, on request only.** Offer a stitched image if a specific agent has no per-page vision and no PDF tool. It is not the default. Cap height and page count, and refuse the stitch past the cap with a clear message.
5. **Custom structure, after evidence.** Add it when ask-path failures are about relationships the JSON already has but the model is not using, or about handwriting we need as text. Likely fields, still not a schema: page order and titles, text elements verbatim, arrow `startBinding` / `endBinding` as named endpoints, shape labels, annotation target (`source_file_id`, page index), text-ink attachments from each stroke's `customData.ensemble.attachedTo`, and an optional handwriting transcription marked uncertain. Freedraw points stay out of this format. They remain in the scene JSON for anything that must draw.

### Pipeline

The person is on a drawing, or has selected pages in the list. They choose Ask or Transform and type a query. The host builds Format X from the live buffer when the page is open, otherwise from the stored scene (`GET /api/drawings/pages/:pageId`). A pure helper in `@ensemble/drawing` builds the payload and is unit-tested. It does not import `@excalidraw/excalidraw`. The same helper backs `hub_get_drawing` ([Search and agents](#search-and-agents)), so the assistant, nodes, and Format X read a drawing the same way.

The context envelope is small and always present:

- Surface (`notes`, `diagram`, `board`, `annotation`) and document title.
- Pages in list order: id, title, index. Only the pages in scope.
- For an annotation: the source file name and id, and the page index inside that file. The original PDF bytes are not attached unless the query cannot be answered from the ink plus the page image.
- The person's query, unchanged.
- Who is asking: the signed-in account, in the current space. On a room board, the agent sees only what that account may see of that room. The visibility rule in [29](29_SHARING.md) applies to drawings the same way it applies to pages.

The envelope and the artifact go to the Hub assistant. `runAssistantTurn` in `apps/hub-api/src/assistant/agent.ts` is the existing included-AI path ([33](33_INCLUDED_AI.md)). A room-attached board can later go through a node turn (`apps/hub-api/src/node/`) instead. The browser does not post the drawing to a new vendor. There is no separate model client in the web app.

How a picture reaches a model is specified in [38](38_AGENT_READABLE_FILES.md): today only Files rows attached to a turn become image parts (`apps/hub-api/src/files/model-input.ts`, at most 20 attachments and 32 MB per request), and diagrams and plots go as text. Format X keeps that model-input path but feeds it drawing snapshots from `drawing_blobs` instead of creating Files rows, for the quota and Files-grid reasons in [Binaries](#binaries-thumbnails-and-snapshots). A PDF handoff (step 3) is different: the person asked for a file, so it is a Files row.

Two results:

- **Answer.** Text comes back. It is shown beside the canvas, or as a message when the ask came from a room that follows the drawing. The page's `seq` does not change. The answer may name page titles. It does not write elements.
- **Transform.** Element JSON comes back. It is validated and inserted as live objects, one undo step, and only after the person confirms. A transform that fails validation is shown as an error and leaves the page untouched. The details of validation and insertion are in the next section, so Ask and Transform share one door and do not grow two parsers.

Minimisation is part of the pipeline. A question about the open page sends that page. Sending the whole notebook is a choice the person makes. Room drawings do not include another member's private notebook. Inserted pictures in drawing storage are fetched only when the chosen format needs those pixels.

## Style learning and interactive output

The second half of the Format X call: the agent studies how a person draws, then produces notes and diagrams in that style. The output has to be the drawing, alive on the canvas. The person erases a stroke, moves a box, resizes it, and draws over it with the pen. Those are ordinary Excalidraw elements. A static image, a PDF, or a flattened PNG from the model is the wrong output, including when the picture looks right. The agent emits Excalidraw element JSON. Handwriting-like marks are `freedraw` elements with `points` and, when we have a pressure habit, `pressures`. Shapes, arrows, and typed labels are the matching element types. The canvas inserts that JSON. It does not paint pixels the person cannot pick up.

This depends on Format X's transform path and on scenes already stored per page. It waits on a prototype spike ([Interactive output spike](#interactive-output-spike)). It is not one of milestones 0 through 6.

`Document.style` (`GET /api/documents/:id/style`) is the layout style of a PDF or Word file that was turned into a page. It is not this profile, and this profile is not stored on `Document`.

### Data flow

**1. Historical drawings.** The corpus is the live `drawing_elements` of pages in documents the space owns and the person has included. Notes and diagrams are the useful body of work: they show handwriting, shape choices, and layout. Whiteboard pages are included when the person says so. Annotation ink is a weak sample (the marks follow someone else's page) and stays out unless they opt in per document. Private notebooks are never read to style a drawing on a shared room board.

**2. Feature and style extraction.** A job reads the included scenes and writes a profile. It prefers counts it can compute from the JSON without a model:

- Strokes: typical width, whether pressure varies or falls back to simulated taper, point density, stroke length, highlighter opacity, how often the pen is locked.
- Shapes: which primitives they reach for, fill versus stroke, arrowhead, how often a label is a text element inside a container versus freehand inside the box.
- Colours: a short palette in rank order, separate from the highlighter colour.
- Layout: where titles sit, spacing between shapes, alignment, whether a page is a column of writing or a scattered board.
- Handwriting samples: a capped set of freedraw elements that look like words (short, mostly horizontal). Store the element JSON, not a render. Keep the typed text from the same pages so a later prompt can see words they are willing to type as well as strokes they drew.

Handwriting recognition, if we add it, is a label on the sample ("uncertain text"), produced by the included model, and stored only when the person has agreed to that extra pass. Extraction that can be done with arithmetic stays in hub-api and does not send strokes out.

**3. Style profile storage.** One profile per account, in hub-api, versioned, with `user_id` so account export and deletion include it (`exportAccountData` already exports `userId` models). The row holds the summary stats, the palette, and the capped samples (or `drawing_blobs` rows for samples if the JSON is awkward in the row, not Files rows). It does not duplicate every scene. Scenes remain the notes. The profile records which page `seq` values it was built from, so a rebuild is repeatable. A size cap on the sample set is part of the schema we have not picked. A number to test, not to promise: on the order of a few dozen strokes and one palette, small enough to put in a prompt.

The profile is personal to the account even when the drawings live in a space. A space member must not receive another member's profile through the space export. If `user_id` on the profile row is the space, say so in the schema and exclude it from other members. If it is the account, it follows the account the way settings do. That choice is open and has to be explicit, because this repo uses `user_id` for both.

**4. Generation.** The person asks for a diagram or a note on the open page (or a new page). The request carries the query, the compact style profile, and the current page's elements so the agent adds to the page instead of inventing a second coordinate space. The prompt tells the agent the element types it may return and tells it to match width, colour, roughness, and layout from the profile. Handwriting in the reply is freedraw point lists, coloured and sized like the samples. The prompt refuses image URLs, SVG files, and PNG output. Format X's transform envelope is the request. The reply is a JSON array of elements, nothing else.

**5. Validation.** `validateElement` from `@ensemble/drawing` (see [Security](#security)), wrapped in a batch check and tested in that package, accepts or rejects the array before the canvas sees it. hub-api runs the same check again on the write. It checks: the value is an array under a max length, every item has a known Excalidraw `type`, coordinates and dimensions are finite numbers inside a bound, freedraw `points` are pairs of finite numbers and the point count is under a bound, `pressures` is absent or the same length as `points`, ids are new and do not collide with the open page, `fileId` is present only for an image we already have, and the payload contains no binary `dataURL`. On any failure the whole payload is refused. We do not insert the valid prefix of a broken reply. The error on screen is the first check that failed, in words.

**6. Insertion.** On confirm, the host assigns ids if the model left them empty, sets `version` and `versionNonce`, and adds the elements through the imperative API (`updateScene` with `captureUpdate: IMMEDIATELY`) as a single undo step. They sit in the same scene as the person's ink. Selection, eraser, resize, and the pen work because they are normal elements. The text-and-ink rule applies: a freedraw circle the agent placed on an existing text element can run through `attachmentForStroke` so it stays with that text. The person can draw over the new marks immediately. Each inserted element carries `customData.ensemble.by = "agent"`, so the page can show what the agent added. Autosave then sends the new elements the usual way, and the per-element merge means a concurrent edit elsewhere cannot drop them or the person's own strokes.

The spike that has to succeed before this is scheduled: a fixture of element JSON, including one freedraw word and one rectangle with an arrow, inserted on a dev canvas, then erased, moved, resized, and drawn over with the pen. No model in that half. The second half of the spike sends one prompt with a tiny hand-built profile and checks that validation accepts the reply and the canvas can host it. Screenshots of both halves belong in the spike note.

### Open questions on privacy, samples, and consent

**Privacy.** A style profile is a description of how a particular person writes and lays out a page. It is personal data even when the summary is a few numbers. Default: only that account can read it, and a node acting in a shared room does not apply one member's hand to the shared board. Stats are computed in hub-api from scenes the account already stored. Raw strokes go to the model provider when, and only when, the person asks for a generation and the prompt includes the capped samples. Recognition of handwriting is a separate send and stays off until they opt into it. Logs of assistant turns and node turns must not grow a second copy of the profile. Retention matches the profile row: delete the row and the samples are gone.

**How many samples.** Unknown, and the plan will not invent a minimum that we have not measured. Working hypothesis for the spike: palette, stroke width, and shape preferences settle after a handful of real pages (think on the order of ten pages, or a few hundred strokes), and imitating handwriting needs more and may stay approximate. The spike should show the same prompt against an empty profile, a small profile, and a large one. If the large one is not visibly closer, we stop claiming handwriting and keep the profile to colours, widths, and layout. The product copy should say "in the style of your drawings" only after that comparison exists.

**Opt-in, consent, and deletion.** The feature is off until the person turns it on. The control sits with Hub account settings (`apps/hub-web/app/(hub)/settings/page.tsx`, account section in `apps/hub-web/components/settings/account.tsx`). Node's settings page is the other website and is not where this switch lives. The copy names both effects: existing drawings they include will be read to build a profile, and a generation sends that profile to the included model. They choose which documents are in the corpus. Turning the feature off stops new extractions and stops putting the profile in prompts. Deleting the profile removes the row and the samples and leaves the drawings themselves, which are their notes. Account export includes the profile when the row has `user_id` and is not in the private-table skip list. Account deletion removes it with the rest, through the `User` cascade. None of this runs in the background on drawings they have not included.
