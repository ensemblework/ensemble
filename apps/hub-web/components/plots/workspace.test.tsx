import "../ui-test-dom";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
const load = createRequire(import.meta.url);
load.extensions[".css"] = () => undefined;
const { PlotWorkspace } = load("./workspace") as typeof import("./workspace");

(globalThis as { React?: typeof React }).React = React;

const SPACE = "11111111-1111-4111-8111-111111111111";
const tile = { id: "t1", col: 0, row: 0, w: 6, h: 4, chart: "line", title: "Loss by step", xRef: null, yRefs: [] };

type Server = { config: { kind: "workspace"; tiles: unknown[]; datasetIds: string[] }; puts: Array<{ config: { tiles: unknown[] }; _base?: { config: { tiles: unknown[] }; updatedAt: string } }>; holdReads: boolean; role: "owner" | "viewer"; updatedAt?: string };

/** A plots API in memory: the workspace, its saves, and reads that can be held to see what the cache shows. */
function serve(server: Server): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://hub.test");
    const method = init?.method ?? "GET";
    const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
    if (url.pathname === "/api/shell") return json({ user: { id: "u1", name: "Mira" }, space: server.role === "viewer" ? { id: "s1", shared: { role: "viewer", owner: { name: "Sam" } } } : null, modules: "plots" });
    if (url.pathname === "/api/plots") return json({ plots: [] });
    if (url.pathname === "/api/plots/workspace" && method === "PUT") {
      const body = JSON.parse(String(init?.body)) as { config: Server["config"] };
      server.puts.push(body);
      server.config = body.config;
      return json({ workspace: { id: SPACE, title: "Plots", config: body.config, code: "", updatedAt: new Date().toISOString() } });
    }
    if (url.pathname === "/api/plots/workspace") {
      if (server.holdReads) return new Promise<Response>(() => {});
      return json({ workspace: { id: SPACE, title: "Plots", config: server.config, code: "", updatedAt: server.updatedAt ?? new Date().toISOString() } });
    }
    return json({ shares: [], link: null });
  }) as typeof fetch;
}

async function settle(ms = 30) {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
}

async function mount(client: QueryClient): Promise<{ root: Root; host: HTMLElement }> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<QueryClientProvider client={client}><PlotWorkspace /></QueryClientProvider>));
  for (let tries = 0; tries < 50 && !host.querySelector("[data-plot-canvas]"); tries += 1) await settle();
  return { root, host };
}

test("an edit made just before leaving is saved, and coming back shows it, not the copy read on opening", async () => {
  const original = globalThis.fetch;
  const server: Server = { config: { kind: "workspace", tiles: [tile], datasetIds: [] }, puts: [], holdReads: false, role: "owner" };
  globalThis.fetch = serve(server);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  try {
    const first = await mount(client);
    const article = first.host.querySelector<HTMLElement>("[data-plot-tile=t1]");
    assert.ok(article, "the tile is on the canvas");
    await act(async () => article!.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })));
    assert.equal(first.host.querySelector("[data-plot-tile]"), null);
    // Leave at once, before the autosave timer.
    await act(async () => first.root.unmount());
    first.host.remove();
    await settle(50);
    assert.equal(server.puts.length, 1, "the waiting edit was sent on leaving");
    assert.deepEqual(server.puts[0]!.config.tiles, []);

    // Back within the cache's fresh time, with the server slow to answer: the cache holds the saved copy.
    server.holdReads = true;
    const again = await mount(client);
    assert.ok(again.host.querySelector("[data-plot-canvas]"));
    assert.equal(again.host.querySelector("[data-plot-tile]"), null, "the removed tile does not come back");
    await act(async () => again.root.unmount());
    again.host.remove();
  } finally {
    globalThis.fetch = original;
    client.clear();
  }
});

test("a space the person can only view takes no edits and saves nothing", async () => {
  const original = globalThis.fetch;
  const server: Server = { config: { kind: "workspace", tiles: [tile], datasetIds: [] }, puts: [], holdReads: false, role: "viewer" };
  // Another account read the canvas in this tab before: its copy is not shown, and it does not loop.
  window.sessionStorage.setItem("ensemble.plots.workspace", JSON.stringify({ userId: "u1", workspace: { id: SPACE, title: "Plots", config: { kind: "workspace", tiles: [], datasetIds: [] }, code: "", updatedAt: "2026-11-28T00:00:00.000Z" } }));
  globalThis.fetch = serve(server);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  try {
    const view = await mount(client);
    for (let tries = 0; tries < 40 && !(view.host.textContent?.includes("View only") && view.host.querySelector("[data-plot-tile=t1]")); tries += 1) await settle();
    const article = view.host.querySelector<HTMLElement>("[data-plot-tile=t1]")!;
    assert.ok(view.host.textContent?.includes("View only"));
    await act(async () => article.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })));
    await act(async () => article.click());
    assert.ok(view.host.querySelector("[data-plot-tile=t1]"), "Delete does nothing");
    assert.equal(view.host.querySelector("[data-quick-tweak]"), null, "no quick edit");
    assert.equal(view.host.querySelector("[data-tile-resize]"), null, "no resize corner");
    await act(async () => view.root.unmount());
    view.host.remove();
    await settle(50);
    assert.equal(server.puts.length, 0);
  } finally {
    globalThis.fetch = original;
    client.clear();
  }
});

test("a save names the copy the canvas was drawn from, so another device's change read meanwhile ends in a conflict, not an overwrite", async () => {
  const original = globalThis.fetch;
  const second = { ...tile, id: "t2", col: 6, title: "Accuracy" };
  const server: Server = { config: { kind: "workspace", tiles: [tile, second], datasetIds: [] }, puts: [], holdReads: false, role: "owner", updatedAt: "2026-11-28T10:00:00.000Z" };
  globalThis.fetch = serve(server);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  window.sessionStorage.clear();
  try {
    const view = await mount(client);
    for (let tries = 0; tries < 40 && !view.host.querySelector("[data-plot-tile=t2]"); tries += 1) await settle();
    assert.ok(view.host.querySelector("[data-plot-tile=t2]"));
    // Another device removes t2.
    server.config = { kind: "workspace", tiles: [tile], datasetIds: [] };
    server.updatedAt = "2026-11-28T10:05:00.000Z";
    // Here, a tile is nudged and the space is read again before the edit is saved.
    const first = view.host.querySelector<HTMLElement>("[data-plot-tile=t1]")!;
    await act(async () => first.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", shiftKey: true, bubbles: true })));
    await act(async () => { await client.refetchQueries({ queryKey: ["plot-workspace"] }); });
    assert.ok(view.host.querySelector("[data-plot-tile=t2]"), "the read does not wipe the unsaved edit");
    for (let tries = 0; tries < 40 && !server.puts.length; tries += 1) await settle();
    const put = server.puts[0]!;
    assert.equal(put.config.tiles.length, 2);
    assert.equal(put._base?.updatedAt, "2026-11-28T10:00:00.000Z", "the base is the drawn copy, not the one read meanwhile");
    assert.equal(put._base?.config.tiles.length, 2);
    await act(async () => view.root.unmount());
    view.host.remove();
  } finally {
    globalThis.fetch = original;
    client.clear();
  }
});
