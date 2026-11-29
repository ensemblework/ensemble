/** @jsxRuntime automatic */
/** @jsxImportSource react */
import "../ui-test-dom.js";
import { setTestUrl } from "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type { DeskLive } from "@/lib/api";

createRequire(import.meta.url).extensions[".css"] = () => undefined;
(globalThis as { React?: typeof React }).React = React;
Object.defineProperty(globalThis, "self", { configurable: true, value: window });
window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as unknown as typeof window.matchMedia;

const router = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} };
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

function live(repos: DeskLive["repos"]): DeskLive {
  return {
    today: "2026-11-29", tasks: [], deliverables: [], people: [], meetings: [], artifacts: [], reminders: [], slots: [], holidays: [],
    attendance: { present: 0, absent: 0 }, objectives: [], deploys: [], parts: [], tests: [], citations: [], grading: [], repos, projects: [], limitation: [], countdowns: [],
  };
}

async function waitFor(check: () => boolean) {
  for (let count = 0; count < 100; count++) {
    if (check()) return;
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
  }
  assert.ok(check(), document.body.textContent ?? "condition was not met");
}

/** The Repos tab as the space's owner (no shared space) or as someone it is shared with. */
async function reposTab(space: unknown, repos: DeskLive["repos"]) {
  const { ContextLens } = await import("./context-lens");
  setTestUrl("http://localhost/context?tab=repos");
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const path = new URL(String(input), "http://localhost").pathname;
    if (path === "/api/shell") return json({ modules: "", user: { name: "Mira" }, activeTemplateId: "mkt.branch-desk", onboardingTemplateId: "branch-desk", space });
    if (path === "/api/preferences") return json({ preferences: [] });
    if (path === "/api/desk/live") return json(live(repos));
    return json({});
  }) as typeof fetch;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<AppRouterContext.Provider value={router as never}><QueryClientProvider client={client}><ContextLens deskId="branch" state="empty" initialTab="repos" /></QueryClientProvider></AppRouterContext.Provider>));
  await waitFor(() => Boolean(host.querySelector('[data-lens-panel="repos"]')) && (host.textContent ?? "").includes("Repos"));
  // Let the shell's space settle before reading what is offered.
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
  return {
    host,
    close: async () => {
      await act(async () => root.unmount());
      client.clear();
      host.remove();
      globalThis.fetch = original;
    },
  };
}

const REPOS = [{ id: "r1", fullName: "fieldnote/relay" }] as DeskLive["repos"];
const editor = { shared: { role: "editor", owner: { name: "Ana" } } };

/** What the Repos tab offers, read once the repositories have loaded. */
async function offered(space: unknown, repos: DeskLive["repos"], ready: (text: string) => boolean) {
  const view = await reposTab(space, repos);
  try {
    await waitFor(() => ready(view.host.textContent ?? ""));
    return { plus: Boolean(view.host.querySelector('button[aria-label="Add to Repos"]')), text: view.host.textContent ?? "" };
  } finally { await view.close(); }
}

test("only the space's owner is offered Add repository on the Repos tile", async () => {
  const owner = await offered(null, REPOS, (text) => text.includes("fieldnote/relay"));
  const shared = await offered(editor, REPOS, (text) => text.includes("fieldnote/relay"));
  assert.equal(owner.plus, true, "the owner adds from the tile's +");
  assert.equal(shared.plus, false, "an editor would be refused by POST /api/repos");
});

test("an empty Repos tile offers Add repository to the owner only", async () => {
  const owner = await offered(null, [], (text) => text.includes("Nothing in repos yet"));
  const shared = await offered(editor, [], (text) => text.includes("Nothing in repos yet"));
  assert.match(owner.text, /Add repository/);
  assert.doesNotMatch(shared.text, /Add repository/);
});
