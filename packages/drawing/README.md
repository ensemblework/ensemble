# @ensemble/drawing

The stored drawing format shared by the Hub and hub-api: Excalidraw 0.18.1 element JSON (a validated subset), one row per element, merged per element. Pure TypeScript with no dependency on `@excalidraw/excalidraw`, so hub-api, tests and the ink layer never load the editor. Design: [`docs/stylus-drawing-build.md`](../../docs/stylus-drawing-build.md), which wins over [`docs/stylus-drawing-feature-plan.md`](../../docs/stylus-drawing-feature-plan.md) where they differ.

```bash
pnpm --filter @ensemble/drawing test
pnpm --filter @ensemble/drawing typecheck
```

## Elements

`src/types.ts` declares the element shapes Excalidraw 0.18.1 writes for the allowed types: `rectangle`, `ellipse`, `diamond`, `arrow`, `line`, `freedraw`, `text`, `image`, `frame` (`ELEMENT_TYPES`). `DrawingElement` is a live element; `Tombstone` is what a deleted element keeps (`id`, `type`, `version`, `versionNonce`, `index`, `isDeleted: true`); `StoredElement` is either. `DRAWING_TARGET_KINDS` lists what ink is drawn on: `page`, `project`, `meeting`, `diagram`, `file`, `whiteboard` (`TargetKind`).

Ensemble's own fields live in `customData.ensemble` (`EnsembleData`). Every field is optional:

| Field | Meaning |
| --- | --- |
| `anchor` | What the geometry is relative to (below). Absent: free ink in the host's coordinates |
| `at` | `{ x, y }`, the last absolute position, written when ink is drawn or edited and never on layout. Exports, AI views, and Show use it |
| `w` | For a block anchor: the column width when the ink was drawn |
| `role` | `"highlighter"` |
| `by` | `"agent"` for agent-made elements |
| `change` | The agent change that made the element, so Undo of the change deletes it |
| `attached` | `true` on whiteboard ink attached to one text element through a shared group |
| `cutFrom` | On a request only, never stored: the stored stroke the pixel eraser cut this piece from, deleted in the same write. hub-api then gives the piece that stroke's Ensemble marks after checking it is part of it ([build doc](../../docs/stylus-drawing-build.md), "Agent ink is never the person's handwriting") |

Anchors ([build decision D1](../../docs/stylus-drawing-build.md#anchors)):

| Anchor | Geometry is relative to |
| --- | --- |
| `{ kind: "text", block, quote, prefix?, suffix?, start, end, lines, w, h }` | The top-left of the marked words' union box when drawn; `w`, `h` are that box's size and `lines` how many lines it spanned. `start` / `end` are character offsets in the block, `quote` with `prefix` / `suffix` finds the words again |
| `{ kind: "block", id }` | The block's top-left; scales uniformly with the column (`w` above) |
| `{ kind: "node", id, w, h }` | The diagram node's position; `w`, `h` are its size when attached, so resizing it scales the ink |

## Validation

`validateElement(input)` returns `{ ok: true, element }` (a shallow copy) or `{ ok: false, code, reason }`. `reason` is one sentence a person can read. A deleted element comes back as its tombstone whatever else it carried. The rules, with every bound in `src/limits.ts`:

- Only the allowed types; `embeddable`, `iframe`, `magicframe` and unknown types are refused.
- Exactly the fields each type has in 0.18.1 (`ELEMENT_KEYS`): anything else is refused, and so is a missing one, except `customData` and an elbow arrow's `fixedSegments`, `startIsSpecial`, `endIsSpecial`, which 0.18.1 writes on some elements only.
- `id`, group, frame, container and binding ids: up to 100 of `A-Z a-z 0-9 . _ : -`.
- `version` a whole number from 1 to `VERSION_MAX` (a tombstone up to `TOMBSTONE_VERSION_MAX`, so an element stored at the cap can still be deleted); `versionNonce` a 32-bit whole number; `index` null or a well-formed fractional key of up to 1,024 characters (`isIndexKey`), since a malformed one would make every other client's `keyBetween` throw.
- Free text (`text`, `originalText`, a frame's `name`, `link`, a text anchor's `quote`, `prefix`, `suffix`) has no U+0000 and no unpaired surrogate (`isStorableString`): Postgres jsonb refuses both, which would fail a whole batch.
- Coordinates, sizes and points finite and within `COORD_LIMIT`; `angle` within `ANGLE_LIMIT`; colours are hex, a name, or an `rgb()`/`hsl()` form.
- At most `POINTS_MAX` (10,000) points per freedraw, line or arrow; `pressures` absent, empty, or one value from 0 to 1 per point.
- At most `TEXT_MAX` (20,000) characters of `text` and `originalText`.
- `customData` holds only `ensemble` with the fields above, at most 4 KB of UTF-8; a text anchor's `quote` is at most 1,000 characters and `prefix` / `suffix` 64 each, so a full anchor of CJK text still fits.
- `link` is `https:`, `http:`, `mailto:` or a Hub path (`/…`, not `//…`), with no C0 or C1 controls, invisible or bidirectional marks (U+061C included), or surrounding spaces (`isSafeLink`).
- At most `ELEMENT_MAX_BYTES` of UTF-8 JSON per element (`jsonBytes`), measured after every field is checked.
- An image's `fileId` is only checked for its characters here; the server accepts it only when the picture is stored with the drawing.

A refusal repeats only printable ASCII of the input (an odd key or type shows as `?`), and its `id` only when the id is well formed, so a refusal can always be stored and shown.

`validateBatch(elements, { bytes })` checks a write: a list of at most `BATCH_MAX_ELEMENTS` (1,000) and `BATCH_MAX_BYTES` (2 MiB of UTF-8, measured here when `bytes` is not given), throwing `BatchError` (`not_array`, `too_many`, `too_large`) for the batch as a whole. Single elements that fail are reported in `refused: [{ id, code, reason }]` and the rest go on; an id that repeats keeps the copy that wins the merge.

`sanitizeForSave(element)` is what a client runs before an element enters the outbox: it keeps only the stored fields and the known `customData.ensemble` fields, gives an arrow from an older scene without `elbowed` the value `false`, takes direction marks (U+061C, U+200E, U+200F, U+202A to U+202E, U+2066 to U+2069) out of a link and sets a link that is still unsafe (Excalidraw's `about:blank` among them) to `null`, then validates. A refusal there means the element can never be saved. The server does none of this cleaning: it refuses.

Checks that need the store are the server's: the page budget (`INK_PAGE_LIMIT`, twice `INK_PAGE_BUDGET`, live elements, or `WHITEBOARD_PAGE_LIMIT` (4,000, from the whiteboard's own stroke budget) on a whiteboard: `pageLimit(kind)`; new elements are refused past it, edits and erasing still go through), image `fileId`s, and how far one write may move an element's version past the stored one, deletes included, counting from 0 for an id the page does not have (`VERSION_JUMP_MAX`).

## Merge and order

- `wins(incoming, current)`: the higher `version` wins; a tie goes to the lower `versionNonce`; the same version and nonce is the same edit and does not win. The server's conditional upsert uses the same rule.
- `reconcile(local, remote, { keepLocal })` applies remote copies that win and returns `{ elements, applied }`, elements in z-order. `keepLocal(id)` protects an element the person is in the middle of changing.
- `dedupeById`, `toTombstone`, `isTombstone`, `liveElements`.
- `compareIndex` compares fractional keys byte by byte, the way Excalidraw does (`a0` sorts after `Zz`), with null last. `orderElements` sorts by `index`, then `id`. `keyBetween(before, after)` and `keysBetween` make new keys with `fractional-indexing` 3.2.0, the version Excalidraw 0.18.1 uses; ink placed on top is `keyBetween(lastIndex, null)`.

## Anchors

- `placeElement(element, frameFor)` gives where to draw an element and the scale for its points, with `state` `free`, `anchored`, or `lost`. `frameFor` returns where the anchor is now (a block's top-left and the column width, a node's box, or the box the host found the marked words in), or nothing when it is gone. Block ink scales with the column, node ink with the node, and a text mark stretches to the words' box (a host that wants a circle to keep its proportions uses the smaller scale). Lost ink keeps its anchor and is hidden by the host; its placement is its last position (`at`) for exports and Show.
- `anchorElement(element, anchor, frame, absolute)` and `freeElement(element, absolute?)` convert between free and anchored ink (`freeElement` is Show on a lost mark). Neither bumps the version; use `touch`.
- `blockAnchorFor(box, blocks)`: the block that ink which is not a text mark anchors to (most vertical overlap, else the nearest block at that height, ink below the last block to the last block). `nodeAnchorFor(box, nodes)`: the smallest node that holds the whole stroke, or null for free ink. `elementBox(element)` is the box of a stroke's points or a shape. `anchorBlock` and `anchorIds` name the block or node an element depends on, for the server's lost-ink sweep.

## Making elements

`newFreedraw({ points, pressures?, … })` makes a stroke with Excalidraw's defaults (no `pressures` means `simulatePressure`); its width and height are its points' box. `touch(element, changes)` is an edit: the version rises by one with a new nonce, as Excalidraw's `mutateElement` does. An edit of anchored ink also writes its new absolute position into `customData.ensemble.at`. `randomId()` and `randomInteger()` match Excalidraw's id alphabet and nonce range.

## Files and text

`toExcalidrawFile(elements, { settings, files, frameFor })` builds an `.excalidraw` file (`type: "excalidraw"`, `version: 2`, `source: "https://app.ensemblework.com"`) of the live elements in z-order, anchored ink moved to absolute coordinates without its anchor (so reading the file back does not offset it again; `at` stays). `pageText(elements)` is a page's typed text in reading order, for search.

## Strokes

`src/stroke.ts` is the freedraw geometry the ink layer (`apps/hub-web/components/ink`), the server's pictures and exports share ([Ink layer API](../../docs/stylus-drawing-build.md#ink-layer-api)):

- `strokeSvgPath(element)`: the outline as SVG path data, byte for byte what Excalidraw 0.18.1's `getFreeDrawSvgPath` makes (`perfect-freehand` 1.2.0, size `strokeWidth × 4.25`, thinning 0.6, smoothing 0.5, streamline 0.5, ease-out sine, `last` from `lastCommittedPoint`, coordinates cut to two decimals). `strokeOptions`, `strokeOutline` and `svgPathFromOutline` are its parts; `strokeTransform(element, place)` moves, scales and rotates it as Excalidraw's SVG export does.
- `placeStroke(element, frameFor)`: `placeElement` for strokes; a text mark that is a closed loop keeps its proportions (the smaller scale, centred in the words' box). `framePoints`, `frameBounds`, and `rescaleStroke` work in the placed coordinates.
- `strokeShape(points)`: `loop`, `line`, or `other`, without looking at words. `classifyStroke(stroke, words)`: a `mark` (`loop`, `line`, or `highlight` and the indices of the words it marks) or `ink`, by build decision D1's rule. `markFit(element)`: whether a mark keeps its proportions or stretches.
- `inkToSvg(elements, options)`: an SVG document of the freedraw strokes (`svg`), the paths alone for a picture of something else (`markup`), and their `bounds`. Strokes are placed at their last absolute position (`at`) unless `placement` says otherwise; with `frameFor` anchored ink is placed on its anchor and ink whose anchor is gone is left out. Colours are checked before they reach the markup.
- `inkOnNodes(elements, boxes, theme)`: a diagram's ink for its picture (`renderDiagramSvg`'s `overlay`), on the node boxes as drawn. `darkInk(color)` is Excalidraw's dark-theme colour (`invert(93%) hue-rotate(180deg)`); `inkColor(element, theme)` applies it to pens and leaves highlighters as they are.

## Drawing like the person

Build decision D6 ([Writing like the person](../../docs/stylus-drawing-build.md#d6-ai-reading-drawings-and-drawing-like-the-person)): an agent never writes point lists. It writes an ink spec, and the package draws it in the person's hand from their style profile.

- `validateInkSpec(input, target?)` (`src/spec.ts`) checks a spec: 1 to `INK_SPEC_ITEMS_MAX` (200) items of `write` (`text` up to `INK_SPEC_TEXT_MAX`, 2,000 characters; `size` `body`, `heading` or `small`; `at: { after: blockId }` on a page, `at: { node: nodeId }` on a diagram, `at: { x, y }` within ±`INK_SPEC_COORD_MAX` on a whiteboard), `mark` (`type` `circle`, `underline`, `highlight`, `strike` or `box`; `target: { block, quote }`, the quote up to 500 characters; pages only) and `edge` (`from`, `to`, `style` `hand` or `plain`; diagrams only). With a `target` (`{ kind, ids }`) every id must be on it. Unknown fields, controls, direction marks, text of only spaces, zero-width and filler characters (the Hangul and Mongolian fillers among them) and text Postgres cannot store are refused. It returns `{ ok: true, spec }` (a clean copy) or `{ ok: false, path, reason }` for the first check that failed; nothing of a refused spec is drawn.
- `StyleProfile` (`src/style.ts`): `pen` (colour, width, pressure range, slant in degrees, x-height in pixels, letter, word and line spacing in em, baseline wobble), `highlighter`, `palette`, `diagram` habits, and `glyphs` by character or word in a map with no prototype (`glyphMap`, read with `ownGlyph`). A `Glyph` is strokes in em units (x from its left edge, y from the baseline, up negative, 1 em the x-height) with pressures when a pen gave them, and its body: `left` and `advance`, the ink between the x-height line and the baseline (`glyphBody`), which letters are spaced by. `normaliseGlyph(strokes, { baseline, xHeight })` turns the strokes written in one box into a glyph, simplified and capped at `GLYPH_POINTS_MAX` points; `measureSlant` (and `slantOf`, null when there are too few stems to tell) and `measurePressure` read pen habits from glyphs; `defaultStyleProfile()` is the starting point. `validateStyleProfile(input)` checks a profile as a client sends it (every field; `GLYPH_KEYS_MAX` glyphs, no prototype-named keys; `GLYPH_STROKES_MAX` strokes and `GLYPH_POINTS_MAX` points a glyph, within `GLYPH_X_MAX` by `GLYPH_Y_MIN` to `GLYPH_Y_MAX` em, segments up to `GLYPH_SEGMENT_MAX` and `GLYPH_INK_MAX` em of ink; `STYLE_PROFILE_MAX_BYTES` in all) and returns a clean copy or the reason.
- `renderInkSpec(spec, profile, { seed, change, column?, after?, room?, layout?, now? })` (`src/render-spec.ts`) gives `{ elements, spaces, typed, edges, skipped }`, the same for the same seed. A mark is one freedraw stroke with a `text` anchor, drawn around a nominal box for its quote and fitted to the words on screen by `placeStroke`; `layout.blockText(blockId)` gives the anchor its offsets and context and skips a quote that is not in its block. A `write` is the person's glyph strokes: in new writing spaces on a page (`spaces` lists each space to make: the block it follows, its id, its height in column widths, at most `WRITING_SPACE_MAX`; the strokes carry a `block` anchor to it and the column width), under its block on a diagram (a `node` anchor, the block's size from `layout.nodes`), or free ink at its point on a whiteboard. Its output is bounded whatever the profile: every element passes `validateElement`, a stroke has at most `STROKE_POINTS_MAX` points (`densifyStroke` fills long ones in more sparsely), and a render makes at most `INK_SPEC_ELEMENTS_MAX` elements (fewer with `room`; a `room` that is not a number leaves none) and `INK_SPEC_BYTES_MAX` bytes. Its time is bounded too: each item's points are estimated from its glyphs' ink before it is laid out, and one that would not fit, or would take the render past `INK_SPEC_WORK_MAX` points laid out in all, is typed without being laid out. A line of writing reaches as high and as low as its ink, with room around of at least the pen's `strokeRadius`, so ink stays inside its writing space (and below its block or point). A render asks for at most `INK_SPEC_SPACES_MAX` writing spaces; writing that needs more is typed. Without a glyph for every character, or past a bound, the item comes back in `typed` with the reason; edges come back in `edges` for the block-diagram text. Every element carries `customData.ensemble.by = "agent"` and `change` (an element id, or it throws).

`src/render-spec.test.ts` keeps SVG snapshots of a rendered page and a whiteboard (`inkToSvg`) in `src/__snapshots__`; after a deliberate change to how ink looks, open them and rewrite them with `UPDATE_SNAPSHOTS=1 pnpm --filter @ensemble/drawing test`. It also renders random stored profiles and specs and checks every bound. `src/glyph-fixtures.ts` is a small test hand.
