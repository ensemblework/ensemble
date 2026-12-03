import "../ui-test-dom.js";
import React, { act } from "react";
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import NodeFrameHost from "./node-frame-host";
import { NodeStack, STARTER_FACES, nodeStackHint } from "./node-stack";
import { nodeLink } from "./node-link";
import type { NodeShelf } from "@/lib/api";
(globalThis as { React?: typeof React }).React = React;
Object.defineProperty(globalThis, "self", { configurable: true, value: window });

const NODE = "http://localhost:3300";
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const wait = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
const shelf: NodeShelf = { nodeUrl: NODE, nodes: [], total: 0, needsYou: 0, working: 0 };

test("the shelf mark stacks the top three faces, Node's starter faces without nodes, and a dot when something waits", () => {
  const none = renderToStaticMarkup(<NodeStack shelf={{ nodes: [], needsYou: 0 }} />);
  assert.equal(none.match(/class="node-stack-face"/g)?.length, STARTER_FACES.length);
  assert.doesNotMatch(none, /node-stack-dot/);
  const four = Array.from({ length: 4 }, (_, index) => ({ id: `n${index}`, name: `Node ${index}`, avatar: { shape: "orb", color: "#7FB3D5", eyes: "dot" }, paused: index === 1 }));
  const some = renderToStaticMarkup(<NodeStack shelf={{ nodes: four, needsYou: 2 }} />);
  assert.equal(some.match(/class="node-stack-face"/g)?.length, 3);
  assert.equal(some.match(/data-paused="true"/g)?.length, 1);
  assert.match(some, /node-stack-dot/);
  assert.match(some, /^<span class="node-stack" aria-hidden="true">/);
  assert.equal(nodeStackHint({ needsYou: 2, working: 1 }), "2 waiting for you, 1 working");
  assert.equal(nodeStackHint({ needsYou: 0, working: 0 }), undefined);
});

test("links into Node open its page in the Nodes tab on the web, and Node's own site from the desktop app", () => {
  assert.deepEqual(nodeLink("https://node.ensemblework.com/r/abc#m-1"), { href: "/nodes/r/abc#m-1", external: false });
  assert.deepEqual(nodeLink("https://node.ensemblework.com/chat"), { href: "/nodes", external: false });
  assert.equal(nodeLink("https://node.ensemblework.com//evil"), null);
  assert.equal(nodeLink("not a url"), null);
  assert.equal(nodeLink(null), null);
  process.env.ENSEMBLE_DESKTOP_EXPORT = "1";
  try {
    assert.deepEqual(nodeLink("https://node.ensemblework.com/r/abc#m-1"), { href: "https://node.ensemblework.com/r/abc#m-1", external: true });
  } finally {
    delete process.env.ENSEMBLE_DESKTOP_EXPORT;
  }
});

test("the frame host: a deep link frames its page, hello gets init, the frame's page and title come into the Hub, open goes through the router", async () => {
  window.history.replaceState(null, "", "/nodes/r/abc?tab=crew#m-1");
  document.title = "Ensemble";
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/api/node/shelf")) return json(shelf);
    if (url.includes("/api/shell")) return json({ user: { id: "u1" }, modules: "", space: null });
    return json({});
  }) as typeof fetch;
  const pushed: string[] = [];
  const router = { push: (href: string) => pushed.push(href), replace: () => undefined, prefetch: () => undefined, back: () => undefined, forward: () => undefined, refresh: () => undefined };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = (active: boolean) => root.render(<AppRouterContext.Provider value={router as never}><QueryClientProvider client={client}><NodeFrameHost active={active} /></QueryClientProvider></AppRouterContext.Provider>);
  try {
    await act(async () => render(true));
    for (let i = 0; i < 30 && !host.querySelector("iframe"); i++) await wait();
    const frame = host.querySelector("iframe")!;
    assert.equal(frame.getAttribute("src"), `${NODE}/r/abc?tab=crew&embed=ensemble&theme=dark#m-1`);
    assert.equal(frame.getAttribute("title"), "Ensemble Node");
    assert.ok(host.querySelector('[aria-busy="true"]'), "a quiet skeleton until the frame says hello");
    const sent: Array<[unknown, string]> = [];
    const guest = frame.contentWindow!;
    guest.postMessage = ((message: unknown, origin: string) => sent.push([message, origin])) as typeof guest.postMessage;
    const say = (data: Record<string, unknown>, origin = NODE, source: unknown = guest) =>
      act(async () => { window.dispatchEvent(new window.MessageEvent("message", { data: { source: "ensemble-node", v: 1, ...data }, origin, source: source as Window })); });

    await say({ type: "hello", path: "/r/abc?tab=crew#m-1" }, "http://localhost:3301");
    await say({ type: "hello", path: "/r/abc?tab=crew#m-1" }, NODE, window);
    assert.equal(sent.length, 0, "another origin, or another window of Node's origin, is not heard");
    await say({ type: "hello", path: "/r/abc?tab=crew#m-1" });
    assert.deepEqual(sent.slice(), [
      [{ source: "ensemble-hub", v: 1, type: "init", mode: "dark" }, NODE],
      [{ source: "ensemble-hub", v: 1, type: "visible", visible: true }, NODE],
    ]);
    assert.equal(frame.hasAttribute("data-ready"), true);
    assert.equal(host.querySelector('[aria-busy="true"]'), null);
    await say({ type: "hello", path: "/r/abc?tab=crew#m-1" });
    assert.equal(sent.filter(([message]) => (message as { type: string }).type === "init").length, 2, "a repeated hello is answered again");

    await say({ type: "navigated", path: "/r/xyz", title: "Atlas" });
    assert.equal(`${window.location.pathname}${window.location.search}`, "/nodes/r/xyz");
    assert.equal(document.title, "Atlas · Nodes");

    await say({ type: "open", path: "/files/f1" });
    await say({ type: "open", path: "//evil.test/files/f1" });
    await say({ type: "open", path: "/no-such-page" });
    assert.deepEqual(pushed, ["/files/f1"]);

    await say({ type: "attention", needsYou: 4, working: 2, unread: 1 });
    assert.equal(client.getQueryData<NodeShelf>(["node-shelf"])?.needsYou, 4);

    document.documentElement.dataset.theme = "light";
    await wait();
    assert.deepEqual(sent.at(-1), [{ source: "ensemble-hub", v: 1, type: "theme", mode: "light" }, NODE]);

    window.history.replaceState(null, "", "/today");
    await act(async () => render(false));
    assert.deepEqual(sent.at(-1), [{ source: "ensemble-hub", v: 1, type: "visible", visible: false }, NODE]);
    assert.equal(document.title, "Ensemble", "the Hub's title is back");
    assert.equal((host.firstElementChild as HTMLElement).hidden, true, "kept, hidden");
    assert.equal(host.querySelector("iframe"), frame, "the same frame: drafts and scroll survive");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
    globalThis.fetch = original;
    delete document.documentElement.dataset.theme;
    window.history.replaceState(null, "", "/");
  }
});
