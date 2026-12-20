import assert from "node:assert/strict";
import test from "node:test";
import { SAVE_URL_KEPT_MS, saveBlob } from "./save-blob";

test("a file is saved from a blob: address that stays a minute, not freed at the click", () => {
  const globals = globalThis as Record<string, unknown>;
  const before = { document: globals.document, window: globals.window };
  const clicked: Array<{ href: string; download: string; inPage: boolean }> = [];
  const timers: number[] = [];
  const revoked: string[] = [];
  const revoke = URL.revokeObjectURL;
  const page = new Set<unknown>();
  globals.window = { setTimeout: (_run: () => void, ms: number) => (timers.push(ms), 0) };
  globals.document = {
    body: { appendChild: (node: unknown) => page.add(node) },
    createElement: () => {
      const link = { href: "", download: "", click: () => clicked.push({ href: link.href, download: link.download, inPage: page.has(link) }), remove: () => page.delete(link) };
      return link;
    },
  };
  URL.revokeObjectURL = (url: string) => void revoked.push(url);
  try {
    saveBlob(new Blob(["figure"], { type: "image/png" }), "figure.png");
    assert.equal(clicked.length, 1);
    assert.match(clicked[0]!.href, /^blob:/);
    assert.equal(clicked[0]!.download, "figure.png");
    assert.equal(clicked[0]!.inPage, true, "clicked while in the page, as some browsers need");
    assert.equal(page.size, 0, "and taken out again");
    assert.deepEqual(revoked, [], "the address is not freed at the click");
    assert.deepEqual(timers, [SAVE_URL_KEPT_MS]);
    assert.ok(SAVE_URL_KEPT_MS >= 30_000);
  } finally {
    URL.revokeObjectURL = revoke;
    Object.assign(globals, before);
  }
});
