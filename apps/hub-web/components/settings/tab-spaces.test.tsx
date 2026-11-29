import "../ui-test-dom";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SpacesTab } from "./tab-spaces";

(globalThis as { React?: typeof React }).React = React;
Object.defineProperty(globalThis, "self", { configurable: true, value: window });

const space = (id: string, name: string, primary = false) => ({ id, name, icon: null, primary, role: null, templateId: null, createdAt: "2026-11-01T00:00:00.000Z" });

async function settle() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
}

async function mount(guest: boolean) {
  const writes: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
    if ((init?.method ?? "GET") !== "GET") writes.push(`${init?.method} ${url.pathname}`);
    if (url.pathname === "/api/spaces") return json({ activeId: "w", account: { sync: false, role: null }, spaces: [space("w", "Work", true), space("h", "Home")] });
    if (url.pathname === "/api/shell") return json({ user: { id: "u", name: "Mira" }, space: guest ? { id: "w", shared: { role: "editor", owner: { name: "Sam" } } } : null });
    return json({ copied: true, sync: true });
  }) as typeof fetch;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<QueryClientProvider client={client}><SpacesTab /></QueryClientProvider>));
  for (let tries = 0; tries < 30 && !host.textContent?.includes("Home"); tries += 1) await settle();
  await settle();
  return {
    host,
    writes,
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
      globalThis.fetch = original;
      client.clear();
    },
  };
}

const button = (label: string) => Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find((node) => node.textContent?.trim() === label);

test("copying or syncing settings asks first, naming the spaces and the keys it replaces", async () => {
  const view = await mount(false);
  try {
    await act(async () => button("Copy")!.click());
    const copy = document.querySelector("[data-replace-spaces]")?.textContent ?? "";
    assert.match(copy, /Work gets Home's theme, models, shortcuts and preferences, and its model keys are replaced/);
    assert.equal(view.writes.length, 0, "nothing is replaced by the first click");
    await act(async () => button("Cancel")!.click());
    assert.equal(view.writes.length, 0);

    const toggle = view.host.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Keep every space in sync"]')!;
    await act(async () => toggle.click());
    assert.match(document.querySelector("[data-replace-spaces]")?.textContent ?? "", /Home gets Work's theme, models, shortcuts and preferences, and its model keys are replaced/);
    assert.equal(view.writes.length, 0);
    await act(async () => button("Keep in sync")!.click());
    await settle();
    assert.deepEqual(view.writes, ["PUT /api/spaces/settings/sync"]);
  } finally {
    await view.done();
  }
});

test("a guest sees no controls that would change the owner's spaces", async () => {
  const view = await mount(true);
  try {
    for (let tries = 0; tries < 20 && view.host.textContent?.includes("Settings across spaces"); tries += 1) await settle();
    assert.doesNotMatch(view.host.textContent ?? "", /Settings across spaces|Keep every space in sync|Copy settings into this space/);
  } finally {
    await view.done();
  }
});
