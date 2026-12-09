import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { newFreedraw, type StoredElement } from "@ensemble/drawing";
import { CANVAS_ACTIONS, FIRST_THUMBNAIL_MS, THUMBNAIL_EVERY_MS, THUMBNAIL_SETTLE_MS, isBusy, readyToSave, sha256Hex, thumbnailWait } from "./canvas-types.js";
import { dataUrlBytes, missingPictures, preparePicture } from "./images.js";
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

test("the editor fetches only the pictures it does not hold", () => {
  const elements = [image("a", "f1"), image("b", "f2"), image("c", "f2"), image("d", "f3", true), image("e", null)];
  assert.deepEqual(missingPictures(elements as never, { f1: {} }), ["f2"]);
});

test("hovering the Whiteboard link warms the list's own query", () => {
  assert.deepEqual(prefetchQueryKeys(new QueryClient(), "/whiteboard"), [[...WHITEBOARD_QUERY.list(false)]]);
});
