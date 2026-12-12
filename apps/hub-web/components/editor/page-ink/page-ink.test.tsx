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
import { PageInk } from "./page-ink";
import { setDeviceDrawingTools } from "@/lib/drawing-tools";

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

/** A page editor in its host, with the account's drawings module on or off (the shell's `modules`). */
async function open(drawings: boolean) {
  const asked: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const path = new URL(String(input), "http://localhost").pathname;
    asked.push(path);
    if (path === "/api/drawings/page/p1") return json({ document: null, target: { kind: "page", id: "p1" } });
    return json({ error: "not mocked" }, 404);
  }) as typeof fetch;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(["shell"], { user: { id: "u1" }, modules: drawings ? "drawings" : "", activeTemplateId: null, onboardingTemplateId: null });
  const editor = new Editor({ extensions: [StarterKit], content: "<p>Plant the beans after the last frost.</p>" });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  let renders = 0;
  function Counted({ children }: { children: React.ReactNode }) {
    renders += 1;
    return children;
  }
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <div data-ink-area="">
          <PageInk page={{ kind: "page", id: "p1" }} editable editor={editor}>
            <Counted>
              <div className="block-editor-body" />
            </Counted>
          </PageInk>
        </div>
      </QueryClientProvider>,
    );
  });
  // The ink layer is a chunk of its own (next/dynamic): give it time to load when drawings is on.
  for (let waited = 0; drawings && !host.querySelector(".page-ink-surface") && waited < 5000; waited += 50) await settle(50);
  await settle(200);
  const settled = renders;
  await settle(200);
  const surface = host.querySelector<HTMLElement>(".page-ink-surface");
  const result = {
    mode: surface?.dataset.inkMode ?? null,
    reads: asked.filter((path) => path.startsWith("/api/drawings/")).length,
    margin: Boolean(surface?.style.marginInline),
    // Nothing renders the page again once the layer has loaded: no effect feeds itself.
    quiet: renders === settled,
  };
  await act(async () => root.unmount());
  editor.destroy();
  host.remove();
  client.clear();
  globalThis.fetch = realFetch;
  return result;
}

test("with drawings off a page has no ink layer: no surface, no reads", async () => {
  assert.deepEqual(await open(false), { mode: null, reads: 0, margin: false, quiet: true });
});

test("with drawings on the ink layer attaches to the editor's wrapper and settles", async () => {
  const on = await open(true);
  assert.equal(on.mode, "pen", "a pen writes with no mode switch");
  assert.ok(on.reads > 0, "it reads the page's ink");
  assert.equal(on.margin, true, "the surface reaches into the host's margin");
  assert.equal(on.quiet, true, "and the page settles: no effect reruns on its own relayout");
});

test("with drawing tools hidden on this device the page still reads and shows its ink, and a pen only scrolls and selects", async () => {
  setDeviceDrawingTools(false);
  try {
    const hidden = await open(true);
    assert.equal(hidden.mode, "off", "view only: a pen is a pointer here, it never starts ink");
    assert.ok(hidden.reads > 0, "ink made on other devices is still read and drawn");
    assert.equal(hidden.quiet, true);
  } finally {
    setDeviceDrawingTools(true);
  }
});
