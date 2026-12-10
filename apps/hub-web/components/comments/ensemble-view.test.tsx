/** @jsxRuntime automatic */
/** @jsxImportSource react */
import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import type { NodeViewProps } from "@tiptap/react";
import { setOpenLink } from "@/lib/api";
import { EnsembleView } from "./ensemble-view";

Object.defineProperty(globalThis, "self", { configurable: true, value: window });
(globalThis as { React?: typeof React }).React = React;

/** An @ensemble reply's card on a page, opened as the owner or by a public link: what it asks for and shows. */
async function card(link: string | null) {
  const asked: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    asked.push(new URL(String(input), "http://localhost").pathname);
    return Response.json({ comments: [{ id: "t1", body: { text: "Three sites, two weeks each." }, toolCalls: [] }] });
  }) as typeof fetch;
  setOpenLink(link);
  const editor = new Editor({ extensions: [StarterKit], content: "<p>Notes</p>", editable: !link });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const props = { node: { attrs: { threadId: "t1", pageKind: "page", pageId: "p1", prompt: "Plan it" } }, editor, getPos: () => 0, deleteNode: () => {} } as unknown as NodeViewProps;
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <EnsembleView {...props} />
      </QueryClientProvider>,
    );
  });
  await act(async () => new Promise((resolve) => setTimeout(resolve, 30)));
  const wrapper = host.querySelector<HTMLElement>(".ensemble-reply");
  const result = { comments: asked.filter((path) => path.endsWith("/comments")).length, shown: Boolean(wrapper && wrapper.style.display !== "none"), text: wrapper?.textContent ?? "" };
  await act(async () => root.unmount());
  editor.destroy();
  host.remove();
  client.clear();
  globalThis.fetch = realFetch;
  setOpenLink(null);
  return result;
}

test("an @ensemble reply on a public link asks for no comments and shows no card; the owner sees the reply", async () => {
  assert.deepEqual(await card("tok"), { comments: 0, shown: false, text: "" });
  const owner = await card(null);
  assert.ok(owner.comments > 0);
  assert.equal(owner.shown, true);
  assert.match(owner.text, /Three sites/);
});
