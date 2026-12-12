import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import { fileFormat } from "@ensemble/shared-types";
import { newFreedraw, validateBatch, wins, type StoredElement } from "@ensemble/drawing";
import type { DrawApi, DrawingDocument, DrawingPageRead, DrawingWrite } from "@/lib/api-draw";
import { memoryOutbox } from "@/lib/draw/outbox";
import { DrawingSync } from "@/lib/draw/sync";
import { annotatable, fileClient, outside, seenArea, type ClientState } from "./annotate.js";

test("Annotate is offered on PDFs, raster pictures, and PowerPoint decks the preview shows", () => {
  for (const name of ["deck.pdf", "plan.png", "photo.jpg", "photo.jpeg", "loop.gif", "shot.webp", "shot.avif", "scan.bmp", "review.pptx"]) {
    assert.equal(annotatable(fileFormat(name)), true, name);
  }
});

test("Annotate is not offered on Word, spreadsheets, media, archives, code, text, SVG, icons, HEIC, TIFF, or old decks", () => {
  for (const name of ["notes.docx", "notes.doc", "budget.xlsx", "rows.csv", "talk.mp3", "demo.mp4", "bundle.zip", "app.ts", "readme.md", "logo.svg", "favicon.ico", "photo.heic", "scan.tif", "scan.tiff", "old.ppt", "talk.key", "unknown.bin"]) {
    assert.equal(annotatable(fileFormat(name)), false, name);
  }
});

test("the file preview reads the annotation from a module that loads no ink code, so pages that embed a file stay light", async () => {
  const { readFile } = await import("node:fs/promises");
  const here = new URL(".", import.meta.url);
  const preview = await readFile(new URL("file-preview.tsx", here), "utf8");
  const context = await readFile(new URL("file-ink-context.ts", here), "utf8");
  assert.doesNotMatch(preview, /from "\.\/annotate"/, "file-preview imports nothing from annotate.tsx");
  assert.match(preview, /from "\.\/file-ink-context"/);
  // Only React at run time: every other import is a type.
  const runtime = [...context.matchAll(/^import (?!type )[^;]*from "([^"]+)";/gm)].map((match) => match[1]);
  assert.deepEqual(runtime, ["react"]);
});

test("right after open, a refetch of the file's drawing reads the server again; the first page read is still answered here", async () => {
  const empty = { id: "p0", documentId: "d", position: "0", title: "", seq: 0, sourcePageIndex: 0, pageWidth: 10, pageHeight: 10, elementCount: 0, lastInput: null, thumbnailSeq: null, updatedAt: "", archivedAt: null };
  const doc = (count: number) => ({ id: "d", kind: "file", targetId: "f", title: "", sourceSha256: null, sourceChanged: false, createdAt: "", updatedAt: "", archivedAt: null, pages: [{ ...empty, elementCount: count }] });
  const calls: string[] = [];
  const base = {
    document: async () => {
      calls.push("document");
      return { document: doc(1), target: { kind: "file", id: "f", taskId: null, title: "" } };
    },
    open: async () => {
      calls.push("open");
      return { document: doc(0), target: { kind: "file", id: "f", taskId: null, title: "" } };
    },
    page: async () => {
      calls.push("page");
      throw new Error("not expected");
    },
    changes: async () => ({ seq: 0, elements: [] }),
    write: async () => ({ seq: 1, wrote: true, accepted: [], superseded: [], refused: [], kept: [] }),
  } as unknown as Parameters<typeof fileClient>[0];
  const state: ClientState = { cache: null, reading: null, resumed: null, pages: () => Promise.resolve([{ width: 10, height: 10 }]), made: () => undefined };
  const client = fileClient(base, "f", state);
  const target = { kind: "file" as const, id: "f" };
  await client.open(target);
  const read = await client.page(target, "p0");
  assert.deepEqual(read.elements, [], "the page just made is answered here, empty");
  const again = await client.document(target);
  assert.equal(again.document?.pages[0]?.elementCount, 1, "the refetch after open is the server's, with the first stroke's page");
  assert.deepEqual(calls, ["open", "document"]);
});

test("the viewers take the ink parts from the light context, so a file card in a page loads no ink code", async () => {
  const { readFile } = await import("node:fs/promises");
  const here = new URL(".", import.meta.url);
  for (const viewer of ["pdf-viewer.tsx", "image-viewer.tsx", "pptx-viewer.tsx"]) {
    const source = await readFile(new URL(`viewers/${viewer}`, here), "utf8");
    assert.doesNotMatch(source, /from "\.\.\/annotate"/, `${viewer} imports nothing from annotate.tsx`);
    assert.doesNotMatch(source, /from "@\/components\/ink"/, `${viewer} imports nothing from the ink layer`);
  }
});

test("a resume costs one read of the drawing: pages whose seq has not moved catch up without a request", async () => {
  const page = (id: string, seq: number) => ({ id, documentId: "d", position: "0", title: "", seq, sourcePageIndex: 0, pageWidth: 10, pageHeight: 10, elementCount: 1, lastInput: null, thumbnailSeq: null, updatedAt: "", archivedAt: null });
  const calls: string[] = [];
  const base = {
    document: async () => {
      calls.push("document");
      return { document: { id: "d", kind: "file", targetId: "f", title: "", sourceSha256: null, sourceChanged: false, createdAt: "", updatedAt: "", archivedAt: null, pages: [page("p0", 3), page("p1", 7)] }, target: { kind: "file", id: "f", taskId: null, title: "" } };
    },
    open: async () => {
      throw new Error("not expected");
    },
    page: async () => {
      throw new Error("not expected");
    },
    changes: async (_target: unknown, pageId: string, since: number) => {
      calls.push(`changes ${pageId} ${since}`);
      return { seq: 7, elements: [] };
    },
    write: async () => {
      throw new Error("not expected");
    },
  } as unknown as Parameters<typeof fileClient>[0];
  const state: ClientState = { cache: null, reading: null, resumed: null, pages: null, made: () => undefined };
  const later: Array<() => void> = [];
  const client = fileClient(base, "f", state, (run) => later.push(run));
  const target = { kind: "file" as const, id: "f" };
  // The resume's read, then every kept page's catch-up in the same event.
  void client.resume();
  assert.equal(client.resume(), null, "a second resume in the same event reads nothing more");
  const answers = await Promise.all([client.changes(target, "p0", 3), client.changes(target, "p0", 3), client.changes(target, "p1", 5)]);
  assert.deepEqual(answers.map((answer) => answer.seq), [3, 3, 7]);
  assert.deepEqual(calls, ["document", "changes p1 5"], "one read, and one request for the page that moved");
  // Once the event is handled, a catch-up asks the server, even with that read still fresh.
  for (const run of later.splice(0)) run();
  await client.changes(target, "p0", 3);
  assert.deepEqual(calls, ["document", "changes p1 5", "changes p0 3"]);
});

/** A file's drawing on one page (source page 0) with the store's rules: per-element merge, a seq per batch that wrote. */
class FileServer {
  rows = new Map<string, { element: StoredElement; seq: number }>();
  seq = 0;
  calls: string[] = [];
  /** Holds document reads until released, each answering what the server held when it was asked. */
  holdReads = false;
  held: Array<() => void> = [];

  doc(): DrawingDocument {
    const page = { id: "p0", documentId: "d", position: "a0", title: "", seq: this.seq, sourcePageIndex: 0, pageWidth: 100, pageHeight: 100, elementCount: this.rows.size, lastInput: null, thumbnailSeq: null, updatedAt: "", archivedAt: null };
    return { id: "d", kind: "file", targetId: "f", title: "", sourceSha256: null, sourceChanged: false, background: "none", createdAt: "", updatedAt: "", archivedAt: null, pages: [page] };
  }

  api(who: string): DrawApi {
    const target = { kind: "file" as const, id: "f", taskId: null, title: "" };
    return {
      document: () => {
        this.calls.push(`${who} document`);
        const answer = { document: this.doc(), target };
        if (!this.holdReads) return Promise.resolve(answer);
        return new Promise((resolve) => this.held.push(() => resolve(answer)));
      },
      open: async () => {
        throw new Error("not expected: the drawing exists");
      },
      setBackground: async () => {
        throw new Error("not expected: a file has no background");
      },
      page: async () => {
        this.calls.push(`${who} page`);
        return { document: this.doc(), page: { id: "p0" }, seq: this.seq, elements: [...this.rows.values()].map((row) => row.element) } as unknown as DrawingPageRead;
      },
      changes: async (_target, _pageId, since) => {
        this.calls.push(`${who} changes ${since}`);
        return { seq: this.seq, elements: [...this.rows.values()].filter((row) => row.seq > since).map((row) => row.element) };
      },
      write: async (_target, _pageId, body) => {
        this.calls.push(`${who} write`);
        const batch = validateBatch(body.elements);
        const result: DrawingWrite = { seq: this.seq, wrote: false, accepted: [], superseded: [], refused: batch.refused, kept: [] };
        for (const element of batch.elements) {
          const row = this.rows.get(element.id);
          if (!wins(element, row?.element)) continue;
          this.rows.set(element.id, { element, seq: this.seq + 1 });
          result.accepted.push(element.id);
          result.wrote = true;
        }
        if (result.wrote) this.seq += 1;
        result.seq = this.seq;
        return result;
      },
    } as DrawApi;
  }
}

const settle = async () => {
  for (let i = 0; i < 20; i += 1) await new Promise((done) => setImmediate(done));
};
const pen = (id: string) => newFreedraw({ id, version: 1, versionNonce: 5, index: "a0", points: [[0, 0], [3, 4]], pressures: [0.4, 0.6] });

/** A page's sync as a tab runs it, over `api`; `send()` runs its send timer. */
function tab(api: DrawApi, clientId: string) {
  const due: Array<() => void> = [];
  const sync = new DrawingSync({ target: { kind: "file", id: "f" }, pageIndex: 0, scope: "acct:space", api, outbox: memoryOutbox(), clientId, timers: { set: (run) => due.push(run), clear: () => undefined } });
  return {
    sync,
    ids: () => sync.getSnapshot().elements.map((element) => element.id).sort(),
    async send() {
      for (const run of due.splice(0)) run();
      await settle();
    },
  };
}

test("a write that skips a seq (another tab wrote) fetches that tab's rows, even right after a read of the drawing", async () => {
  const server = new FileServer();
  const state: ClientState = { cache: null, reading: null, resumed: null, pages: null, made: () => undefined };
  const later: Array<() => void> = [];
  const client = fileClient(server.api("a"), "f", state, (run) => later.push(run));
  const a = tab(client, "tab-a");
  const b = tab(server.api("b"), "tab-b");
  await a.sync.load();
  await b.sync.load();
  // Tab A came back to the tab (a fresh read, then its catch-up in the same event), and that event is over.
  void client.resume();
  a.sync.resume();
  await settle();
  for (const run of later.splice(0)) run();
  b.sync.update([pen("from-b")]);
  await b.send();
  a.sync.update([pen("from-a")]);
  await a.send();
  await settle();
  assert.deepEqual(a.ids(), ["from-a", "from-b"], "tab A has tab B's stroke");
  assert.deepEqual(server.calls.slice(-2), ["a write", "a changes 0"], "A's write answered seq 2, so A asked for what it missed");
});

test("a notice's catch-up asks the server at once, never answered by a read already on its way from before the write", async () => {
  const server = new FileServer();
  const state: ClientState = { cache: null, reading: null, resumed: null, pages: null, made: () => undefined };
  const client = fileClient(server.api("a"), "f", state);
  const a = tab(client, "tab-a");
  const b = tab(server.api("b"), "tab-b");
  await a.sync.load();
  await b.sync.load();
  // A read of the drawing is on its way (a page scrolling into view, the list's refetch), answered before B writes.
  server.holdReads = true;
  state.cache = null;
  const early = client.document({ kind: "file", id: "f" });
  b.sync.update([pen("from-b")]);
  await b.send();
  // B's notice reaches tab A: FileAnnotation drops the shared read and refetches, then the page's sync catches up.
  state.cache = null;
  state.reading = null;
  void client.document({ kind: "file", id: "f" });
  a.sync.notice({ kind: "file", id: "f", taskId: null, documentId: "d", pageId: "p0", seq: server.seq, clientId: "tab-b" });
  await settle();
  assert.deepEqual(a.ids(), ["from-b"], "tab A has tab B's stroke before any read answers");
  assert.ok(server.calls.includes("a changes 0"));
  for (const release of server.held.splice(0)) release();
  await early;
});

test("a page under the file bar or the tool row counts as out of view; one partly in the viewer does not", () => {
  const window = { top: 0, left: 0, right: 1280, bottom: 800 };
  const viewer = { top: 48, left: 200, right: 1280, bottom: 800 };
  const area = seenArea(window, [viewer], 56);
  assert.deepEqual(area, { top: 104, left: 200, right: 1280, bottom: 800 });
  assert.equal(outside({ top: -400, bottom: 28, left: 300, right: 900 }, area), true, "behind the file bar");
  assert.equal(outside({ top: -400, bottom: 90, left: 300, right: 900 }, area), true, "under the tool row");
  assert.equal(outside({ top: -400, bottom: 120, left: 300, right: 900 }, area), false, "its foot shows");
  assert.equal(outside({ top: 820, bottom: 1600, left: 300, right: 900 }, area), true, "below the screen");
  assert.deepEqual(seenArea(window, [], 56), window, "no scroller: the window");
});
