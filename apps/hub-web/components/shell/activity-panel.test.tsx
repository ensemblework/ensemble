import "../ui-test-dom.js";
import React, { act } from "react";
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ActivityControls } from "./activity-panel";
(globalThis as { React?: typeof React }).React = React;
// next/link schedules its prefetch with self.requestIdleCallback; the panel links to Runs.
Object.defineProperty(globalThis, "self", { configurable: true, value: window });
// next/link schedules its prefetch with self.requestIdleCallback; the panel links to Runs.
Object.defineProperty(globalThis, "self", { configurable: true, value: window });

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const wait = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });

test("one Stop everything control: it stops work and holds new runs, then the pill reads Paused and the same button resumes", async () => {
  const state = { paused: false, calls: [{ id: "a1", kind: "assistant", label: "Plan my day", model: "m", detail: null, startedAt: new Date().toISOString() }], running: [], waiting: [], queued: [] };
  const posts: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === "POST") {
      posts.push(url.replace(/^.*\/api\//, "/api/"));
      if (url.endsWith("/api/agent/pause")) { state.paused = true; state.calls = []; return json({ stopped: 1, cancelled: 0 }); }
      if (url.endsWith("/api/agent/resume")) { state.paused = false; return json({ ok: true }); }
      return json({});
    }
    if (url.includes("/api/agent/state")) return json(state);
    if (url.includes("/api/shell")) return json({ user: { id: "u1" }, modules: "runs,workspace", space: null });
    return json({});
  }) as typeof fetch;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><ActivityControls /></QueryClientProvider>));
    for (let i = 0; i < 20 && !/Working/.test(host.textContent ?? ""); i++) await wait();
    const buttons = () => [...host.querySelectorAll<HTMLButtonElement>("button")];
    assert.equal(buttons().length, 1, "the pill alone: no separate pause button beside it");
    await act(async () => buttons()[0]!.click());
    const panel = host.querySelector("[data-activity-panel]")!;
    assert.ok(panel);
    assert.doesNotMatch(panel.textContent ?? "", /kill switch|Pause/i);
    const foot = () => [...panel.querySelectorAll<HTMLButtonElement>(".activity-foot button")].filter((button) => !button.getAttribute("aria-label")?.startsWith("About"));
    assert.deepEqual(foot().map((button) => button.textContent?.trim()), ["Stop everything"]);
    await act(async () => foot()[0]!.click());
    for (let i = 0; i < 20 && !/Paused/.test(host.querySelector(".activity-pill")?.textContent ?? ""); i++) await wait();
    assert.deepEqual(posts, ["/api/agent/pause"], "stops running work and holds new runs, as the kill switch did");
    assert.match(host.querySelector(".activity-pill")?.textContent ?? "", /Paused/);
    assert.deepEqual(foot().map((button) => button.textContent?.trim()), ["Resume"]);
    await act(async () => foot()[0]!.click());
    for (let i = 0; i < 20 && posts.length < 2; i++) await wait();
    assert.deepEqual(posts, ["/api/agent/pause", "/api/agent/resume"]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
    globalThis.fetch = original;
  }
});

for (const shared of [false, true]) test(shared ? "in a space shared with you, a node's rows open your own space on its chat, not the tab that space lacks" : "a node's turn and its run show the node's face and name, and open its chat in the Nodes tab", async () => {
  const now = new Date().toISOString();
  const atlas = { id: "n1", name: "Atlas", avatar: { shape: "hex", color: "#E07A5F", eyes: "dot" } };
  const state = {
    paused: false,
    calls: [
      { id: "assistant:c1", kind: "assistant", label: "Atlas is working", detail: "Find flights to Lisbon", model: "m", startedAt: now, href: "/nodes/r/room1", node: atlas },
      { id: "assistant:c2", kind: "assistant", label: "Assistant is thinking", detail: "Plan my day", model: "m", startedAt: now },
    ],
    running: [{ id: "j1", taskId: "t1", title: "Compare the vendors", priority: "p2", kind: "research", status: "running", position: null, model: "m", progress: "Reading", startedAt: now, node: { ...atlas, paused: false }, href: "/nodes/r/room1" }],
    waiting: [],
    queued: [],
  };
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/api/agent/state")) return json(state);
    if (url.includes("/api/node/shelf")) return json({ nodeUrl: "https://node.example.test", nodes: [], total: 1, needsYou: 0, working: 1 });
    if (url.includes("/api/shell")) return json({ user: { id: "u1" }, modules: "runs,workspace", space: shared ? { id: "s2", name: "Lee's space", icon: null, primary: false, shared: { owner: { id: "lee", name: "Lee", initials: "L" }, role: "editor" } } : null });
    return json({});
  }) as typeof fetch;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><ActivityControls /></QueryClientProvider>));
    for (let i = 0; i < 20 && !/Working/.test(host.textContent ?? ""); i++) await wait();
    for (let i = 0; i < 20 && !client.getQueryData(["node-shelf"]) && !shared; i++) await wait();
    await act(async () => host.querySelector<HTMLButtonElement>(".activity-pill")!.click());
    const panel = host.querySelector("[data-activity-panel]")!;
    const sections = [...panel.querySelectorAll("section")].map((section) => ({ title: section.querySelector("h3")?.firstChild?.textContent, rows: [...section.querySelectorAll(".activity-row-title")].map((row) => row.textContent) }));
    assert.deepEqual(sections, [
      { title: "Nodes", rows: ["Atlas is working"] },
      { title: "Model calls", rows: ["Assistant: Assistant is thinking"] },
      { title: "Agent tasks", rows: ["Compare the vendors"] },
    ]);
    const links = [...panel.querySelectorAll<HTMLAnchorElement>("a.activity-row-main")];
    assert.deepEqual(links.map((link) => [link.getAttribute("href"), link.querySelector(".activity-row-title")?.textContent]), [["/nodes/r/room1", "Atlas is working"], ["/nodes/r/room1", "Compare the vendors"]]);
    if (shared) {
      const switched: string[] = [];
      const oldFetch = globalThis.fetch;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("/api/spaces/") && init?.method === "POST") { switched.push(url.replace(/^.*\/api\//, "/api/")); return json({ activeId: "own" }); }
        if (url.includes("/api/spaces")) return json({ activeId: "s2", account: { sync: false, role: null }, spaces: [{ id: "own", name: "Mira's space", icon: null, primary: true, role: null, templateId: null, createdAt: now }] });
        return oldFetch(input, init);
      }) as typeof fetch;
      try {
        await act(async () => links[0]!.click());
        for (let i = 0; i < 20 && !switched.length; i++) await wait();
        // Your own space opens (lib/spaces.ts then loads /nodes/r/room1 there); the click never follows the bare link.
        assert.deepEqual(switched, ["/api/spaces/own/switch"]);
        assert.equal(window.location.pathname, "/", "not taken to a /nodes page of the shared space");
      } finally {
        globalThis.fetch = oldFetch;
      }
      return;
    }
    assert.ok(links.every((link) => link.querySelector(".activity-row-icon .node-face")), "each node row shows its face, not an icon");
    assert.match(links[1]!.textContent ?? "", /Atlas · Reading/);
    assert.equal(panel.querySelector<HTMLButtonElement>('button[aria-label="Stop Atlas"]') !== null, true);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
    globalThis.fetch = original;
  }
});
