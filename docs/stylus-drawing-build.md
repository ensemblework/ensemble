# Stylus drawing: build decisions and work split

Status: the decisions the build follows. Where this file and [stylus-drawing-feature-plan.md](stylus-drawing-feature-plan.md) disagree, this file wins. The plan's research (Excalidraw 0.18.1 facts, the element store, autosave and outbox, security, collaboration transport, Format X) still holds unless a section below changes it.

The owner's asks, in their words, condensed:

1. **Draw to take notes inside pages.** Not a separate notebook. Every place that uses the page editor (tasks, todos, deliverables, project pages, meeting notes, plain pages) accepts ink. A stylus (Apple Pencil, S Pen, a laptop pen) is detected. A person without a pen sees the page exactly as today. A person writing can circle, underline, and highlight typed text, and the ink stays with it.
2. **Draw on diagrams inside the existing diagram tab.** Blocks, drag and drop, connecting arrows, and freehand ink all on the same `/diagrams` canvas.
3. **A whiteboard tab** for live collaboration: up to 5 people at once, everyone sees the others' cursors and pens moving, strokes appear while they are drawn.
4. **Annotate documents**: PDF, images, slides, any file where marking up a page makes sense. Annotation only, no AI.
5. **AI that draws and writes like the person**, on request: diagrams and notes in their style, as live, editable elements (erase, move, draw over), never a flat picture. Learning happens in the background on a sensible cadence, only when there is enough to learn from.

## D1. One element format, two engines

**Stored format, everywhere:** Excalidraw element JSON (the v2 element schema, a validated subset), one row per element, merged per element by `version` / `versionNonce`, exactly as the plan's [Persistence](stylus-drawing-feature-plan.md#persistence-and-data-model) section designs it. Ensemble's own fields live in `customData.ensemble`.

Why this format:

- **Vector.** A stroke is points plus pressures. It is rendered at the current zoom, so it stays sharp at any zoom level, the way GoodNotes and Apple Notes ink does. Nothing is stored as pixels.
- **AI-readable.** Excalidraw JSON is open, documented, and widely seen by models. Shapes, text, and arrows read well as JSON. Agents read a compact text view of it (D6) and write through a small spec that our code turns into elements (D6), because models write good structure and poor point lists.
- **One store, one merge, one validator** for pages, diagrams, files, and boards. Autosave, a second tab, and live collaboration are the same write.

**Engine A, the Ensemble ink layer** (our code, `apps/hub-web/components/ink/`): a light SVG layer that draws `freedraw` elements with `perfect-freehand` (MIT, the library Excalidraw itself uses), using the same stroke options as Excalidraw 0.18.1 so a stroke looks identical in both engines. Tools: pen, highlighter, eraser (whole stroke first; partial eraser later), lasso (select, move, delete, recolour), undo and redo. It has no camera of its own: the host gives it coordinate frames, so ink scrolls, zooms, and moves with the host's content. It is used by **pages, diagrams, and annotation**.

**Engine B, Excalidraw 0.18.1**, pinned, lazy-loaded behind one adapter module, used only by the **whiteboard**. The plan's [Excalidraw integration](stylus-drawing-feature-plan.md#excalidraw-integration) section applies to it unchanged (dynamic import with `ssr: false`, self-hosted fonts, `aiEnabled={false}`, `validateEmbeddable={false}`, canvas actions off).

Why two engines: Excalidraw owns its own scroll and zoom. Mounting it over a scrolling page editor or inside the React Flow canvas would mean two cameras kept in sync and a large bundle on every page. The ink layer inherits the host's coordinates instead, which is what makes "ink stays with the text" and "ink moves with the block" simple. The whiteboard is a free canvas, which is exactly what Excalidraw is good at.

This replaces the plan's notebook surface (`/draw`, the Notes tab) and its separate hand-drawn diagram surface. The plan's non-goals "a second ink canvas stacked above the Hub page editor" and "the hand-drawn diagram surface does not mount inside that editor" are reversed by the owner's asks.

### Anchors

An element on an ink layer is either free or anchored. `customData.ensemble.anchor`:

| Host | Anchor | Element `x`, `y` mean |
| --- | --- | --- |
| Page | `{ kind: "block", id }`, a top-level block id | Offset from that block's top-left corner, in reference-width pixels (D2) |
| Diagram | `{ kind: "node", id, w, h }`, a React Flow node id and its size when attached | Offset from the node's position. `w`, `h` let the host scale the ink when the node is resized |
| File | none; the drawing page is the source page | Page coordinates (PDF points, image pixels, slide units) |
| Board | none | Excalidraw scene coordinates |

Anchored coordinates are relative on purpose: when a paragraph is added above, or a block is dragged, no stroke is rewritten, so there is no write storm and nothing for collaborators to merge. Each anchored element also keeps `customData.ensemble.at`, its last absolute position, so ink whose anchor disappears (block deleted, node renamed in code) stays where it was as free ink instead of vanishing.

Other `customData.ensemble` fields: `role: "highlighter"`, `by: "agent"`, `attached: true` (whiteboard text-ink attachment, as the plan specifies).

## D2. Pages: ink inside the page editor

- **Where:** the TipTap block editor (`components/editor/block-editor.tsx`), so every page-like screen gets it at once.
- **Pen detection:** the first `pointerType === "pen"` event on a page turns on ink mode for the pen. The pen draws. A finger still scrolls and selects text. A mouse or trackpad works as today. Palm rejection: once a pen is seen, touch never draws, plus a short cooldown after pen-up (plan's [Stylus](stylus-drawing-feature-plan.md#stylus-pen-input-and-palm-rejection) section). The pen tool row appears only after a pen is seen, or when the person picks Draw.
- **Without a pen:** the page is unchanged. One quiet Draw control in the page's existing toolbar or menu lets mouse and touch users draw too. No stylus copy, hints, or chrome before a pen is seen.
- **Block ids:** top-level blocks get a stable `blockId` attribute, in the hub-web editor schema, the hub-api collab schema (`pages/collab-core.ts`), and the phone app's editor. Existing pages get ids from the server (one normalising step that collab broadcasts), never from racing clients. New blocks get a random id from the client that makes them. A split or paste that duplicates an id is renamed in an `appendTransaction`.
- **Anchoring:** a stroke anchors to the top-level block its bounding box overlaps most. A stroke in the margin anchors to the nearest block at that height. Ink below the last block anchors to the last block.
- **Room to write:** writing below the content extends the page's writing area. An **Insert space** tool adds an `inkSpace` block (a node with a height, no text) between two blocks, like GoodNotes' insert space. Deleting an `inkSpace` block turns its ink into free ink on the block above.
- **Width:** ink coordinates use a reference column width (the editor column's width on a desktop window). On a narrower screen, a page *that has ink* lays its column out at the reference width and scales it to fit (CSS `zoom`), like a sheet of paper, so circles stay on the words they circle. Pages without ink lay out exactly as today.
- **Storage:** one drawing document per page (`target_kind = page`, `target_id = TaskPage.id`), one drawing page, elements in `drawing_elements`. Nothing goes into `TaskPage.content` except block ids and `inkSpace` blocks.
- **Search and agents** read a page's ink through D6. The page's own text and history are unchanged.

## D3. Diagrams: ink on the React Flow canvas

- The ink layer renders inside the React Flow viewport (`ViewportPortal`, where live cursors already render), so it pans and zooms with the diagram.
- **Input:** a pen draws. A finger and a mouse keep doing what they do now: pan, drag blocks, connect arrows, select. A Pen tool on the diagram toolbar lets mouse users draw; Escape or Select returns to blocks.
- **Ink inside a block** (the stroke's box sits inside the node's box) anchors to that node: moving, duplicating, and deleting the block carries its ink, and resizing scales it. Ink elsewhere is free, in flow coordinates.
- The diagram's DSL `source` and `document` are unchanged. Ink is stored in the drawing store (`target_kind = diagram`, `target_id = BlockDiagram.id`). SVG and PNG export include the ink.
- Later, on the same layer: turn a hand-drawn line between two blocks into a real arrow, and a hand-drawn box into a block (offered, never automatic).

## D4. Whiteboard: a new tab with live collaboration

- New sidebar destination **Whiteboard**: `/whiteboard` (list) and `/whiteboard/[boardId]` (editor), both one-segment routes, with the desktop export placeholder layout the plan describes.
- Excalidraw 0.18.1 (Engine B), one board page in the first version (`target_kind = board`).
- **Live, up to 5 editors at once** (`BOARD_LIVE_EDITORS = 5`, one constant). The sixth person opens the board read-only and sees who is on it.
- **What others see live:** cursors with name and a stable colour, and strokes while they are being drawn. In-progress strokes go out as ephemeral `drawing.live` frames, throttled to about 20 a second, never stored. Finished elements go through the ordinary element write, followed by the content-free `drawing.changed` notice and a `?since=` fetch, as the plan's [Collaboration](stylus-drawing-feature-plan.md#collaboration) decides (POST up, SSE down, no WebSocket).
- Pointer and live frames reach only clients watching that board (`POST …/watch`, a listener filter in `sseHub`), never the whole space.
- Who can open a board is the space's sharing rule ([29](29_SHARING.md)).

## D5. Annotation

- An **Annotate** control on `/files/[id]` for PDF, raster images (png, jpeg, gif, webp, avif, bmp), and PowerPoint (`.pptx`).
- The ink layer sits over the existing viewers, one frame per rendered page or slide, in that page's coordinates: pdf.js pages, the image, and each slide of the HTML slide render (fixed slide size, so no conversion to pictures is needed). The viewer keeps its own scroll and zoom; there is one camera.
- No Files rows and no stored page pictures. One drawing document per file (`target_kind = file`), one drawing page per source page or slide, `source_sha256` kept to say "This file changed after these marks were made" when the original changes.
- Not annotated: Word, spreadsheets, audio, video, archives, code and text files, SVG, HEIC, TIFF, and anything the preview cannot show.
- No AI on annotation.

## D6. AI: reading drawings, and drawing like the person

**Reading.** `hub_list_drawings` and `hub_get_drawing` (plan's [Search and agents](stylus-drawing-feature-plan.md#search-and-agents)), plus a drawing kind in Hub search. The text view lists typed text, handwriting transcribed by the included model (cached per stroke group, marked uncertain), shapes with labels, arrows as "A → B", and which ink marks which text or block. A snapshot picture goes along when the question needs it.

**Writing like the person.** The agent never emits raw point lists. It emits an **ink spec**: a short JSON list of what to draw and where.

```json
{ "items": [
  { "kind": "text", "text": "Q3 goals", "style": "hand", "size": "heading", "at": { "after": "<blockId>" } },
  { "kind": "mark", "type": "circle", "target": { "text": "revenue", "block": "<blockId>" } },
  { "kind": "arrow", "from": "<nodeId>", "to": "<nodeId>", "style": "hand" }
] }
```

`renderInkSpec(spec, profile)` in `@ensemble/drawing` turns it into ordinary elements (freedraw, text, shapes) in the person's style. The result is validated with `validateElement`, inserted as one undo step after the person confirms, and marked `by: "agent"`. For diagrams the agent also writes the block-diagram DSL it already writes today, styled from the profile, with handwritten labels and marks through the ink spec.

**The style profile**, one per account, off until the person turns it on in settings:

- Pen habits: widths, colours, highlighter colour, pressure range, slant, writing size, line spacing, margins.
- Diagram habits: shapes and colours used, arrow styles, layout direction, label style (typed or handwritten).
- **Handwriting glyphs:** stroke samples of the person's own letters and common words. The quickest source is an optional **Teach my handwriting** page: the person writes a short given text in boxes, so every glyph is known without guessing. The background job adds word samples from their notes when the transcription is confident.
- Without glyphs, handwriting falls back to Excalidraw's hand-drawn font in the person's colour and size.

**When learning runs**, modelled on skill mining (`apps/hub-api/src/jobs/skill-mining.ts`):

- At most once a week per account, and only when there is enough new material since the last build: thresholds such as a few hundred new handwritten strokes, or several new or changed pages with ink, or several diagrams with ink. Constants in one place, tuned on real data.
- A day's notice before it runs, a **Learn now** action when the thresholds are met, and the same model tiers and fallback as skill learning.
- Incremental: only pages changed since the profile's recorded `seq` values are read. Arithmetic (widths, colours, slant, spacing) runs in hub-api without a model; transcription uses the included model and only on included material.
- The profile is versioned, exportable, and deletable; deleting it leaves the drawings.

## Data model changes to the plan

- `drawing_documents` gains `target_kind` (`page`, `diagram`, `file`, `board`) and `target_id` (TaskPage, BlockDiagram, or Document id; null for a board), unique per space for a non-null target. It replaces the plan's `surface` and `source_file_id`. `source_sha256` stays for files.
- A page, diagram, or board document has one drawing page. A file document has one drawing page per source page or slide.
- `drawing_elements`, `drawing_blobs`, the element write, catch-up, tombstones, outbox, and security rules are as the plan says.
- Later: `drawing_style_profiles` (D6).

## Rollout

Everything merges to `main` and goes live on production in steps. The `drawings` optional module is the switch: it is on for the owner's own spaces first, each surface is checked on screen (and on an iPad where the pen matters), then it is turned on for everyone. The `testing` and `testing-live` branches, the desktop app, and CLI releases are not part of this work; they are updated later in bulk.

## Work split

Sessions own disjoint files. Each opens its own pull requests to `main` with screenshots of every changed screen; the orchestrator reviews, merges, and turns surfaces on.

| Step | Owns | Needs | Done when |
| --- | --- | --- | --- |
| **W1 Drawing core** | `packages/drawing` (types, `validateElement`, merge, anchors), hub-api drawing tables, routes, events, the `drawings` module, both route inventories, export and deletion, `apps/hub-web/lib/api-draw.ts`, `apps/hub-web/lib/draw/` (outbox, sync hook) | nothing | Package tests cover merge, validation, and anchors. Route tests cover access from another space, export, deletion, and catch-up. Two clients on one target converge. Migration runs on Postgres and PGlite |
| **W2 Ink engine** | `apps/hub-web/components/ink/`, `packages/drawing/src/stroke.ts` (stroke outline geometry) | W1's package types | Strokes match Excalidraw's look. Pen detection, palm rejection, pen hover, pressure, highlighter, eraser, lasso, undo, and redo work in a test harness and in `e2e/draw-pen.mjs` with synthesised pen input. No stylus chrome before a pen is seen |
| **W3 Pages ink** | `components/editor/`, `components/pages/`, hub-api page schema (block ids, `inkSpace`) | W1, W2 | Writing on a page with a pen works without a mode switch, ink follows its block when text is added above, Insert space works, a page without ink looks unchanged, two tabs stay in step |
| **W4 Diagrams ink** | `components/diagrams/` | W1, W2 | Pen draws on `/diagrams` while blocks still drag and connect; ink in a block moves, duplicates, deletes, and scales with it; exports include ink |
| **W5 Annotation** | `components/files/` | W1, W2 | Annotate works on a PDF, an image, and a `.pptx`; ink stays on its page through zoom and scroll; no Files row is added; the original downloads unchanged |
| **W6 Whiteboard** | the Excalidraw adapter, `app/(hub)/whiteboard/`, the sidebar entry, hub-api watch, pointer, and live-frame routes and the `sseHub` filter | W1 | Two or more accounts draw on one board and see each other's cursors and in-progress strokes; the sixth editor gets read-only; fonts load with no network |
| **W7 AI read** | search kind, `hub_list_drawings`, `hub_get_drawing`, snapshots, transcription cache | W1, W3 | A node asked about a page with ink answers from its typed and handwritten text |
| **W8 Style and write-like-me** | style profile, Teach my handwriting, the weekly job, `renderInkSpec`, generation actions, the settings switch | W3, W4, W7 | "Write this like me" puts editable ink in the person's hand on a page, and "Draw this like me" makes a styled diagram; both can be erased and moved |
| **A1 iPad app** | `ensemblework/ensemble-app`: `supportsTablet`, landscape, tablet layouts on every screen | nothing | Every screen is usable on an iPad in Expo Go in both orientations |
| **A2 Drawing in the app** | ensemble-app DOM components for page ink, diagram ink, the whiteboard, and annotation | W2 to W6, A1 | The iPad rows of the plan's device matrix pass inside the app with an Apple Pencil |
