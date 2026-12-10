import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import { fileFormat } from "@ensemble/shared-types";
import { annotatable, fileClient, type ClientState } from "./annotate.js";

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
  const state: ClientState = { cache: null, reading: null, pages: () => Promise.resolve([{ width: 10, height: 10 }]), made: () => undefined };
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
  const state: ClientState = { cache: null, reading: null, pages: null, made: () => undefined };
  const client = fileClient(base, "f", state);
  const target = { kind: "file" as const, id: "f" };
  // The resume's shared read, then every kept page's catch-up at once.
  void client.document(target);
  const answers = await Promise.all([client.changes(target, "p0", 3), client.changes(target, "p0", 3), client.changes(target, "p1", 5)]);
  assert.deepEqual(answers.map((answer) => answer.seq), [3, 3, 7]);
  assert.deepEqual(calls, ["document", "changes p1 5"], "one read, and one request for the page that moved");
});
