import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { newFreedraw, type StoredElement } from "@ensemble/drawing";
import { CANVAS_ACTIONS, FIRST_THUMBNAIL_MS, THUMBNAIL_EVERY_MS, THUMBNAIL_SETTLE_MS, changedHere, isBusy, mergeRemote, readyToSave, settleHeld, sha256Hex, thumbnailWait } from "./canvas-types.js";
import { dataUrlBytes, holdsScene, missingPictures, preparePicture } from "./images.js";
import { QueryClient } from "@tanstack/react-query";
import { WHITEBOARD_QUERY } from "../../lib/api-whiteboards.js";
import { prefetchQueryKeys } from "../../lib/prefetch.js";

const APP = join(import.meta.dirname, "../..");
const SKIP = new Set(["node_modules", ".next", ".next-prod", ".next-e2e", ".next-rename-check", "out", "public", "e2e"]);

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sources(path, out);
    else if (/\.(tsx?|mjs|js)$/.test(name)) out.push(path);
  }
  return out;
}

test("only the adapter imports Excalidraw, and only the whiteboard reaches the adapter", () => {
  const importers: string[] = [];
  const adapterUsers: string[] = [];
  for (const file of sources(APP)) {
    const text = readFileSync(file, "utf8");
    const rel = relative(APP, file).replace(/\\/g, "/");
    if (/from\s+["']@excalidraw\/excalidraw|import\(\s*["']@excalidraw\/excalidraw|import\s+["']@excalidraw\/excalidraw/.test(text)) importers.push(rel);
    if (/["'][^"']*excalidraw-canvas["']/.test(text) && rel !== "components/whiteboard/whiteboard.test.ts") adapterUsers.push(rel);
  }
  assert.deepEqual(importers, ["components/whiteboard/excalidraw-canvas.tsx"]);
  // The loader's dynamic import is the one way in (next/dynamic with ssr: false in the editor).
  assert.deepEqual(adapterUsers, ["components/whiteboard/load.ts"]);
  const editor = readFileSync(join(APP, "components/whiteboard/whiteboard-editor.tsx"), "utf8");
  assert.match(editor, /dynamic\(\(\) => loadAdapter\(\), \{\s*ssr: false/);
  for (const shared of ["components/shell", "components/pages", "components/editor", "app/layout.tsx"]) {
    for (const file of shared.endsWith(".tsx") ? [join(APP, shared)] : sources(join(APP, shared))) {
      assert.doesNotMatch(readFileSync(file, "utf8"), /components\/whiteboard\//, `${relative(APP, file)} must not import the whiteboard`);
    }
  }
});

test("the canvas offers no second save path and keeps the shared background", () => {
  assert.deepEqual(CANVAS_ACTIONS, { changeViewBackgroundColor: true, clearCanvas: false, export: false, loadScene: false, saveAsImage: false, saveToActiveFile: false, toggleTheme: null });
});

test("a gesture in progress is not a settled change", () => {
  assert.equal(isBusy({}), false);
  assert.equal(isBusy({ newElement: { id: "s" } }), true, "a stroke being drawn");
  assert.equal(isBusy({ multiElement: { id: "l" } }), true, "a line placed point by point");
  assert.equal(isBusy({ selectedElementsAreBeingDragged: true }), true);
  assert.equal(isBusy({ isResizing: true }), true);
  assert.equal(isBusy({ isRotating: true }), true);
});

const image = (id: string, fileId: string | null, isDeleted = false) =>
  ({ ...newFreedraw({ id, version: 1, versionNonce: 1, index: "a0", x: 0, y: 0, points: [[0, 0]] }), type: "image", fileId, isDeleted }) as unknown as StoredElement;

const shape = (id: string, version: number, x = 0, versionNonce = 5) => ({ id, version, versionNonce, x });

test("a change from elsewhere never makes this tab's unsent change look saved", () => {
  // The verification's two probes: a shape dragged and held still, and a rectangle drawn and held, while another
  // tab's change to a different shape arrives; then the pointer lifts without moving.
  const handed = new Map([["a", 1], ["b", 1]]);
  const held = new Map<string, ReturnType<typeof shape>>();
  const dragged = shape("a", 3, 150);
  const drawn = shape("new", 2, 40);
  const merged = mergeRemote([dragged, shape("b", 1), drawn], [shape("b", 2, 300)], new Set(["new"]), handed, held);
  assert.deepEqual(merged.map((element) => [element.id, element.version, element.x]), [["a", 3, 150], ["b", 2, 300], ["new", 2, 40]]);
  assert.equal(changedHere(handed, merged[1]!), false, "what arrived is DrawingSync's, not this tab's to send");
  assert.equal(changedHere(handed, merged[0]!), true, "the drag is still this tab's to send");
  assert.equal(changedHere(handed, merged[2]!), true, "and so is the rectangle");
  assert.equal(held.size, 0, "nothing was held back: the copy that arrived was another shape's");
});

test("a copy of an element this tab is changing waits for the settle, which lifts this tab's edit above it", () => {
  const handed = new Map([["a", 4]]);
  const held = new Map<string, ReturnType<typeof shape>>();
  // Being dragged (in hand): the canvas keeps its copy; the newer one from elsewhere waits.
  const mine = shape("a", 5, 150, 9);
  const merged = mergeRemote([mine], [shape("a", 7, 0)], new Set(["a"]), handed, held);
  assert.deepEqual(merged, [mine]);
  assert.equal(held.get("a")?.version, 7);
  // Still in hand at a settle: still waiting.
  assert.deepEqual([...settleHeld([mine], new Set(["a"]), handed, held).lift], []);
  assert.equal(held.size, 1);
  // Released: this tab's edit goes out above theirs, so the merge keeps it.
  const { take, lift } = settleHeld([mine], new Set(), handed, held);
  assert.deepEqual([...take], []);
  assert.deepEqual([...lift], [["a", 7]]);
  assert.equal(held.size, 0);
});

test("a copy held for a drag that changed nothing goes on the canvas at the settle", () => {
  const handed = new Map([["a", 4]]);
  const held = new Map<string, ReturnType<typeof shape>>();
  mergeRemote([shape("a", 4)], [shape("a", 6, 80)], new Set(["a"]), handed, held);
  const { take, lift } = settleHeld([shape("a", 4)], new Set(), handed, held);
  assert.equal(take.get("a")?.x, 80);
  assert.deepEqual([...lift], []);
  assert.equal(handed.get("a"), 6);
});

test("an unsent edit that already wins is sent as it is, and a stored element's older copy still replaces it", () => {
  const handed = new Map([["a", 2], ["b", 3]]);
  const held = new Map<string, ReturnType<typeof shape>>();
  // "a" changed here (v5) and not yet sent; a v4 arrives: kept, and at the settle it needs no lift.
  // "b" was sent at v3 and the server kept its own v2 over it: replaced as given.
  const merged = mergeRemote([shape("a", 5), shape("b", 3)], [shape("a", 4), shape("b", 2, 9)], new Set(), handed, held);
  assert.deepEqual(merged.map((element) => [element.id, element.version]), [["a", 5], ["b", 2]]);
  assert.equal(handed.get("b"), 2);
  const { take, lift } = settleHeld(merged, new Set(), handed, held);
  assert.deepEqual([...take, ...lift], []);
});

test("an image waits for its picture to be stored; other elements and deleted images go at once", () => {
  const stroke = newFreedraw({ id: "s", version: 1, versionNonce: 1, index: "a0", x: 0, y: 0, points: [[0, 0]] });
  const ready = readyToSave([stroke, image("i1", "f1"), image("i2", "f2"), image("i3", null), image("i4", "f9", true)], new Set(["f1"]));
  assert.deepEqual(
    ready.map((element) => element.id),
    ["s", "i1", "i4"],
  );
});

test("a thumbnail is made after a save settles, at most every 30 seconds, and never of an older seq", () => {
  const base = { seq: 5, saved: true, thumbnailSeq: 3, madeSeq: null, madeAt: null, now: 100_000, empty: false };
  assert.equal(thumbnailWait(base), THUMBNAIL_SETTLE_MS);
  assert.equal(thumbnailWait({ ...base, saved: false }), null, "not while changes wait");
  assert.equal(thumbnailWait({ ...base, thumbnailSeq: 5 }), null, "the stored one is current");
  assert.equal(thumbnailWait({ ...base, madeSeq: 5 }), null, "this tab made it already");
  assert.equal(thumbnailWait({ ...base, madeSeq: 4, madeAt: 95_000 }), THUMBNAIL_EVERY_MS - 5_000);
  assert.equal(thumbnailWait({ ...base, seq: 0, thumbnailSeq: null }), null, "a new board has nothing to show");
  assert.equal(thumbnailWait({ ...base, thumbnailSeq: null, empty: true }), null);
  assert.equal(thumbnailWait({ ...base, thumbnailSeq: null }), FIRST_THUMBNAIL_MS, "a board's first picture comes at once");
});

test("pictures are stored under the SHA-256 of their bytes, and a picture pasted with another id gets its hash", async () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const dataURL = `data:image/png;base64,${Buffer.from(png).toString("base64")}`;
  assert.deepEqual(dataUrlBytes(dataURL), png);
  const hash = await sha256Hex(png);
  assert.match(hash, /^[a-f0-9]{64}$/);
  const same = await preparePicture({ id: hash, mimeType: "image/png", dataURL, created: 1 });
  assert.equal(same.from, null);
  assert.equal(same.fileId, hash);
  const pasted = await preparePicture({ id: "library-id", mimeType: "image/png", dataURL, created: 1 });
  assert.deepEqual([pasted.fileId, pasted.from, pasted.file.id], [hash, "library-id", hash]);
  await assert.rejects(preparePicture({ id: "x", mimeType: "image/bmp", dataURL, created: 1 }), /PNG, JPEG, GIF, WebP/);
});

test("a PNG or SVG that carries an Excalidraw scene is told apart from a plain picture", () => {
  const bytes = (text: string) => new TextEncoder().encode(text);
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, ...bytes("\0\0\0\x2atEXtapplication/vnd.excalidraw+json\0{\"type\":\"excalidraw\"}")]);
  assert.equal(holdsScene(png), true);
  assert.equal(holdsScene(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13])), false);
  assert.equal(holdsScene(bytes('<svg><metadata><!-- payload-type:application/vnd.excalidraw+json --><!-- payload-start -->x<!-- payload-end --></metadata></svg>')), true);
  assert.equal(holdsScene(bytes("<svg><rect/></svg>")), false);
});

test("the editor fetches only the pictures it does not hold", () => {
  const elements = [image("a", "f1"), image("b", "f2"), image("c", "f2"), image("d", "f3", true), image("e", null)];
  assert.deepEqual(missingPictures(elements as never, { f1: {} }), ["f2"]);
});

test("hovering the Whiteboard link warms the list's own query", () => {
  assert.deepEqual(prefetchQueryKeys(new QueryClient(), "/whiteboard"), [[...WHITEBOARD_QUERY.list(false)]]);
});
