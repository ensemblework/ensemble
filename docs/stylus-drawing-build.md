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
- **One store, one merge, one validator** for pages, diagrams, files, and whiteboards. Autosave, a second tab, and live collaboration are the same write.

**Engine A, the Ensemble ink layer** (our code, `apps/hub-web/components/ink/`): a light SVG layer that draws `freedraw` elements only (pen and highlighter) with `perfect-freehand` (MIT, the library Excalidraw itself uses), using Excalidraw 0.18.1's stroke options so a stroke looks the same in both engines. Tools: pen, highlighter, eraser (whole stroke first; partial eraser later), lasso (select, move, delete, recolour), undo and redo. It has no camera of its own: the host gives it coordinate frames, so ink scrolls, zooms, and moves with the host's content. It is used by **pages, diagrams, and annotation**. Shapes, text, and arrows on those surfaces stay what they are today (page text, diagram blocks and edges); the ink layer adds handwriting and marks.

**Engine B, Excalidraw 0.18.1**, pinned, lazy-loaded behind one adapter module, used only by the **whiteboard**. The plan's [Excalidraw integration](stylus-drawing-feature-plan.md#excalidraw-integration) section applies to it unchanged.

Why two engines: Excalidraw owns its own scroll and zoom. Mounting it over a scrolling page editor or inside the React Flow canvas would mean two cameras kept in sync and a large bundle on every page. The ink layer inherits the host's coordinates instead. The whiteboard is a free canvas, which is what Excalidraw is good at.

### Anchors

An element on an ink layer is either anchored or free. `customData.ensemble.anchor`:

| Anchor | Used for | Element geometry means |
| --- | --- | --- |
| `{ kind: "text", block, quote, prefix, suffix, start, end, lines, w, h }` | A mark on typed text in a page: a circle or box around words, an underline or strike-through, or a highlighter stroke over words | Geometry relative to the top-left of the union box of the marked words' line boxes when drawn; `w`, `h` are that box's size and `lines` how many lines it spanned. On every layout the host finds the words again: when they span the same number of lines it fits the mark to their new union box, otherwise to the first line's box; a circle keeps its proportions, an underline, strike, or highlight stretches with the words. `start` / `end` are character offsets inside the block (a hint); `quote` with `prefix` / `suffix` re-finds the words when the offsets no longer match, the W3C Web Annotation text-quote method. Before a mark is called lost, the neighbouring blocks are searched the same way (a paragraph split by Enter or joined by Backspace), and a found mark is re-anchored |
| `{ kind: "block", id }` | Other ink in a page: handwriting in a writing space, margin notes, drawings beside a paragraph | Offset from the block's top-left, in units of the column width at drawing time (`customData.ensemble.w`). The ink scales uniformly with the column, the way an image in the page does. Page text never scales |
| `{ kind: "node", id, w, h }` | Ink inside a diagram block | Offset from the node's position; `w`, `h` are the node's size when attached, so resizing the node scales the ink |
| none | Diagram ink outside blocks, file pages, whiteboards | Flow coordinates, page coordinates (PDF points, image pixels, slide units), or Excalidraw scene coordinates |

Anchored coordinates are relative on purpose: adding a paragraph above or dragging a block rewrites no stroke, so there is no write storm and nothing for collaborators to merge.

**Which strokes are marks.** A finished stroke becomes a `text` mark only when it overlaps typed words and is mark-shaped: a closed loop around words, a mostly horizontal line along or through one line of words, or any highlighter stroke. Handwriting written over text, arrows, and anything else get a `block` anchor. `classifyStroke` (W2) decides, from the stroke and the word boxes the host passes in, and is unit-tested.

**Margins.** Ink drawn beside the column (in a desktop margin) anchors to the block at that height like other ink. A host with no margin (peek, task peek, a phone) draws it at the column's edge instead of off-screen. The comment margin (`.comment-margin`) keeps its place above ink.

**Lost anchors.** Ink whose block, node, or words are gone is hidden, not deleted and not moved. It keeps its anchor, so undo, page history restore, or a collaborator's undo brings it back with its block. Ink inside collapsed content (a closed toggle) is hidden with that content and is not lost. A page lists lost ink as "N marks lost their place", with Show (turns them into free ink near where they were) and Delete. `customData.ensemble.at` (last absolute position) is written when ink is drawn or edited and is used by exports, AI views, and Show; it is never refreshed on layout.

**Sweeping lost ink.** On every write to a target, the server compares the target's block or node ids with the anchors of its ink and sets `drawing_elements.anchor_lost_at` on ink whose block or node is gone, clearing it when the id returns. A `text` anchor is judged by its block (and its neighbours, as above), never by its quote alone. Ink is swept 30 days after `anchor_lost_at`, not after its last write, so old ink on a block deleted today can still come back.

Other `customData.ensemble` fields: `role: "highlighter"`, `by: "agent"`, `attached: true` (the whiteboard's text-ink attachment, as the plan specifies, with no id). Live in-progress strokes (D4) are never elements and never stored.

## D2. Pages: ink inside the page editor

**Where.** The TipTap block editor (`components/editor/block-editor.tsx`) is used by three kinds of record, stored differently:

| Record | Stored in | Saved by | Ink target |
| --- | --- | --- | --- |
| Pages, including task pages | `TaskPage.content` | collab steps and whole-page saves | `page` |
| Project pages | `Project.content` | whole-document saves | `project` |
| Meeting notes | `MeetingSession.content` | whole-document saves | `meeting` |

All three get ink. Deliverables have no page editor (only a `notes` string) and get none until they do.

**Pen detection.** The first `pointerType === "pen"` event on a page turns on ink for the pen: the pen draws, a finger still scrolls and selects text, a mouse or trackpad works as today. `touch-action` cannot tell a pen from a finger, so on iPad Safari a non-passive `touchstart` / `touchmove` listener cancels only touches with `touchType === "stylus"`. Palm rejection: once a pen is seen, touch never draws, plus a short cooldown after pen-up. A pen tap that does not move (a few pixels, a fraction of a second) on a checkbox, link, button, or mention acts as a click; anywhere else it is a dot. iPadOS Scribble over the editable text is checked on a device: the pen must draw, not type, while ink is on. The pen tool row appears only after a pen is seen, or when the person picks Draw.

**Without a pen.** The page is unchanged: same width, same text size, same layout, at every width (desktop, peek, focus mode, task peek, phone). One quiet Draw control in the page's existing toolbar or menu lets mouse and touch users draw.

**Block ids.** Ink needs stable ids for top-level blocks:

- The page schema is generated from hub-web's TipTap extensions into `packages/shared-types/src/page-schema.json` and built on the server by `apps/hub-api/src/pages/schema.ts`. Both gain a `blockId` attribute on top-level nodes.
- **Clients propose, the server guarantees.** The editor gives a new block a random id as it is made, so a stroke beside a block typed a moment ago has an anchor at once. Every write path (collab steps, whole-page saves of all three records, the assistant's page edits in `page-edits.ts`, the phone app's drafts, an old hub-web bundle) goes through one server normaliser that keeps unique ids, renames a duplicated id (a split or paste keeps the id on the first half), gives any block without one an id, and carries the ink attributes (`blockId` and `space`, and any later ink attribute) over to a whole-document write that arrives without them. Carry-over matches the incoming blocks to the stored ones in order, with the same kind of diff `Authority.absorb` already runs (`diffSteps`), not by text: writing spaces and empty paragraphs all have the same empty text. A client that drops the attributes therefore never orphans ink or loses a writing space.
- Attributes a schema does not know are dropped by ProseMirror without an error (`computeAttrs`), so older editors keep working. Unknown node types and unknown marks are an error, so this build adds no new node type and no new mark.

**Room to write.** A writing space is a paragraph with a `space` attribute (a height in column-width units). Empty, it renders as blank room for the pen; an editor that does not know the attribute shows an ordinary empty paragraph. Typing into a space keeps its height as a minimum, with the text at its top, and its ink stays anchored; Remove space is an explicit action. Insert space adds one between two blocks, like GoodNotes; writing below the last block grows a space at the end. Ink in a space anchors to it with a `block` anchor and scales with the column.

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
- Excalidraw 0.18.1 (Engine B), one page per whiteboard in the first version (`target_kind = whiteboard`; the name `board` is already the task board's, in `SHARE_KINDS` and `/api/boards`). Whiteboards are class `shared` in `policy.ts`, like diagrams, and follow the space's sharing rules ([29](29_SHARING.md)).
- **Up to 5 live editors** (`WHITEBOARD_LIVE_EDITORS = 5`, one constant). An editor is a person, not a tab: one account's tabs share its slot. The server enforces it: `POST /api/whiteboards/:id/watch { open, client, edit: true }` takes a slot, is renewed every 15 seconds while the board is open, and the slot is freed by `open: false` or after 45 seconds without a renewal. A sixth person opens read-only and sees who is on the whiteboard, and the element write refuses an account that does not hold a slot.
- **Live strokes.** An in-progress stroke goes out as ephemeral `drawing.live` frames (points appended since the last frame), sent directly to the API origin the way the event stream is reached, batched to about 10 frames a second per person, with their own rate limit. Receivers draw them on an overlay (the Engine A renderer in Excalidraw's scroll and zoom), never in the scene, so a receiving client never saves another person's unfinished stroke. When the finished element arrives through the ordinary element write, `drawing.changed` notice, and `?since=` fetch, the overlay stroke is dropped. Cursors go as `drawing.pointer` frames the same way.
- Pointer and live frames reach only clients watching that whiteboard (`POST …/watch` with a client id on the stream ticket, a listener filter in `sseHub`), never the whole space.

## D5. Annotation

- On `/files/[id]`, for PDF, raster images (png, jpeg, gif, webp, avif, bmp), and PowerPoint (`.pptx`): a pen draws as soon as it is seen, as on pages, and an **Annotate** control lets a mouse or a finger draw too.
- The ink layer sits over the existing viewers, one frame per rendered page or slide, in that page's coordinates: pdf.js pages, the image, and each slide of the HTML slide render (fixed slide size, so no conversion to pictures is needed). The viewer keeps its own scroll and zoom; there is one camera, and no page picture is stored or uploaded.
- One drawing document per file (`target_kind = file`, created on the first stroke with the file's page count and page sizes), one drawing page per source page or slide, `source_sha256` kept to say "This file changed after these marks were made" when the original changes.
- Only pages near the screen mount a frame and its sync, plus pages drawn on in this visit or with unsent marks (so undo and retries reach them; a deck keeps those slides' frames off-screen while another slide shows); with nothing to draw (view-only), only pages that already have ink do. The tool row's room above the viewer opens when the first pen stroke on a page ends, never under the pen. Returning to the page costs one read of the file's drawing, not one per kept page. An undo or redo that changes a page out of view names it. Every page's sync shares one read of the file's drawing, and page sizes are read only for the first stroke. A frame that is not being drawn on holds no compositing layer.
- The pen's width is chosen on screen (`screenWidth`), so a phone photo and a PDF get the same stroke. Save state and refusals show in a status line above the preview and a toast.
- Not annotated: Word, spreadsheets, audio, video, archives, code and text files, SVG, HEIC, TIFF, and anything the preview cannot show.
- No AI on annotation.

## D6. AI: reading drawings, and drawing like the person

**Consent.** One account setting, off by default: "Let Ensemble's AI read and learn my handwriting". It covers handwriting transcription and the style profile, as the plan's privacy section requires. Typed text, diagram labels, and shapes are readable by agents without it, like the rest of a page. It is the writer's choice, kept on the account row (`users.handwriting_ai_at`, Settings › Account, shown where the `drawings` module is on or while the setting is on), never on a space. Whose handwriting a stroke is comes from `drawing_elements.created_by`: the account that first stored it, set on insert and kept through edits and copies (duplicates, templates); an element stored before the column existed reads its writer from `updated_by`, and its next edit fills `created_by` from it. A group is read only when that writer has the setting on and so does whoever last edited each of its strokes (`updated_by`), whoever asks: copying a page or nudging someone's strokes never makes their handwriting readable. Only a signed-in page changes it (`PATCH /api/auth/me` `handwritingAi`; a key or a node gets 403). On the desktop the local token is also the context bridge's and the CLI runner's, so there the computer's own user is the line, as for every other desktop setting. Turning it off (each time, whatever it was) deletes every reading of that account's handwriting, and of any group with a stroke it last edited, in every space, and so does deleting the account; a reading that lands after the switch went off, or after its strokes changed, is dropped on arrival. Answers already given in assistant or node chats keep what they quoted. Account export includes the setting and the space's readings.

**Reading.** `hub_list_drawings` and `hub_get_drawing` (plan's [Search and agents](stylus-drawing-feature-plan.md#search-and-agents)), plus ink in Hub search through its target (a page with ink is found as that page). The text view lists the target's typed text with marks shown where they sit ("circled: revenue"), handwriting transcribed when the setting is on (cached per stroke group, marked uncertain), and ink counts. Pictures for transcription and snapshots are made on the server: the ink layer's geometry is plain JavaScript, so hub-api builds an SVG of the strokes and rasterises it with a WASM rasteriser (for example `@resvg/resvg-wasm`), which also runs in the desktop and CLI API. No client has to be open.

As built (W7, `apps/hub-api/src/drawings/read.ts`, `view.ts`, `transcribe.ts`, `raster.ts`, `consent.ts`; `assistant/tools/drawings.ts`):

- **Tools.** `hub_list_drawings` (`kind`, `query`): what has ink, newest first, with stroke counts, refs and paths. `hub_get_drawing` (`kind` page, task, project, meeting, diagram, file or whiteboard, `id`, `page` for one page of a file, `handwriting: false` to skip reading it, `picture: true` for a PNG of the ink as an image part, holding marks on typed text and only the handwriting and freehand highlighting that may be read; what is left out is said; 60 pictures an hour per account; `ensemble_act` drops `picture`, so none is made for it). Both are read-only, behind the `drawings` module, in the `drawings` group of `ensemble_act`. A target is resolved by `findTarget`, as the routes resolve it; a single shared item reaches its own ink only, and a public link none.
- **Text view.** Pages, projects and meeting notes: their typed text line by line (`pageLines`, by `blockId`; a divider, picture or page link gets a line of its own, and every id met counts as present), each mark under its words as `[ink] circled: “revenue”` (`underlined`, `struck through`, `highlighted`, else `marked`; a loop or line from `strokeShape`, under or through from its height in the anchor box, above the words `marked`), and handwriting under the block it was written by, each block's ink once after its last line; writing spaces show as `[writing space]`. Diagrams: blocks with the ink in each, lines as “A” → “B”, ink on the canvas. Files: ink page by page, and the file-changed notice. Whiteboards: text, boxes with their labels, arrows as “A” → “B” from their bindings, frames, pictures, and pen strokes. Ink whose words or block are gone is listed as lost, with any reading it has. A view is cut at 60,000 characters.
- **Handwriting.** Pen strokes that are not marks (no highlighter, no `text` anchor) are grouped per anchor and writer, by boxes within most of a stroke's height (at least 12 units), at most 300 strokes a group. A group whose box passes 4,000 units a side is a drawing and never sent. Pictures are drawn in one worker thread (`drawings/raster-worker.ts`: a 512 MB heap cap, one picture at a time, ended after 4 s on a picture (counted from when it has loaded resvg; a new worker gets 15 s to load), after 40 pictures, or after 20 s idle, which frees its WebAssembly memory; at most 16 pictures wait for it, each at most 15 s, after which the reading says the server is busy and to ask again), so they never block the API: the worker builds the SVG stroke by stroke as `inkToSvg` would and stops past 4 MB, then rasterises it with `@resvg/resvg-wasm` (at most 2,048 px a side and 2.5 MP, near-black on white; more than 1,000 strokes or 50,000 points is refused before the worker is asked, and a zoom below 0.05 before resvg runs). Before a group is drawn the reading checks its budget, that a model which reads pictures is set and can run now (the agent is not paused, and an AI plan's model has a computer on), both hourly limits, and its drawing time (8 s a view); a group is then read with skill learning's model order (the Automations tier of skill learning, then the lower tiers, then the included model; AI-plan tiers through a one-off turn with none of the person's own MCP servers or tools (`others`), skipped on a computer too old to take pictures), 8 pictures a call. A reading is cached in `drawing_transcriptions`, keyed by the SHA-256 of the group's element ids, versions and nonces; a write that changes or erases one of its strokes drops it at once (`element_ids`, in `writeElements`), so erased handwriting is not found by search; it is always shown as `read as (uncertain)`. One view reads at most 24 new groups across all its pages, and one account and one space 240 groups an hour each (in-process limiter), charged only for groups sent and given back when no model reads them; the rest say "not read yet". The lost-ink sweep drops the readings of what it sweeps, and keeps each swept stroke's writer (`created_by`, from `updated_by` on an older row), so a stroke restored afterwards is still its writer's for reading, never the restorer's. The AI activity log keeps a picture as a short note and a reading's length only (`logOutput: false`), never the strokes or the words. `recordContent`, `ensemble_read` and search use readings already made and never call a model.
- **Search.** With `drawings` on, `rankedSearch` finds a page (a task's page as its task, on the board only), project, meeting note, diagram or file by the text of its ink (handwriting readings of pages not archived, shown in snippets as "handwriting, read by AI"; whiteboard text), joined to the record's own text; whiteboards are the `whiteboard` kind (`ensemble://whiteboard/<id>`, `/whiteboard/<id>`), readable by that handle in `ensemble_context` and as `ensemble_read` kind `whiteboard`, with the module on.

**Writing like the person.** The agent never emits raw point lists. It emits an **ink spec**: a short JSON list of what to draw and where, with no coordinates that need a browser layout.

```json
{ "items": [
  { "kind": "write", "text": "Q3 goals", "size": "heading", "at": { "after": "<blockId>" } },
  { "kind": "mark", "type": "circle", "target": { "block": "<blockId>", "quote": "revenue" } },
  { "kind": "edge", "from": "<nodeId>", "to": "<nodeId>", "style": "hand" }
] }
```

- `mark` becomes one freedraw element with a `text` anchor; its shape is drawn in a unit box and fitted to the words on screen, so the server needs no layout.
- `write` becomes a writing space after the named block (a page edit) plus freedraw glyph strokes anchored to it (ink writes). The two writes are one agent change with one id: the page edit is recorded as an undoable edit the way `hub_edit_page` already is, each element carries `customData.ensemble.change`, and Undo of the change reverts the page edit and deletes the elements carrying that id.
- In diagrams the agent writes the block-diagram DSL it already writes, styled from the profile: blocks and real edges (an `edge` is a DSL edge drawn in a hand style, so it stays connected when blocks move), with handwritten labels and notes as node-anchored ink.
- The spec has a schema with limits in `@ensemble/drawing` (W8): a capped number of items, capped text per item, ids that must exist on the target. A spec that fails it is refused whole.
- `renderInkSpec(spec, profile)` in `@ensemble/drawing` produces the elements; they pass `validateElement`, are marked `by: "agent"`, and appear only after the person confirms.

**The style profile**, one per account (personal even in a shared space), only with the setting on:

- Pen habits: widths, colours, highlighter colour, pressure range, slant, writing size, line spacing, margins.
- Diagram habits: shapes and colours used, edge styles, layout direction, label style (typed or handwritten).
- **Handwriting glyphs:** stroke samples of the person's own letters and common words. The quickest source is an optional **Teach my handwriting** page: the person writes a short given text in boxes, so every glyph is known without guessing. The background job adds word samples from their notes when the transcription is confident.
- Without glyphs, `write` falls back to typed text: an ordinary paragraph on a page, a typed label on a diagram. The ink layer draws only freedraw, and the page schema has no font mark, so there is no hand-drawn font on pages.

**When learning runs**, modelled on skill mining (`apps/hub-api/src/jobs/skill-mining.ts`):

- At most once a week per account, and only when there is enough new material since the last build (new handwritten strokes, new or changed pages with ink, diagrams with ink; thresholds as constants in one place, tuned on real data).
- A day's notice before it runs and a **Learn now** action when the thresholds are met.
- Arithmetic (widths, colours, slant, spacing) runs in hub-api with no model.
- Every transcription, for reading and for learning, uses the same model order as skill learning: the person's chosen Automations tier, then the lower tiers, then the model included with Ensemble.
- Incremental: only pages changed since the profile's recorded `seq` values are read.
- The profile is versioned, exportable, and deletable; deleting it leaves the drawings.

## Ink layer API

Engine A lives in `apps/hub-web/components/ink/`. A host composes it around its own content; the layer has no camera.

```tsx
<InkLayer.Root mode={mode} onModeChange={setMode}>   {/* one per screen: tools, undo, selection */}
  <InkLayer.ToolRow />                               {/* floats at the top edge; nothing until a pen is seen or mode is "draw" */}
  <InkLayer.Surface>                                 {/* wraps the host content; takes input in the capture phase */}
    …host content…
      <InkLayer.Frame id={drawingPageId} elements={elements} onChange={write} anchorFor={…} frameFor={…} />
  </InkLayer.Surface>
</InkLayer.Root>
```

**Root.** `mode` is `pen` (default: a pen draws, mouse and touch belong to the host), `draw` (the host's Draw control: a mouse draws too, and a finger until a pen is seen), or `off` (read only). Uncontrolled with `defaultMode`, or controlled with `mode` and `onModeChange`; Escape and the row's Done ask for `pen`. `shortcuts` (default on): ⌘Z / Ctrl+Z, ⇧⌘Z / Ctrl+Y, Delete, Escape, and arrow nudges act only when focus is in the surface, the tool row, or the selection bar, or nowhere in particular; a host that routes its own keys (a diagram) turns them off and calls `useInk().undo`. The Hub's global undo (⌘Z in `components/shell/topbar.tsx`) leaves the key alone when focus is in the ink layer's controls (the tool row and selection bar, `[data-ink-chrome]` in `editingText`, `lib/undo-ui.ts`) and when another handler already took it; a host's own button inside the ink surface keeps the app's undo. With focus nowhere in particular, ⌘Z is ink's only when ink was the last thing used: an ink gesture (a stroke, an erase, a lasso, a move) or a press in its controls claims it (`claimBodyUndo`), every other pointer-down lets go (a press the layer passes to the host included), and the claim holds only while ink has a step that way (⌘Z needs one to undo, ⇧⌘Z and Ctrl+Y one to redo); otherwise the Hub's undo runs. A pen stroke never moves focus, so this is the usual case after writing. The remembered pen and tool choices are read after mount, so server HTML hydrates unchanged.

**Frame**, one per drawing page:

| Prop | Meaning |
| --- | --- |
| `id`, `elements`, `onChange(changed, { input })` | The page's elements from the sync layer (`snapshot.elements` once loaded), merged by Excalidraw's rule, and the person's changes back: whole elements with `version + 1` and a new `versionNonce`, deletions as `isDeleted: true`, one call per gesture, `input` `pen` or `pointer` for `lastInput` |
| `size` | A fixed-size frame (PDF points, image pixels, slide units): frame units stretch over the parent, and only pointers over it draw there. Without it one frame unit is one CSS pixel of the parent and ink may go anywhere |
| `screenWidth` | The pen's width is chosen in screen pixels at pen-down and stored in frame units (the host's `widthScale`, frame units per screen pixel there), so a bounded frame whose units are not CSS pixels (a PDF page in points, a 4,000 px photo, a slide) draws as thick as a page whatever the file's resolution or the viewer's zoom. Off by default; file pages set it |
| `scheme` | `app` (default; `auto` is the same) follows the Hub's theme; `light` or `dark` for content that keeps its own colours whatever the theme (PDF pages, pictures, slides stay `light`). The tool row's swatches show in the scheme of the frame last drawn, erased, or selected on (`activeFrame`), or the one every frame on screen shares, so black stays black over a PDF in a dark app |
| `toFrame`, `area` | Optional: client pixels to frame units (default: the inverse of the frame's screen transform, which covers CSS transforms such as React Flow's viewport), and where an unbounded frame takes ink (default: its nearest ancestor with a size). The smallest frame under the pointer wins |
| `anchorFor(stroke)` | Called with a finished or moved stroke's centre line (`bounds`, `points`, `highlighter`, and `shape`: `loop`, `line`, or `other` from `strokeShape`, frame units). Returns an `Anchor` from `@ensemble/drawing`, or null for free ink. A page calls `classifyStroke(stroke, wordBoxes)` and returns a `text` anchor for marks, else `{ kind: "block", id: blockAnchorFor(box, blocks) }`; a diagram returns a node anchor from `nodeAnchorFor` |
| `frameFor(anchor, element)` | Where the anchor is now, as an `AnchorFrame`: a block's top-left and the column width now, a node's box, or the box a mark's words are in now (their union box when they span as many lines as when drawn, otherwise the first line's). The layer places and scales the ink from it (`placeStroke`: block ink scales evenly with the column over `customData.ensemble.w`, node ink with the node, a mark stretches to its words while a loop keeps its proportions). `"hidden"` when the anchor exists but is out of sight (a closed toggle): not drawn and not lost. Null when the block, node, or words are gone (after the host has looked in the neighbouring blocks for a split or joined paragraph): the ink is hidden and listed as lost. Called once per stroke after each relayout, so hosts read block positions once per pass. A host with no margin returns a frame that keeps margin ink at the column's edge |
| `layoutKey` | Any change re-reads anchors, like `relayout(id)` from `useInk()` |

The parent of a frame is positioned; the frame draws two SVGs into it, the finished strokes and, on its own compositing layer, the stroke in progress and the lasso and eraser guides. The ToolRow floats over the top of the host's scroller (`--ink-dock-top` moves it); while it shows, the host gives that scroller `scroll-padding-top` of about 64 px so keyboard focus is never hidden under it.

**Renderer on its own.** `InkOverlay` draws freedraw elements through an SVG `transform` with no Root, context, or measuring (`inProgress` draws them without a finished end; `color` overrides the shown colour). The whiteboard (W6) uses it inside Excalidraw's scroll and zoom for other people's strokes in progress.

**Hooks.** `useInk()` gives the tool state (`mode`, `tool`, `styles`, `penSeen`, `fingerDraws`, `canUndo`, `canRedo`, `selection`, `activeFrame`, `frameCount`) and actions (`setMode`, `setTool`, `setStyle`, `setFingerDraws`, `undo`, `redo`, `deleteSelection`, `recolourSelection`, `restyleSelection`, `clearSelection`, `relayout`, `releaseLost`, `deleteElements`). An `onChange` from undo or redo carries `source: "undo" | "redo"` in its meta (a host can say where a change out of view went). `useInkBusy()` is true while a stroke, erase, lasso or move runs, for a host that changes its layout for the ink (file annotation waits for it before making room for the tool row). `useLostInk(frameId)` lists hidden ink for "N marks lost their place"; `releaseLost` is Show (free ink at `at`), `deleteElements` is Delete. `useSelectedStrokes()` gives the lasso's strokes. `replace`, `reset`, and `drop` take the sync layer's callbacks:

```tsx
const frameId = canvasKey(target, pageIndex); // stable before the first stroke, unlike the drawing page id
const { replace, reset, drop } = useInk();
const { sync, snapshot } = useDrawingSync(kind, id, {
  onRemote: (elements) => replace(frameId, elements), // by id, whatever the version: a refused edit reverts
  onReset: (elements) => reset(frameId, elements),
  onRefused: (refusals) => drop(frameId, refusals.map((refusal) => refusal.id)), // never stored: off the canvas
});
<InkLayer.Frame id={frameId} elements={snapshot.loaded ? snapshot.elements : []} onChange={(changed) => sync?.update(changed)} … />
```

The contract a host keeps (W3 first):

- **A stable frame id**: `canvasKey(target, pageIndex)` (`lib/draw/sync.ts`), never the drawing page id, which exists only after the first stroke is saved. Re-keying a frame forgets its undo history, so undo of earlier strokes would write nothing.
- **`onChange` → `sync.update` at once**, in the same call, never batched: `replace` assumes the sync store already holds every local edit.
- **`onRefused` → `drop(frameId, ids)`**: an element that was never stored leaves the canvas and undo. A refused edit of a stored element comes back through `onRemote` as the stored copy.
- **Both inputs wired**: the `elements` prop merges by version, so a revert to an older copy arrives only through `replace`.
- **`onTap` routes links as well as mentions** on a page: `a.click()` inside a contenteditable editor does not follow the link, so the default tap does nothing there.
- A stroke the sync layer drops while it is written (a local refusal inside `onChange`) leaves the screen at once, live copy included.
- A host callback (`anchorFor`, `frameFor`, `onChange`) that throws is logged and never stops the pen: the stroke stays as free ink (`anchorFor`), is hidden as `"hidden"`, not listed as lost (`frameFor`), or stays on the canvas and in undo (`onChange`).

**Surface.** `onTap(target)` receives a pen tap on a link, button, form control, or mention (default `defaultInkTap`: focus for a text field, a click otherwise); a page routes mentions to its own handler, since ProseMirror opens them from mouse events, not from a click.

**Hosts.**

| Host | Frame | Anchors |
| --- | --- | --- |
| Pages (W3) | One unbounded frame in the editor column; the Surface wraps the editor's scroller, the ToolRow sits at its top | `text` marks through `classifyStroke`, other ink through `blockAnchorFor`; `frameFor` gives the words' box or the block's top-left with the column width. `relayout` on every document change and column resize |
| Diagrams (W4) | One unbounded frame in `ViewportPortal` (frame units are flow units); the Surface wraps the React Flow canvas so a pen is taken before React Flow pans or drags | `nodeAnchorFor` when the stroke's box sits inside a node; `frameFor` gives the node's box. `layoutKey` includes the nodes and the viewport |
| Files (W5) | One bounded frame per rendered page or slide with `size` and `scheme="light"` (`components/files/annotate.tsx`), mounted while the page is near the screen; mode `pen` (a pen draws at once), `draw` while Annotate is pressed, `off` for view-only access | None |

**Input.** The first `pointerType === "pen"` contact marks a pen as seen for the browser session (`sessionStorage`). A pen draws in `pen` and `draw` mode; its eraser end erases; hover never draws. Once a pen is seen a finger never draws unless the person turns on Draw with finger (a row control shown only after a pen). A pen tap that moves at most 6 px within 350 ms on a link, button, form control, label, mention, or `[data-ink-tap]` goes to `onTap`; anywhere else it is a dot. While the layer owns a gesture, and for 300 ms after a pen stroke, touches on the surface are cancelled and stopped before host handlers (React Flow's d3-zoom), and touches anywhere on the page are cancelled while a stroke runs, so neither the Pencil nor a palm scrolls the content under the pen; iPad Safari sends `pointerdown` before `touchstart`. Touches the layer did not take pass untouched, so a Pencil tap on a host's button outside every frame still clicks. Pencil touches (`touchType: "stylus"`) pass during that cooldown when no gesture runs, so a tap on a host control right after writing lands. `touchend` and `touchcancel` are never stopped, so a host may see an end without a start (d3-zoom and d3-drag ignore those). A gesture always ends: on its pointer-up or cancel, when its capture is lost (the surface's own, not a child's), on a window-level up or cancel, on a move with no buttons pressed, when any pointer-down comes with its own id again (a pen that kept its id after a lost lift), when a new pen or mouse pointer or a new first finger goes down, and when the window loses focus or the page is hidden; a cancel keeps the ink drawn so far without adding the cancel's position. The browser's click after a stroke is swallowed (the next pointer click, not a keyboard one), and so is a pen's press-and-hold context menu. Each gesture keeps the client-to-frame mapping it had at pen-down, so content shifting under the pen moves the whole stroke instead of kinking it.

**Rendering.** Excalidraw 0.18.1's freedraw path: `perfect-freehand@1.2.0`, size `strokeWidth × 4.25`, thinning 0.6, smoothing 0.5, streamline 0.5, ease-out sine, `last` from `lastCommittedPoint`, two-decimal quadratic path; `stroke.test.ts` compares the output byte for byte with Excalidraw's own function. The layer writes `simulatePressure` when the pointer is not a pen or its first pressure is exactly 0.5, `lastCommittedPoint: null`, points to 0.01 and pressures to 0.001. The stroke in progress is drawn outside React at one animation frame per batch of coalesced (and predicted) pointer events. Past 300 strokes a frame draws the viewport first, then the screen around it, in batches as each slice of path work finishes, and makes paths ahead of scrolling in idle time; the live layer is promoted only on the frame being drawn on. Stroke paths are kept in one cache for all frames, at least 3,000 and always 1.5 times the strokes the mounted frames draw now, so a dense view (a zoomed-out diagram, several file pages) never evicts paths it is drawing; paths made ahead of scrolling never push out a drawn one, and a frame that unmounts gives its room back. On a dark page pens use Excalidraw's dark-theme colours (the `invert(93%) hue-rotate(180deg)` filter, computed per stroke); highlighters keep their colour, because inverted a light highlight turns dark and vanishes.

**Tools.** Pen widths are `strokeWidth` 0.3, 0.5, 0.9 (Excalidraw's own 1, 2, 4 draw 6 to 24 px lines), highlighter 2.5 and 4 at opacity 40 with constant pressure and `role: "highlighter"`. The eraser takes whole strokes within 10 screen pixels. The lasso selects strokes with at least half their points inside; the selection moves by drag or arrow keys (Shift for 10; held keys write one move), and with a selection the tool row's colours and widths restyle it, so one palette is on screen (a selection of pens and highlighters shows the pen palette and restyles only the pens); the selection bar holds Delete. Moving or re-anchoring scales a stroke's width with its points (`rescaleStroke`). Undo and redo cover the person's own edits on this screen (200 steps): each step keeps only the fields it changed (a move's position, points, size, and anchor; a colour or width; drawn or erased), and undo applies the old values to the element as it is now, as a new version, so a collaborator's other changes stay and ink someone else erased stays erased. A change whose fields already have the values it would set is skipped, and a step that would change nothing visible (I recoloured a stroke they then erased) is passed over and forgotten, so redo can never bring back their erase. The tool row is one Tab stop with arrow keys between its controls; tool, colour, and width are radio groups. Colour and width choices persist in `localStorage`.

**Stroke geometry** is plain JavaScript in `packages/drawing/src/stroke.ts` (`@ensemble/drawing`), shared with hub-api: `strokeSvgPath`, `strokeOptions`, `strokeTransform`, `placeStroke`, `framePoints`, `frameBounds`, `rescaleStroke`, `strokeShape(points)`, `classifyStroke(stroke, words)` (`mark` with `loop`, `line`, or `highlight` and the word indices, or `ink`), `markFit`, and `inkToSvg(elements, options)` (an SVG document of the strokes, placed at `at` when there is no layout, for server pictures and exports). The element types, anchors, `anchorElement`, `freeElement`, ordering, and merge are the package's own.

**Proof.** Unit tests in hub-web's `test` script (`components/ink/*.test.ts(x)`) and the package's (`packages/drawing/src/stroke.test.ts`). `e2e/draw-pen.mjs` drives the development harness at `/dev/ink` (a page with text marks and block ink, a pan-and-zoom diagram, and two document pages; `app/dev/ink`, answered with 404 in production builds and open without an account in development) with synthesised pen and touch input through the DevTools protocol. `e2e/ink-budget.mjs` measures the stroke budget. Annotation (W5) has its own harness, `/dev/annotate` (sample PDF, picture, and deck made in the browser, with the real drawing client), driven by `e2e/annotate-pen.mjs`, which answers the drawing routes from its own store with `page.route`.

**Stroke budget.** `e2e/ink-budget.mjs` on a production build that keeps the harness (`ENSEMBLE_INK_HARNESS=1`; normal builds answer `/dev/ink` with 404), headless Chromium, at full speed and with the CPU slowed 4×. Seeded handwriting: word-sized strokes of 90 to 150 points with real pressure (what a 240 Hz Pencil gives through coalesced events), 12 to a line. First paint is two frames after the strokes render; long frames are the browser's Long Animation Frames over 50 ms; memory is the JavaScript heap above an empty harness page after a forced garbage collection:

| Strokes | First paint | Pen-up to finished stroke | Scrolling: 95th percentile frame, long frames | Memory | Stored JSON |
| --- | --- | --- | --- | --- | --- |
| 500 | 87 ms / 180 ms | 43 ms / 68 ms | 17 ms, none / 17 ms, 1 of 79 ms | 21 MB | 1.5 MB |
| 1,000 | 91 ms / 239 ms | 43 ms / 111 ms | 17 ms, none / 67 ms, 5 up to 100 ms | 54 MB | 2.9 MB |
| 2,000 | 152 ms / 311 ms | 46 ms / 83 ms | 33 ms, 1 of 66 ms / 33 ms, 1 of 65 ms | 114 MB | 5.9 MB |
| 4,000 | 142 ms / 381 ms | 43 ms / 93 ms | 50 ms, 3 up to 74 ms / 33 ms, 2 up to 64 ms | 161 MB | 11.8 MB |
| 8,000 | 278 ms / 726 ms | 73 ms / 197 ms | 50 ms, 4 up to 91 ms / 67 ms, 10 up to 87 ms | 150 MB | 23.5 MB |

While a stroke is drawn, frames stay at 16.7 ms at every size and speed; the one long frame a drawing window shows is the first pen touch of a session mounting the tool row. Memory levels off because at most 3,000 stroke paths are kept. What grows without bound is the stored JSON (about 3 KB a stroke): 2,000 strokes are 6 MB to load and 4,000 are 12 MB. `INK_PAGE_BUDGET` in `packages/drawing/src/limits.ts` is 2,000 (two to four handwritten pages), so new strokes are refused past 4,000 (`INK_PAGE_LIMIT`); the owner's iPad run confirms or moves it. A whiteboard page, drawn by Excalidraw, keeps its own limit, `WHITEBOARD_PAGE_LIMIT`, set to 4,000 by W6's whiteboard stroke budget ([plan](stylus-drawing-feature-plan.md), "Whiteboard stroke budget"). Headless Chromium is not WebKit: the iPad run is the proof.

## Data model and routes

The plan's tables stay, with these changes:

- `drawing_documents` has `target_kind` (`page`, `project`, `meeting`, `diagram`, `file`, `whiteboard`) and `target_id` (the TaskPage, Project, MeetingSession, BlockDiagram, or Document id), unique per space for every kind but `whiteboard`, whose `target_id` is null: the document is the whiteboard and its own id is the whiteboard id. They replace the plan's `surface` and `source_file_id` columns. `source_sha256` stays for files.
- A `page`, `project`, `meeting`, `diagram`, or `whiteboard` document has one drawing page. A `file` document has one drawing page per source page or slide, with its size.
- `drawing_elements` adds `anchor_lost_at` (D1, sweeping lost ink).
- `drawing_elements`, `drawing_blobs`, the element write, catch-up, tombstones, the outbox, and the security rules are otherwise as the plan says.
- `drawing_transcriptions` (W7): one reading per stroke group of a page (`group_key`, `author_id`, `element_ids`, `strokes`, `text`, `uncertain`), with `user_id` the space; `users.handwriting_ai_at` holds the consent, and `drawing_elements.created_by` whose handwriting each element is (D6).
- Later: `drawing_style_profiles` (D6).

Routes carry the target's kind and id in the path, because a single-item share can only bind a route whose path parameter is the shared item's id (`shareDecision` in `sharing/policy.ts`):

| Route | Does |
| --- | --- |
| `GET /api/drawings/:kind/:id` | The target's drawing document and pages (no elements), or none yet. `:kind` is one of the literal segments `page`, `task`, `project`, `meeting`, `diagram`, `file`, `whiteboard`, so each is its own route pattern in `SHARE_RULES` and the inventories. `task/:id` resolves a task's page by task id, so a task share reaches the ink on its page |
| `POST /api/drawings/:kind/:id` | Find or create the document (a `file` with its page count and page sizes) |
| `GET /api/drawings/:kind/:id/pages/:pageId` and `…/elements?since=` | Page read and catch-up. The page must belong to that target's document |
| `POST /api/drawings/:kind/:id/pages/:pageId/elements` | The element write |
| `GET` / `POST /api/whiteboards`, `GET` / `PATCH /api/whiteboards/:id` | List, create, rename, archive and restore whiteboards, set the shared background (W6) |
| `PUT` / `GET /api/whiteboards/:id/files/:fileId`, `PUT` / `GET /api/whiteboards/:id/thumbnail` | A whiteboard's inserted pictures and its list thumbnail, as drawing blobs (W6) |
| `POST /api/whiteboards/:id/watch`, `…/pointer`, `…/live` | A screen on the board and its place, cursors, strokes in progress (W6, D4) |

## Access and lifecycle

- **Who sees and writes ink** is decided by its target: anyone who can read the target can read its ink, and anyone who can edit it can write its ink. Drawing routes resolve the target and apply its rule; W1 classes them in `policy.ts` the same way as the target's own routes.
- **Single-item shares**, as the share code allows today (`SHARE_KINDS` in `sharing/context.ts`): a `page` share reaches its page's ink, a `task` share its task page's ink through `task/:id`, a `diagram` share its diagram's ink, a `meeting` share reads its meeting's ink (meeting shares are view-only). Projects and files have no single-item share, so their ink follows space membership. A task-board share reaches ink only where it can open the task page today. W1 adds the `SHARE_RULES` rows that mirror the target's existing rows one for one, with tests.
- **Notices.** `drawing.changed` carries `about: { kind, id }` naming the target, plus `taskId` when the target is a task's page, and `shareSees` (`lib/sse.ts`) gains a `drawing.changed` case like the existing `page` event's, so single-item shares receive it and nobody else does.
- **Public links** (`PUBLIC_KINDS`: page, task, diagram, meeting) show the target's ink read-only, through the public read path, once the private surface works (W3 for pages, tasks, and meetings; W4 for diagrams).
- **Trash:** a trashed target hides its ink with it; restoring brings it back; purging deletes it.
- **Duplicate and templates:** duplicating a page or diagram copies its ink to the copy, and so do saving a page as a template and creating a page from one (`POST /api/pages/:id/template`, `POST /api/page-templates/:id/create`).
- **Module off:** ink is not drawn and the routes return 404; nothing is deleted. A pending outbox write that gets that 404 stays in the outbox and the page says "Drawing is turned off in this space" instead of "Couldn't save".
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
| Search and agents: a `drawing` search kind with `/draw/<pageId>` refs, `drawing_pages.search_text` only, and no server renderer (a client makes snapshots) | Ink is found as its target, whiteboards are the `whiteboard` kind; handwriting readings are searchable; pictures are made on the server (D6, W7) |
| Stroke budget measured on Excalidraw in milestone 0 | Measured on the ink layer by W2 (synthesised pages in Chromium, then the owner's iPad), and separately for the whiteboard by W6 |
| Event names `drawing.elements` / `drawing.page` | One content-free `drawing.changed` notice, plus `drawing.pointer` and `drawing.live` frames for whiteboards |
| `customData.ensemble.attachedTo` in Format X | `attached: true`, as the plan's own attachment rule chose |
| Tables: `surface` and `source_file_id`; routes `GET /api/drawings?surface=`, `POST /api/drawings { surface, title }`, and every `/api/drawings/pages/:pageId/…` route | `target_kind` / `target_id` and routes keyed by target ([Data model and routes](#data-model-and-routes)) |
| Notices: `about: { kind: "drawing", id: documentId }` and `ownerOnly: true` | `about` names the target, with the share cases above |
| Collaboration: eight live cursors drawn, the rest as avatars | 5 live editors, enforced by the server (D4) |
| Notes page budget: "Continue on a new page" | A page with ink cannot split. Near the budget the page says it is getting heavy; past twice the budget new strokes are refused and erasing still works. The number is `INK_PAGE_BUDGET` in `@ensemble/drawing`, set from W2's measurement |
| Milestones 0 to 6 | The work split below |

## Rollout

Everything merges to `main` and goes live on production in steps. The `drawings` optional module is the switch: it is on for the owner's own spaces first, each surface is checked on screen (and on an iPad where the pen matters), then it is turned on for everyone (see Launch above). The `testing` and `testing-live` branches, the desktop app, and CLI releases are not part of this work; they are updated later in bulk.

## Work split

Each session opens its own pull requests to `main` with screenshots of every changed screen; the orchestrator reviews, merges, and turns surfaces on. Sessions own the files listed. A few files are shared by several sessions: both route inventories, `policy.ts`, `app.ts`, `modules.ts`, `lib/sse.ts` (W1's notice case, W6's watch filter), the record write routes (W1's trash and duplicate hooks, W3's normaliser on pages, projects, meetings; W4 on diagrams), `packages/drawing` (W1 owns it; W2 adds `stroke.ts` and `inkToSvg`, W8 adds the ink spec), the hub-web `test` script, and `pnpm-lock.yaml`. Edit them additively, rebase on `main` before asking for review, and the orchestrator merges in order.

| Step | Owns | Needs | Done when |
| --- | --- | --- | --- |
| **W1 Drawing core** | `packages/drawing` (types, `validateElement`, merge, anchors), hub-api drawing tables, routes, events, the `drawings` module, the drawing routes' classes in `policy.ts`, access through targets, trash/purge/duplicate hooks, export and deletion, `apps/hub-web/lib/api-draw.ts`, `apps/hub-web/lib/draw/` (outbox, sync) | nothing | Package tests cover merge, validation, and anchors. Route tests cover access from another space, a single-item share, export, deletion, trash, and catch-up. Two clients on one target converge. Migration runs on Postgres and PGlite |
| **W2 Ink engine** | `apps/hub-web/components/ink/`, `packages/drawing/src/stroke.ts` (stroke outline, `inkToSvg` for server pictures and exports, `classifyStroke`) | W1's package types | Strokes match Excalidraw's look. Pen detection, palm rejection, pen hover, pen taps, pressure, highlighter, eraser, lasso, undo, and redo work in a harness and in `e2e/draw-pen.mjs`. No stylus chrome before a pen is seen. The stroke budget is a measured number. The owner confirms writing, palm rejection, and finger scrolling on an iPad before W3 to W5 turn on |
| **W3 Pages ink** | `components/editor/`, `components/pages/`, project and meeting editor hosts, the page schema (`blockId`, `space`), the server id normaliser on every page write path, public links' ink for pages, tasks, and meetings, the phone app editor's `blockId`/`space` PR | W1, W2 | A pen writes on a page, a project page, and a meeting note with no mode switch; marks stay on their words at every width and through a paragraph split; a page without ink is unchanged at every width; ids and spaces survive an assistant edit and a phone save; two tabs stay in step; the owner confirms on an iPad |
| **W4 Diagrams ink** | `components/diagrams/`, the server SVG export, public links' ink for diagrams | W1, W2 | A pen draws on `/diagrams` while blocks still drag and connect; ink in a block moves, duplicates, deletes, and scales with it; PNG and SVG exports include ink; the owner confirms on an iPad |
| **W5 Annotation** | `components/files/` | W1, W2 | Annotate works on a PDF, an image, and a `.pptx`; ink stays on its page through zoom and scroll; no Files row is added; the original downloads unchanged |
| **W6 Whiteboard** | the Excalidraw adapter, `app/(hub)/whiteboard/`, the sidebar entry, `/api/whiteboards`, watch / pointer / live frames, the `sseHub` filter, the editor cap | W1 (W2's renderer for the live overlay) | Two or more accounts draw on one whiteboard and see each other's cursors and in-progress strokes; the sixth editor is read-only on the server too; fonts load with no network |
| **W7 AI read** | the reading actions, ink in search, the server raster of `inkToSvg`, transcription cache, the consent setting | W1, W2, W3 | A node asked about a page with ink answers from its typed text and marks, and from its handwriting when the setting is on |
| **W8 Style and write-like-me** | style profile, Teach my handwriting, the weekly job, `renderInkSpec`, generation actions | W3, W4, W7 | "Write this like me" puts editable ink in the person's hand on a page, and "Draw this like me" makes a styled diagram; both can be erased and moved, and one Undo removes the agent's change |
| **A1 iPad app** | `ensemblework/ensemble-app`: `supportsTablet`, landscape, tablet layouts on every screen | nothing | Every screen is usable on an iPad in Expo Go in both orientations |
| **A2 Drawing in the app** | ensemble-app DOM components for page ink, diagram ink, the whiteboard, and annotation | W2 to W6, A1 | The iPad rows of the plan's device matrix pass inside the app with an Apple Pencil |
