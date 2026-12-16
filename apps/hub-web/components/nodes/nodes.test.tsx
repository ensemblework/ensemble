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
import { nodeDestination } from "./node-link";
import { NodesSlot } from "./nodes-slot";
import { NodesFailed } from "./nodes-states";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import type { NodeChat, NodeShelf } from "@/lib/api";
import { requestCompose, resetCompose } from "@/lib/node-compose";
import { AskNodeButton, askTargets, ownerChat } from "./ask-node";
import { NODE_SHELF_KEY } from "./node-shelf";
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

test("links into Node: the Nodes tab where it is offered, your own space from a shared one, none from the local-only desktop app", () => {
  const web = { offered: true, guest: false, desktop: false, nodeUrl: "https://node.ensemblework.com" };
  assert.deepEqual(nodeDestination("https://node.ensemblework.com/r/abc#m-1", web), { href: "/nodes/r/abc#m-1", mode: "tab", site: "https://node.ensemblework.com/r/abc#m-1" });
  assert.deepEqual(nodeDestination("/nodes/r/abc", web), { href: "/nodes/r/abc", mode: "tab", site: "https://node.ensemblework.com/r/abc" });
  assert.equal(nodeDestination("https://node.ensemblework.com/chat", web)?.href, "/nodes");
  assert.deepEqual(nodeDestination("/nodes/r/abc", { ...web, offered: false, guest: true, nodeUrl: null }), { href: "/nodes/r/abc", mode: "own-space" });
  assert.deepEqual(nodeDestination("/nodes/r/abc", { ...web, offered: false }), { href: "https://node.ensemblework.com/r/abc", mode: "site", site: "https://node.ensemblework.com/r/abc" }, "a Hub without the tab: Node's own site");
  assert.equal(nodeDestination("/nodes/r/abc", { ...web, offered: false, desktop: true }), null, "local-only has no Node");
  assert.equal(nodeDestination("https://node.ensemblework.com/r/abc#m-1", { ...web, offered: false, desktop: true, nodeUrl: null }), null);
  assert.equal(nodeDestination("/nodes/r/abc", { ...web, offered: false, nodeUrl: null }), null, "a server without Node: no link at all");
  for (const bad of ["https://node.ensemblework.com//evil", "not a url", "/today", null, undefined]) assert.equal(nodeDestination(bad, web), null, String(bad));
});

test("Node did not load: a new window in a browser, the system browser from the desktop app's window", async () => {
  const page = `${NODE}/r/abc`;
  const web = renderToStaticMarkup(<NodesFailed onRetry={() => {}} standalone={page} />);
  assert.match(web, /Retry/);
  assert.match(web, new RegExp(`<a class="btn min-h-9" href="${page}" target="_blank"[^>]*>Open in a new window`));
  assert.doesNotMatch(renderToStaticMarkup(<NodesFailed onRetry={() => {}} standalone={null} />), /Open in/);

  const calls: Array<[string, unknown]> = [];
  const app = window as unknown as Record<string, unknown>;
  app.__ENSEMBLE_DESKTOP__ = { version: "0.9.18", mode: "account" };
  app.__TAURI__ = { core: { invoke: async (command: string, args: unknown) => { calls.push([command, args]); } } };
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<NodesFailed onRetry={() => {}} standalone={page} />));
    const open = [...host.querySelectorAll("a")].find((link) => link.textContent?.includes("Open in your browser"));
    assert.ok(open, "the app offers the system browser");
    assert.equal(host.textContent?.includes("Open in a new window"), false, "no second window in the app");
    // Still a new-window link: an app that cannot open Node's site itself (0.9.17) sends it to the browser.
    assert.equal(open.getAttribute("href"), page);
    assert.equal(open.getAttribute("target"), "_blank");
    open.addEventListener("click", (event) => event.preventDefault(), { once: true });
    await act(async () => open.click());
    assert.deepEqual(calls, [["open_in_browser", { url: page }]], "a newer app opens it in the browser itself");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    delete app.__ENSEMBLE_DESKTOP__;
    delete app.__TAURI__;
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
      [{ source: "ensemble-hub", v: 1, type: "init", mode: "dark", sharedSurfaces: true }, NODE],
      [{ source: "ensemble-hub", v: 1, type: "visible", visible: true }, NODE],
    ]);
    assert.equal(frame.hasAttribute("data-ready"), true);
    assert.equal(host.querySelector('[aria-busy="true"]'), null);
    await say({ type: "hello", path: "/r/abc?tab=crew#m-1" });
    assert.equal(sent.filter(([message]) => (message as { type: string }).type === "init").length, 2, "a repeated hello is answered again");

    await say({ type: "navigated", path: "/r/xyz", title: "Atlas" });
    assert.equal(`${window.location.pathname}${window.location.search}`, "/nodes/r/xyz");
    assert.equal(document.title, "Atlas · Nodes");

    const opened: Array<[string, string, string]> = [];
    const windowOpen = window.open;
    window.open = ((url: string, target: string, features: string) => { opened.push([url, target, features]); return null; }) as typeof window.open;
    try {
      await say({ type: "open", path: "/files/f1" });
      await say({ type: "open", path: "/" });
      await say({ type: "open", path: "//evil.test/files/f1" });
      await say({ type: "open", path: "/link?code=ABCD-EFGH" });
      await say({ type: "open", path: "/p/public-link-slug" });
    } finally {
      window.open = windowOpen;
    }
    assert.deepEqual(pushed, ["/files/f1", "/today"], "signed-in pages in this tab; Ensemble's home is Today");
    assert.deepEqual(opened, [[`${window.location.origin}/p/public-link-slug`, "_blank", "noopener"]], "a public link in a new tab; device approval nowhere");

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

/** The frame host on its own, its frame's window captured: what the Hub sends, and a way to speak as Node. */
async function hostHarness(start: string) {
  window.history.replaceState(null, "", start);
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/api/node/shelf")) return json(shelf);
    if (url.includes("/api/shell")) return json({ user: { id: "u1" }, modules: "", space: null });
    return json({});
  }) as typeof fetch;
  const router = { push: (href: string) => { setTimeout(() => window.history.pushState(null, "", href), 30); }, replace: () => undefined, prefetch: () => undefined, back: () => undefined, forward: () => undefined, refresh: () => undefined };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = (active: boolean, pathname = window.location.pathname) =>
    act(async () => root.render(<AppRouterContext.Provider value={router as never}><PathnameContext.Provider value={pathname}><QueryClientProvider client={client}><NodeFrameHost active={active} /></QueryClientProvider></PathnameContext.Provider></AppRouterContext.Provider>));
  await render(true);
  for (let i = 0; i < 30 && !host.querySelector("iframe"); i++) await wait();
  const frame = host.querySelector("iframe")!;
  const sent: Array<{ type: string; path?: string; visible?: boolean; colors?: Record<string, string> }> = [];
  frame.contentWindow!.postMessage = ((message: { type: string }) => sent.push(message)) as typeof window.postMessage;
  const say = (data: Record<string, unknown>) =>
    act(async () => { window.dispatchEvent(new window.MessageEvent("message", { data: { source: "ensemble-node", v: 1, ...data }, origin: NODE, source: frame.contentWindow as Window })); });
  const navigates = () => sent.filter((message) => message.type === "navigate").map((message) => message.path);
  const done = async () => {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
    globalThis.fetch = original;
    window.history.replaceState(null, "", "/");
  };
  const run = (fn: () => void) => act(async () => { fn(); });
  return { frame, sent, say, render, navigates, done, act: run };
}

test("Back and Forward stay the Hub's: a hidden frame is never moved, a deep link into it sends one navigate, and so does a link to another message", async () => {
  const t = await hostHarness("/nodes/r/abc");
  try {
    await t.say({ type: "hello", path: "/r/abc" });
    await t.say({ type: "navigated", path: "/r/abc", title: "Atlas" });
    // Hidden on Today: Node's own moves leave the Hub's address alone, and nothing is sent to move it.
    window.history.pushState(null, "", "/today");
    await t.render(false);
    await t.say({ type: "navigated", path: "/r/def", title: "Iris" });
    assert.equal(window.location.pathname, "/today", "a hidden frame's page is not the Hub's address");
    assert.equal(document.title, "Ensemble");
    // A link into another chat from elsewhere in the Hub: shown, then moved there once.
    window.history.pushState(null, "", "/nodes/r/xyz#m-1");
    await t.render(true);
    await wait();
    assert.deepEqual(t.navigates(), ["/r/xyz#m-1"]);
    assert.deepEqual(t.sent.filter((message) => message.type === "visible").map((message) => message.visible), [true, false, true]);
    await t.say({ type: "navigated", path: "/r/xyz#m-1", title: "Juno" });
    await wait();
    assert.deepEqual(t.navigates(), ["/r/xyz#m-1"], "Node's answer moves nothing again");
    // Another message of the open chat: only the hash moves, and the frame follows once.
    const link = document.createElement("a");
    link.href = "/nodes/r/xyz#m-2";
    link.addEventListener("click", (event) => { event.preventDefault(); setTimeout(() => window.history.pushState(null, "", "/nodes/r/xyz#m-2"), 30); });
    document.body.append(link);
    await act(async () => link.click());
    for (let i = 0; i < 20 && t.navigates().length < 2; i++) await wait();
    assert.deepEqual(t.navigates(), ["/r/xyz#m-1", "/r/xyz#m-2"]);
    link.remove();
    // Back between the two: once, too.
    window.history.replaceState(null, "", "/nodes/r/xyz#m-1");
    await act(async () => { window.dispatchEvent(new window.PopStateEvent("popstate")); });
    await wait();
    assert.deepEqual(t.navigates(), ["/r/xyz#m-1", "/r/xyz#m-2", "/r/xyz#m-1"]);
  } finally {
    await t.done();
  }
});

test("the frame is sandboxed: scripts, its own origin, forms, popups that leave the sandbox, downloads and dialogs; never the Hub's tab", async () => {
  const t = await hostHarness("/nodes");
  try {
    assert.deepEqual(t.frame.getAttribute("sandbox")?.split(" ").sort(), ["allow-downloads", "allow-forms", "allow-modals", "allow-popups", "allow-popups-to-escape-sandbox", "allow-same-origin", "allow-scripts"]);
    assert.equal(t.frame.getAttribute("allow"), "clipboard-read; clipboard-write; fullscreen");
  } finally {
    await t.done();
  }
});

test("one frame moves between chats, Node settings and combined routines, then returns to the chat", async () => {
  const before = document.documentElement.style.cssText;
  for (const token of ["bg", "sidebar", "panel", "raised", "line", "ink", "muted", "faint", "accent", "accent-fg"]) document.documentElement.style.setProperty(`--${token}`, "#112233");
  document.documentElement.style.setProperty("--line", "rgba(255,255,255,0.1)");
  const t = await hostHarness("/nodes/r/abc");
  try {
    await t.say({ type: "hello", path: "/r/abc" });
    await t.say({ type: "navigated", path: "/r/abc", title: "Atlas" });
    window.history.pushState(null, "", "/settings?tab=nodes");
    await t.render(true);
    assert.deepEqual(t.navigates(), ["/settings"]);
    assert.equal(t.frame.hasAttribute("data-ready"), false, "the previous surface stays covered until Node confirms navigation");
    assert.equal(t.sent.find((message) => message.type === "surface-theme")?.colors?.line, "41 56 71", "the shared border uses the host's actual colour over its canvas");
    await t.say({ type: "navigated", path: "/r/abc", title: "late chat event" });
    assert.equal(window.location.pathname, "/settings", "an old event cannot pull Settings back to the chat");
    await t.say({ type: "navigated", path: "/settings", title: "Settings" });
    assert.equal(t.frame.hasAttribute("data-ready"), true);
    assert.equal(window.location.search, "?tab=nodes");
    assert.equal(document.title, "Ensemble");
    window.history.pushState(null, "", "/routines?routine=morning-brief");
    await t.render(true);
    assert.deepEqual(t.navigates(), ["/settings", "/routines?routine=morning-brief"]);
    await t.say({ type: "navigated", path: "/routines?routine=morning-brief", title: "Routines" });
    await t.say({ type: "open", path: "/routines?routine=brief-2" });
    for (let i = 0; i < 20 && t.navigates().length < 3; i++) await wait();
    assert.equal(t.navigates().at(-1), "/routines?routine=brief-2", "a query-only link from the frame works without the browser Navigation API");
    await t.say({ type: "navigated", path: "/routines?routine=brief-2", title: "Routines" });
    const conversations: string[] = [];
    const open = (event: Event) => conversations.push((event as CustomEvent<{ id: string }>).detail.id);
    window.addEventListener("ensemble:assistant-open-conversation", open);
    try { await t.say({ type: "assistant-conversation", id: "conv-123" }); }
    finally { window.removeEventListener("ensemble:assistant-open-conversation", open); }
    assert.deepEqual(conversations, ["conv-123"]);
    window.history.pushState(null, "", "/nodes");
    await t.render(true);
    assert.equal(t.navigates().at(-1), "/r/abc");
    assert.equal(window.location.pathname, "/nodes/r/abc");
    assert.equal(document.querySelector("iframe"), t.frame, "the browser lease and frame survive every move");
  } finally {
    await t.done();
    document.documentElement.style.cssText = before;
  }
});

test("Ask a node: the draft reaches the chat it was asked for, once, whether the frame is there already or gets there next", async () => {
  resetCompose();
  const t = await hostHarness("/nodes/r/abc");
  const composes = () => t.sent.filter((message) => message.type === "compose");
  try {
    requestCompose("abc", "About early: ");
    assert.equal(composes().length, 0, "nothing before the frame says hello");
    await t.say({ type: "hello", path: "/r/abc" });
    assert.deepEqual(composes(), [{ source: "ensemble-hub", v: 1, type: "compose", roomId: "abc", text: "About early: " }]);

    await t.act(() => requestCompose("abc", "About the frame's own chat: "));
    assert.equal(composes().length, 2, "the chat on show gets it at once");

    await t.act(() => requestCompose("xyz", "About x: "));
    assert.equal(composes().length, 2, "not while the frame shows another chat");
    await t.say({ type: "navigated", path: "/r/other", title: "Other" });
    assert.equal(composes().length, 2);
    await t.say({ type: "navigated", path: "/r/xyz", title: "X" });
    assert.deepEqual(composes().at(-1), { source: "ensemble-hub", v: 1, type: "compose", roomId: "xyz", text: "About x: " });
    await t.say({ type: "navigated", path: "/r/xyz", title: "X" });
    assert.equal(composes().length, 3, "sent once");
  } finally {
    await t.done();
    resetCompose();
  }
});

test("whom Ask a node offers, and the chat of a node-owned task when it is mine", () => {
  const dm = (roomId: string, id: string): NodeChat => ({ roomId, kind: "dm", title: id, lastMessageAt: null, node: { id, slug: id, name: id, paused: false } });
  const chats: NodeChat[] = [dm("d1", "n1"), { roomId: "c1", kind: "crew", title: "Crew", lastMessageAt: null, node: null }, { roomId: "r1", kind: "room", title: "Room", lastMessageAt: null, node: null }, dm("d2", "n2")];
  const { nodes, crews } = askTargets(chats);
  assert.deepEqual(nodes.map((chat) => chat.roomId), ["d1", "d2"]);
  assert.deepEqual(crews.map((chat) => chat.roomId), ["c1"], "rooms with people are not offered: a question about a record goes to a node or a crew");
  assert.equal(ownerChat({ owner: "node", assigneeNodeId: "n2", assigneeRoomId: null }, chats)?.roomId, "d2");
  assert.equal(ownerChat({ owner: "node", assigneeNodeId: null, assigneeRoomId: "c1" }, chats)?.roomId, "c1");
  assert.equal(ownerChat({ owner: "node", assigneeNodeId: "someone-elses", assigneeRoomId: null }, chats), null, "another person's node has no chat of mine");
  assert.equal(ownerChat({ owner: "me", assigneeNodeId: "n1", assigneeRoomId: null }, chats), null);
});

test("the Ask a node button: shown in my own space where Node is offered (a task's page and its side peek), never in a shared space", () => {
  const router = { push() {}, replace() {}, back() {}, forward() {}, refresh() {}, prefetch() {} } as never;
  const render = (shared: boolean) => {
    const client = new QueryClient();
    client.setQueryData(["shell"], { user: { id: "u1" }, space: { id: "s1", shared } });
    client.setQueryData(NODE_SHELF_KEY, shelf);
    return renderToStaticMarkup(
      <AppRouterContext.Provider value={router}>
        <QueryClientProvider client={client}>
          <AskNodeButton subject={{ kind: "task", id: "t1", title: "Launch plan" }} />
        </QueryClientProvider>
      </AppRouterContext.Provider>,
    );
  };
  assert.match(render(false), /aria-label="Ask a node"/);
  assert.equal(render(true), "", "a guest in someone's space has no Nodes tab");
});

test("the slot: the frame mounts on the first /nodes visit only, stays hidden on other tabs, goes with the account; the rail flag only on /nodes", async () => {
  window.history.replaceState(null, "", "/today");
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/api/node/shelf")) return json(shelf);
    if (url.includes("/api/shell")) return json({ user: { id: "u1" }, modules: "", space: { id: "s1", name: "Mira's space", icon: null, primary: true } });
    return json({});
  }) as typeof fetch;
  const router = { push: () => undefined, replace: () => undefined, prefetch: () => undefined, back: () => undefined, forward: () => undefined, refresh: () => undefined };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = (pathname: string) => act(async () => root.render(<AppRouterContext.Provider value={router as never}><PathnameContext.Provider value={pathname}><QueryClientProvider client={client}><NodesSlot /></QueryClientProvider></PathnameContext.Provider></AppRouterContext.Provider>));
  const flag = () => document.documentElement.dataset.codePanel;
  try {
    await render("/today");
    for (let i = 0; i < 10; i++) await wait();
    assert.equal(host.querySelector(".nodes-host"), null, "not before the first visit");
    assert.equal(flag(), undefined);
    window.history.replaceState(null, "", "/nodes");
    await render("/nodes");
    for (let i = 0; i < 40 && !host.querySelector("iframe"); i++) await wait();
    const frame = host.querySelector("iframe");
    assert.ok(frame, "mounted on the first visit");
    assert.equal(flag(), "open", "the sidebar folds to its rail");
    window.history.replaceState(null, "", "/today");
    await render("/today");
    await wait();
    assert.equal(flag(), undefined, "the rail flag goes when the tab is left");
    assert.equal((host.querySelector(".nodes-host") as HTMLElement).hidden, true);
    assert.equal(host.querySelector("iframe"), frame, "kept, the same frame");
    // Another account in this window (or another space): the frame goes, and comes back only with a visit.
    await act(async () => { client.setQueryData(["shell"], { user: { id: "u2" }, modules: "", space: { id: "s9", name: "Sam's space", icon: null, primary: true } }); });
    await wait();
    assert.equal(host.querySelector(".nodes-host"), null);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
    globalThis.fetch = original;
    delete document.documentElement.dataset.codePanel;
    window.history.replaceState(null, "", "/");
  }
});
