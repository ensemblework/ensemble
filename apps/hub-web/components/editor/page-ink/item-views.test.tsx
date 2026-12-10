/** @jsxRuntime automatic */
/** @jsxImportSource react */
import "../../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { setOpenLink, setOpenShare } from "@/lib/api";
import { ItemModules } from "@/lib/module-flag";
import { DrawButton } from "./draw-button";
import { PageInk } from "./page-ink";

Object.defineProperty(globalThis, "self", { configurable: true, value: window });
(globalThis as { React?: typeof React }).React = React;
class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.defineProperty(globalThis, "ResizeObserver", { configurable: true, value: Observer });

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
const settle = (ms = 30) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));

/**
 * A page opened as one shared item or by a public link, whose owner's space has drawings on or off (what
 * GET /api/sharing/open/:id and GET /api/links/open say): the Draw control, the ink reads and the surface.
 */
async function open(view: { share?: string; link?: string }, drawings: boolean, editable: boolean) {
  const asked: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const path = new URL(String(input), "http://localhost").pathname;
    asked.push(path);
    if (path === "/api/drawings/page/p1") return json({ document: null, target: { kind: "page", id: "p1" } });
    return json({ error: "not mocked" }, 404);
  }) as typeof fetch;
  setOpenShare(view.share ?? null);
  setOpenLink(view.link ?? null);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const editor = new Editor({ extensions: [StarterKit], content: "<p>Plant the beans after the last frost.</p>" });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <ItemModules.Provider value={{ drawings }}>
          <div data-ink-area="">
            <DrawButton page={{ kind: "page", id: "p1" }} editable={editable} />
            <PageInk page={{ kind: "page", id: "p1" }} editable={editable} editor={editor}>
              <div className="block-editor-body">
                <p>Plant the beans after the last frost.</p>
              </div>
            </PageInk>
          </div>
        </ItemModules.Provider>
      </QueryClientProvider>,
    );
  });
  // The ink layer is a chunk of its own (next/dynamic): give it time to load when drawings is on.
  for (let waited = 0; drawings && !host.querySelector(".page-ink-surface") && waited < 5000; waited += 50) await settle(50);
  await settle();
  const surface = host.querySelector(".page-ink-surface") as HTMLElement | null;
  const result = {
    draw: Boolean(host.querySelector("[data-page-draw]")),
    reads: asked.filter((path) => path.startsWith("/api/drawings/")).length,
    mode: surface?.dataset.inkMode ?? null,
    room: Boolean(surface?.style.marginInline),
  };
  await act(async () => root.unmount());
  editor.destroy();
  host.remove();
  client.clear();
  globalThis.fetch = realFetch;
  setOpenShare(null);
  setOpenLink(null);
  return result;
}

test("a shared item shows the owner's ink, and can draw on an edit share, only while the owner's space has drawings", async () => {
  assert.deepEqual(await open({ share: "s1" }, false, true), { draw: false, reads: 0, mode: null, room: false }, "drawings off: no Draw, no reads, no ink layer");
  const on = await open({ share: "s1" }, true, true);
  assert.equal(on.draw, true, "an edit share draws");
  assert.ok(on.reads > 0, "and reads the item's ink, keyed by the share");
  assert.equal(on.mode, "pen");
  assert.equal(on.room, true);
  const viewOnly = await open({ share: "s1" }, true, false);
  assert.deepEqual([viewOnly.draw, viewOnly.mode], [false, "off"], "a view share only reads");
  assert.ok(viewOnly.reads > 0);
});

test("a public link reads the owner's ink only while the owner's space has drawings, and never draws", async () => {
  assert.deepEqual(await open({ link: "tok" }, false, true), { draw: false, reads: 0, mode: null, room: false }, "drawings off: no reads, no ink layer");
  const on = await open({ link: "tok" }, true, true);
  assert.deepEqual([on.draw, on.mode], [false, "off"], "even an edit link only reads ink");
  assert.ok(on.reads > 0);
});
