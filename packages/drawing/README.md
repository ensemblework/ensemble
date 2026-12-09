# @ensemble/drawing

The stored drawing format shared by the Hub and hub-api: Excalidraw 0.18.1 element JSON (a validated subset), one row per element, merged per element. Pure TypeScript with no dependency on `@excalidraw/excalidraw`, so hub-api, tests and the ink layer never load the editor. Design: [`docs/stylus-drawing-feature-plan.md`](../../docs/stylus-drawing-feature-plan.md).

```bash
pnpm --filter @ensemble/drawing test
pnpm --filter @ensemble/drawing typecheck
```

## Elements

`src/types.ts` declares the element shapes Excalidraw 0.18.1 writes for the allowed types: `rectangle`, `ellipse`, `diamond`, `arrow`, `line`, `freedraw`, `text`, `image`, `frame` (`ELEMENT_TYPES`). `DrawingElement` is a live element; `Tombstone` is what a deleted element keeps (`id`, `type`, `version`, `versionNonce`, `index`, `isDeleted: true`); `StoredElement` is either.

Ensemble's own fields live in `customData.ensemble` (`EnsembleData`). Every field is optional:

| Field | Meaning |
| --- | --- |
| `anchor` | `{ kind: "block", id }`: `x`, `y` are offsets from a page's top-level block. `{ kind: "node", id, w, h }`: offsets from a React Flow node, which was `w` × `h` when the ink was attached. Absent: free ink in the host's coordinates |
| `at` | `{ x, y }`, the element's last absolute position, so ink whose anchor disappears stays where it was |
| `role` | `"highlighter"` |
| `by` | `"agent"` for agent-made elements |
| `attached` | `true` on whiteboard ink attached to one text element through a shared group |

## Validation

`validateElement(input)` returns `{ ok: true, element }` or `{ ok: false, code, reason }`. `reason` is one sentence a person can read. A deleted element comes back as its tombstone whatever else it carried. The rules, with every bound in `src/limits.ts`:

- Only the allowed types; `embeddable`, `iframe`, `magicframe` and unknown types are refused.
- Only the fields each type has in 0.18.1 (`ELEMENT_KEYS`); anything else is refused.
- `id`, group, frame, container and binding ids: up to 100 of `A-Z a-z 0-9 . _ : -`.
- `version` a whole number from 1 to `VERSION_MAX`; `versionNonce` a 32-bit whole number; `index` null or a base-62 key of up to 1,024 characters.
- Coordinates, sizes and points finite and within `COORD_LIMIT`; `angle` within `ANGLE_LIMIT`; colours are hex, a name, or an `rgb()`/`hsl()` form.
- At most `POINTS_MAX` (10,000) points per freedraw, line or arrow; `pressures` absent, empty, or one value from 0 to 1 per point.
- At most `TEXT_MAX` (20,000) characters of `text` and `originalText`.
- `customData` holds only `ensemble` with the fields above, at most 4 KB.
- `link` is `https:`, `http:`, `mailto:` or a Hub path (`/…`, not `//…`), with no control characters or surrounding spaces (`isSafeLink`).
- At most `ELEMENT_MAX_BYTES` of JSON per element.

`validateBatch(elements, { bytes })` checks a write: a list of at most `BATCH_MAX_ELEMENTS` (1,000) and `BATCH_MAX_BYTES` (2 MiB), throwing `BatchError` (`not_array`, `too_many`, `too_large`) for the batch as a whole. Single elements that fail are reported in `refused: [{ id, code, reason }]` and the rest go on; an id that repeats keeps the copy that wins the merge.

`sanitizeForSave(element)` is what a client runs before an element enters the outbox: it keeps only the stored fields and the known `customData.ensemble` fields, then validates. A refusal there means the element can never be saved.

Checks that need the store are the server's: the page budget (`PAGE_ELEMENT_LIMIT` live elements, refusing new elements only), and image `fileId`s.

## Merge and order

- `wins(incoming, current)`: the higher `version` wins; a tie goes to the lower `versionNonce`; the same version and nonce is the same edit and does not win. The server's conditional upsert uses the same rule.
- `reconcile(local, remote, { keepLocal })` applies remote copies that win and returns `{ elements, applied }`, elements in z-order. `keepLocal(id)` protects an element the person is in the middle of changing.
- `dedupeById`, `toTombstone`, `isTombstone`, `liveElements`.
- `compareIndex` compares fractional keys byte by byte, the way Excalidraw does (`a0` sorts after `Zz`), with null last. `orderElements` sorts by `index`, then `id`. `keyBetween(before, after)` and `keysBetween` make new keys with `fractional-indexing` 3.2.0, the version Excalidraw 0.18.1 uses; ink placed on top is `keyBetween(lastIndex, null)`.

## Anchors

- `placeElement(element, frameFor)` gives where to draw an element in host coordinates and the scale for its points: block ink is offset from its block, node ink is offset and scaled by the node's size now over its size when attached, and ink whose anchor `frameFor` cannot find is drawn at `at`.
- `anchorElement(element, anchor, frame, absolute)` and `freeElement(element, absolute?)` convert between free and anchored ink. Neither bumps the version; use `touch`.
- `blockAnchorFor(box, blocks)`: the block a page stroke anchors to (most vertical overlap, else the nearest block at that height, ink below the last block to the last block). `nodeAnchorFor(box, nodes)`: the smallest node that holds the whole stroke, or null for free ink. `elementBox(element)` is the box of a stroke's points or a shape.

## Making elements

`newFreedraw({ points, pressures?, … })` makes a stroke with Excalidraw's defaults (no `pressures` means `simulatePressure`). `touch(element, changes)` is an edit: the version rises by one with a new nonce, as Excalidraw's `mutateElement` does. `randomId()` and `randomInteger()` match Excalidraw's id alphabet and nonce range.

## Files and text

`toExcalidrawFile(elements, { settings, files, frameFor })` builds an `.excalidraw` file (`type: "excalidraw"`, `version: 2`, `source: "https://app.ensemblework.com"`) of the live elements in z-order, anchored ink moved to absolute coordinates. `pageText(elements)` is a page's typed text in reading order, for search.

`perfect-freehand` 1.2.0, the version Excalidraw 0.18.1 uses, is a dependency so strokes can be outlined exactly as Excalidraw outlines them.
