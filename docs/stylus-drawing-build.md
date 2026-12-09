# Stylus drawing: build decisions and work split

Status: the decisions the build follows. Where this file and [stylus-drawing-feature-plan.md](stylus-drawing-feature-plan.md) disagree, this file wins, and [Plan sections this replaces](#plan-sections-this-replaces) lists every such place. The plan's research (Excalidraw 0.18.1 facts, the element store, autosave and outbox, element validation, the collaboration transport, Format X) still holds unless a section below changes it.

The owner's asks, condensed:

1. **Draw to take notes inside pages.** Not a separate notebook. The places that use the page editor accept ink. A stylus (Apple Pencil, S Pen, a laptop pen) is detected. A person without a pen sees the page exactly as today. A person writing can circle, underline, and highlight typed text, and the ink stays with it.
2. **Draw on diagrams inside the existing diagram tab.** Blocks, drag and drop, connecting arrows, and freehand ink all on the same `/diagrams` canvas.
3. **A whiteboard tab** for live collaboration: up to 5 people at once, everyone sees the others' cursors and pens moving, strokes appear while they are drawn.
4. **Annotate documents**: PDF, images, slides, any file where marking up a page makes sense. Annotation only, no AI.
5. **AI that draws and writes like the person**, on request: diagrams and notes in their style, as live, editable elements (erase, move, draw over), never a flat picture. Learning happens in the background on a sensible cadence, only when there is enough to learn from.

## D1. One element format, two engines

**Stored format, everywhere:** Excalidraw element JSON (the v2 element schema, a validated subset), one row per element, merged per element by `version` / `versionNonce`, as the plan's [Persistence](stylus-drawing-feature-plan.md#persistence-and-data-model) section designs it. Ensemble's own fields live in `customData.ensemble`.

Why this format:

- **Vector.** A stroke is points plus pressures, rendered at the current zoom, so it stays sharp at any zoom level the way GoodNotes and Apple Notes ink does. Nothing is stored as pixels.
- **AI-readable.** Excalidraw JSON is open, documented, and widely seen by models. Agents read a compact text view of it and write through a small spec that our code turns into elements (D6), because models write good structure and poor point lists.
- **One store, one merge, one validator** for pages, diagrams, files, and boards. Autosave, a second tab, and live collaboration are the same write.

**Engine A, the Ensemble ink layer** (our code, `apps/hub-web/components/ink/`): a light SVG layer that draws `freedraw` elements only (pen and highlighter) with `perfect-freehand` (MIT, the library Excalidraw itself uses), using Excalidraw 0.18.1's stroke options so a stroke looks the same in both engines. Tools: pen, highlighter, eraser (whole stroke first; partial eraser later), lasso (select, move, delete, recolour), undo and redo. It has no camera of its own: the host gives it coordinate frames, so ink scrolls, zooms, and moves with the host's content. It is used by **pages, diagrams, and annotation**. Shapes, text, and arrows on those surfaces stay what they are today (page text, diagram blocks and edges); the ink layer adds handwriting and marks.

**Engine B, Excalidraw 0.18.1**, pinned, lazy-loaded behind one adapter module, used only by the **whiteboard**. The plan's [Excalidraw integration](stylus-drawing-feature-plan.md#excalidraw-integration) section applies to it unchanged.

Why two engines: Excalidraw owns its own scroll and zoom. Mounting it over a scrolling page editor or inside the React Flow canvas would mean two cameras kept in sync and a large bundle on every page. The ink layer inherits the host's coordinates instead. The whiteboard is a free canvas, which is what Excalidraw is good at.

### Anchors

An element on an ink layer is either anchored or free. `customData.ensemble.anchor`:

| Anchor | Used for | Element geometry means |
| --- | --- | --- |
| `{ kind: "text", block, quote, prefix, suffix, start, end }` | A mark on typed text in a page: a circle, underline, highlight, or strike-through whose box overlaps words | Geometry relative to the box of the first line of the marked words when drawn. On every layout the host finds the words again and fits the mark to their new box, so a mark stays on its words at any column width and after edits. `start` / `end` are character offsets inside the block (a hint); `quote` with `prefix` / `suffix` re-finds the words when offsets no longer match, the W3C Web Annotation text-quote method |
| `{ kind: "block", id }` | Other ink in a page: handwriting in a writing space, margin notes, drawings beside a paragraph | Offset from the block's top-left, in units of the column width at drawing time (`customData.ensemble.w`). The ink scales uniformly with the column, the way an image in the page does. Page text never scales |
| `{ kind: "node", id, w, h }` | Ink inside a diagram block | Offset from the node's position; `w`, `h` are the node's size when attached, so resizing the node scales the ink |
| none | Diagram ink outside blocks, file pages, boards | Flow coordinates, page coordinates (PDF points, image pixels, slide units), or Excalidraw scene coordinates |

Anchored coordinates are relative on purpose: adding a paragraph above or dragging a block rewrites no stroke, so there is no write storm and nothing for collaborators to merge.

**Lost anchors.** Ink whose block, node, or words are gone is hidden, not deleted and not moved. It keeps its anchor, so undo, page history restore, or a collaborator's undo brings it back with its block. A page lists hidden ink as "N marks lost their place", with Show (turns them into free ink near where they were) and Delete. Hidden ink older than 30 days with no anchor is swept with the tombstones. `customData.ensemble.at` (last absolute position) is written when ink is drawn or edited and is used by exports, AI views, and Show; it is never refreshed on layout.

Other `customData.ensemble` fields: `role: "highlighter"`, `by: "agent"`, `attached: true` (the whiteboard's text-ink attachment, as the plan specifies, with no id). Live in-progress strokes (D4) are never elements and never stored.

## D2. Pages: ink inside the page editor

**Where.** The TipTap block editor (`components/editor/block-editor.tsx`) is used by three kinds of record, stored differently:

| Record | Stored in | Saved by | Ink target |
| --- | --- | --- | --- |
| Pages, including task pages | `TaskPage.content` | collab steps and whole-page saves | `page` |
| Project pages | `Project.content` | whole-document saves | `project` |
| Meeting notes | `MeetingSession.content` | whole-document saves | `meeting` |

All three get ink. Deliverables have no page editor (only a `notes` string) and get none until they do.

**Pen detection.** The first `pointerType === "pen"` event on a page turns on ink for the pen: the pen draws, a finger still scrolls and selects text, a mouse or trackpad works as today. Palm rejection: once a pen is seen, touch never draws, plus a short cooldown after pen-up. A pen tap that does not move (a few pixels, a fraction of a second) on a checkbox, link, button, or mention acts as a click; anywhere else it is a dot. iPadOS Scribble over the editable text is checked on a device: the pen must draw, not type, while ink is on. The pen tool row appears only after a pen is seen, or when the person picks Draw.

**Without a pen.** The page is unchanged: same width, same text size, same layout, at every width (desktop, peek, focus mode, task peek, phone). One quiet Draw control in the page's existing toolbar or menu lets mouse and touch users draw.

**Block ids.** Ink needs stable ids for top-level blocks:

- The page schema is generated from hub-web's TipTap extensions into `packages/shared-types/src/page-schema.json` and built on the server by `apps/hub-api/src/pages/schema.ts`. Both gain a `blockId` attribute on top-level nodes.
- **The server owns ids.** Every write path (collab steps, whole-page saves of all three records, the assistant's page edits in `page-edits.ts`, the phone app's drafts, an old hub-web bundle) goes through one normaliser that keeps existing ids, gives new blocks an id, renames a duplicated id (a split or paste), and carries ids over to a whole-document write that arrives without them by matching its blocks to the stored ones (same text first, then order). A client that drops the attribute therefore never orphans ink.
- Attributes a schema does not know are dropped by ProseMirror without an error, so older editors keep working. Unknown node types are an error, so this build adds no new node type.

**Room to write.** A writing space is an empty paragraph with a `space` attribute (a height in column-width units). It renders as blank room for the pen; an editor that does not know the attribute shows an ordinary empty paragraph. Insert space adds one between two blocks, like GoodNotes; writing below the last block grows a space at the end. Ink in a space anchors to it with a `block` anchor and scales with the column.

**Storage.** One drawing document per record (`target_kind` `page`, `project`, or `meeting`; `target_id` the record's id), one drawing page, elements in `drawing_elements`. The record's content gains only block ids and `space` attributes.

**Phone app.** The app's page editor (`src/dom/page-editor/`) learns `blockId` and `space` in its own PR before ink is turned on, so it keeps ids itself and shows spaces as blank room. Until A2 it shows no ink.

## D3. Diagrams: ink on the React Flow canvas

- The ink layer renders inside the React Flow viewport (`ViewportPortal`, where live cursors already render), so it pans and zooms with the diagram.
- **Input:** a pen draws. A finger and a mouse keep doing what they do now: pan, drag blocks, connect arrows, select. A Pen tool on the diagram toolbar lets mouse users draw; Escape or Select returns to blocks.
- **Ink inside a block** (the stroke's box sits inside the node's box) anchors to that node: moving, duplicating, and deleting the block carries its ink, and resizing scales it. Ink elsewhere is free, in flow coordinates.
- The diagram's DSL `source` and `document` are unchanged. Ink is stored with `target_kind = diagram`. Client PNG export and the server SVG (`GET /api/diagrams/:id/svg`, `routes/diagrams.ts`) include the ink; the SVG cache key adds the ink page's `seq`, because ink writes do not change the diagram's version.
- Later, offered and never automatic: turn a hand-drawn line between two blocks into a real edge, and a hand-drawn box into a block.

## D4. Whiteboard: a new tab with live collaboration

- New sidebar destination **Whiteboard**: `/whiteboard` (list) and `/whiteboard/[boardId]` (editor), one-segment routes with the desktop export placeholder layout the plan describes.
- Excalidraw 0.18.1 (Engine B), one board page in the first version (`target_kind = board`). Boards are class `shared` in `policy.ts`, like diagrams, and follow the space's sharing rules ([29](29_SHARING.md)).
- **Up to 5 live editors** (`BOARD_LIVE_EDITORS = 5`, one constant). The server enforces it: the page watch admits 5 editing clients; a sixth person opens read-only and sees who is on the board, and the element write refuses a client that is not an admitted editor.
- **Live strokes.** An in-progress stroke goes out as ephemeral `drawing.live` frames (points appended since the last frame), sent directly to the API origin the way the event stream is reached, batched to about 10 frames a second per person, with their own rate limit. Receivers draw them on an overlay (the Engine A renderer in Excalidraw's scroll and zoom), never in the scene, so a receiving client never saves another person's unfinished stroke. When the finished element arrives through the ordinary element write, `drawing.changed` notice, and `?since=` fetch, the overlay stroke is dropped. Cursors go as `drawing.pointer` frames the same way.
- Pointer and live frames reach only clients watching that board (`POST …/watch` with a client id on the stream ticket, a listener filter in `sseHub`), never the whole space.

## D5. Annotation

- An **Annotate** control on `/files/[id]` for PDF, raster images (png, jpeg, gif, webp, avif, bmp), and PowerPoint (`.pptx`).
- The ink layer sits over the existing viewers, one frame per rendered page or slide, in that page's coordinates: pdf.js pages, the image, and each slide of the HTML slide render (fixed slide size, so no conversion to pictures is needed). The viewer keeps its own scroll and zoom; there is one camera, and no page picture is stored or uploaded.
- One drawing document per file (`target_kind = file`, created with the file's page count and page sizes), one drawing page per source page or slide, `source_sha256` kept to say "This file changed after these marks were made" when the original changes.
- Not annotated: Word, spreadsheets, audio, video, archives, code and text files, SVG, HEIC, TIFF, and anything the preview cannot show.
- No AI on annotation.

## D6. AI: reading drawings, and drawing like the person

**Consent.** One account setting, off by default: "Let Ensemble's AI read and learn my handwriting". It covers handwriting transcription and the style profile, as the plan's privacy section requires. Typed text, diagram labels, and shapes are readable by agents without it, like the rest of a page.

**Reading.** `hub_list_drawings` and `hub_get_drawing` (plan's [Search and agents](stylus-drawing-feature-plan.md#search-and-agents)), plus ink in Hub search through its target (a page with ink is found as that page). The text view lists the target's typed text with marks shown where they sit ("circled: revenue"), handwriting transcribed by the included model when the setting is on (cached per stroke group, marked uncertain), and ink counts. Pictures for transcription and snapshots are made on the server: the ink layer's geometry is plain JavaScript, so hub-api builds an SVG of the strokes and rasterises it with a WASM rasteriser (for example `@resvg/resvg-wasm`), which also runs in the desktop and CLI API. No client has to be open.

**Writing like the person.** The agent never emits raw point lists. It emits an **ink spec**: a short JSON list of what to draw and where, with no coordinates that need a browser layout.

```json
{ "items": [
  { "kind": "write", "text": "Q3 goals", "size": "heading", "at": { "after": "<blockId>" } },
  { "kind": "mark", "type": "circle", "target": { "block": "<blockId>", "quote": "revenue" } },
  { "kind": "edge", "from": "<nodeId>", "to": "<nodeId>", "style": "hand" }
] }
```

- `mark` becomes one freedraw element with a `text` anchor; its shape is drawn in a unit box and fitted to the words on screen, so the server needs no layout.
- `write` becomes a writing space after the named block (a page edit) plus freedraw glyph strokes anchored to it (ink writes). The two writes are one agent change: one confirm, and one Undo removes both.
- In diagrams the agent writes the block-diagram DSL it already writes, styled from the profile: blocks and real edges (an `edge` is a DSL edge drawn in a hand style, so it stays connected when blocks move), with handwritten labels and notes as node-anchored ink.
- `renderInkSpec(spec, profile)` in `@ensemble/drawing` produces the elements; they pass `validateElement`, are marked `by: "agent"`, and appear only after the person confirms.

**The style profile**, one per account (personal even in a shared space), only with the setting on:

- Pen habits: widths, colours, highlighter colour, pressure range, slant, writing size, line spacing, margins.
- Diagram habits: shapes and colours used, edge styles, layout direction, label style (typed or handwritten).
- **Handwriting glyphs:** stroke samples of the person's own letters and common words. The quickest source is an optional **Teach my handwriting** page: the person writes a short given text in boxes, so every glyph is known without guessing. The background job adds word samples from their notes when the transcription is confident.
- Without glyphs, `write` falls back to Excalidraw's hand-drawn font as typed text in the person's colour and size.

**When learning runs**, modelled on skill mining (`apps/hub-api/src/jobs/skill-mining.ts`):

- At most once a week per account, and only when there is enough new material since the last build (new handwritten strokes, new or changed pages with ink, diagrams with ink; thresholds as constants in one place, tuned on real data).
- A day's notice before it runs and a **Learn now** action when the thresholds are met.
- Arithmetic (widths, colours, slant, spacing) runs in hub-api with no model. Transcription uses the same model tiers and fallback as skill learning.
- Incremental: only pages changed since the profile's recorded `seq` values are read.
- The profile is versioned, exportable, and deletable; deleting it leaves the drawings.

## Access and lifecycle

- **Who sees and writes ink** is decided by its target: anyone who can read the page, project, meeting note, diagram, or file can read its ink; anyone who can edit the target can write its ink. That includes a person the single item is shared with (`SHARE_RULES`). Drawing routes resolve the target and apply its rule; W1 classes them in `policy.ts` that way. Boards are their own target (D4). Every drawing notice carries `about` naming the target, so single-item shares receive it and nobody else does.
- **Trash:** a trashed target hides its ink with it; restoring brings it back; purging deletes it.
- **Duplicate:** duplicating a page or diagram copies its ink to the copy.
- **Module off:** ink is not drawn and the routes return 404; nothing is deleted.
- **Launch:** `drawings` joins the default module set and a migration adds it to existing spaces' module sets, the way `diagrams` is on for every template.

## Plan sections this replaces

| Plan section | Now |
| --- | --- |
| The notebook surface, `/draw`, `/draw/[pageId]`, the drawing home's four tabs | Ink lives on its target's own screen (`/pages/…`, projects, meetings, `/diagrams/…`, `/files/…`); boards use `/whiteboard` (D4). Links and search refs point at the target |
| Non-goals: "a second ink canvas stacked above the Hub page editor"; "the hand-drawn diagram surface does not mount inside that editor" | Reversed by the owner's asks (D2, D3) |
| Typed text and ink: group-on-attach through `attachmentForStroke` | On pages and diagrams, anchors (D1). Group-on-attach stays only on the whiteboard |
| Annotation: the server-written `background` element, `POST /api/drawings/annotations`, `src:` file ids, `AnnotatePager` | Ink over the existing viewers, no background element; the document is found or created for the file target with its page sizes (D5) |
| Slides: no Annotate on `.pptx` until a conversion exists | Annotate on `.pptx` over the HTML slide render (D5) |
| Style learning: the agent returns freedraw point lists | The agent returns an ink spec (D6) |
| Stroke budget measured on Excalidraw in milestone 0 | Measured on the ink layer by W2 (synthesised pages in Chromium, then the owner's iPad), and separately for the whiteboard by W6 |
| Event names `drawing.elements` / `drawing.page` | One content-free `drawing.changed` notice, plus `drawing.pointer` and `drawing.live` frames for boards |
| `customData.ensemble.attachedTo` in Format X | `attached: true`, as the plan's own attachment rule chose |
| Milestones 0 to 6 | The work split below |

## Rollout

Everything merges to `main` and goes live on production in steps. The `drawings` optional module is the switch: it is on for the owner's own spaces first, each surface is checked on screen (and on an iPad where the pen matters), then it is turned on for everyone (see Launch above). The `testing` and `testing-live` branches, the desktop app, and CLI releases are not part of this work; they are updated later in bulk.

## Work split

Each session opens its own pull requests to `main` with screenshots of every changed screen; the orchestrator reviews, merges, and turns surfaces on. Sessions own the files listed. A few files are shared lists that several sessions append to (both route inventories, `policy.ts`, `app.ts`, `modules.ts`, the hub-web `test` script, `pnpm-lock.yaml`): append only, rebase on `main` before asking for review, and the orchestrator merges in order.

| Step | Owns | Needs | Done when |
| --- | --- | --- | --- |
| **W1 Drawing core** | `packages/drawing` (types, `validateElement`, merge, anchors), hub-api drawing tables, routes, events, the `drawings` module, the drawing routes' classes in `policy.ts`, access through targets, trash/purge/duplicate hooks, export and deletion, `apps/hub-web/lib/api-draw.ts`, `apps/hub-web/lib/draw/` (outbox, sync) | nothing | Package tests cover merge, validation, and anchors. Route tests cover access from another space, a single-item share, export, deletion, trash, and catch-up. Two clients on one target converge. Migration runs on Postgres and PGlite |
| **W2 Ink engine** | `apps/hub-web/components/ink/`, `packages/drawing/src/stroke.ts` | W1's package types | Strokes match Excalidraw's look. Pen detection, palm rejection, pen hover, pen taps, pressure, highlighter, eraser, lasso, undo, and redo work in a harness and in `e2e/draw-pen.mjs`. No stylus chrome before a pen is seen. The stroke budget is a measured number |
| **W3 Pages ink** | `components/editor/`, `components/pages/`, project and meeting editor hosts, the page schema (`blockId`, `space`), the server id normaliser on every page write path, the phone app editor's `blockId`/`space` PR | W1, W2 | A pen writes on a page, a project page, and a meeting note with no mode switch; marks stay on their words at every width; a page without ink is unchanged at every width; ids survive an assistant edit and a phone save; two tabs stay in step |
| **W4 Diagrams ink** | `components/diagrams/`, the server SVG export | W1, W2 | A pen draws on `/diagrams` while blocks still drag and connect; ink in a block moves, duplicates, deletes, and scales with it; PNG and SVG exports include ink |
| **W5 Annotation** | `components/files/` | W1, W2 | Annotate works on a PDF, an image, and a `.pptx`; ink stays on its page through zoom and scroll; no Files row is added; the original downloads unchanged |
| **W6 Whiteboard** | the Excalidraw adapter, `app/(hub)/whiteboard/`, the sidebar entry, board routes, watch / pointer / live frames, the `sseHub` filter, the editor cap | W1 (W2's renderer for the live overlay) | Two or more accounts draw on one board and see each other's cursors and in-progress strokes; the sixth editor is read-only on the server too; fonts load with no network |
| **W7 AI read** | the reading actions, ink in search, server SVG and raster, transcription cache, the consent setting | W1, W3 | A node asked about a page with ink answers from its typed text and marks, and from its handwriting when the setting is on |
| **W8 Style and write-like-me** | style profile, Teach my handwriting, the weekly job, `renderInkSpec`, generation actions | W3, W4, W7 | "Write this like me" puts editable ink in the person's hand on a page, and "Draw this like me" makes a styled diagram; both can be erased and moved, and one Undo removes the agent's change |
| **A1 iPad app** | `ensemblework/ensemble-app`: `supportsTablet`, landscape, tablet layouts on every screen | nothing | Every screen is usable on an iPad in Expo Go in both orientations |
| **A2 Drawing in the app** | ensemble-app DOM components for page ink, diagram ink, the whiteboard, and annotation | W2 to W6, A1 | The iPad rows of the plan's device matrix pass inside the app with an Apple Pencil |
