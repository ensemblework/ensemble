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
import type { DeskId } from "./desks";
import { ToastProvider } from "../toast";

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

async function openLens({
  space = null, repos = [], tab = "overview", deskId = "branch", saved = new Map(), failWrite = false,
}: {
  space?: unknown; repos?: DeskLive["repos"]; tab?: "overview" | "repos"; deskId?: DeskId; saved?: Map<string, boolean>; failWrite?: boolean;
} = {}) {
  const { ContextLens } = await import("./context-lens");
  setTestUrl(`http://localhost/context?tab=${tab}`);
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), "http://localhost").pathname;
    if (path === "/api/shell") return json({ modules: "", user: { id: "mira", name: "Mira" }, space });
    if (path === "/api/preferences") return json({ preferences: Array.from(saved, ([key, value]) => ({ key, value })) });
    if (path.startsWith("/api/preferences/") && init?.method === "PUT") {
      if (failWrite) return Response.json({ error: "Could not save your preference." }, { status: 500 });
      const key = decodeURIComponent(path.slice("/api/preferences/".length));
      const { value } = JSON.parse(String(init.body));
      saved.set(key, value);
      return json({ preference: { key, value } });
    }
    if (path === "/api/people") return json({ people: [] });
    if (path === "/api/widgets/feed") return json({ projects: [] });
    if (path === "/api/desk/live") return json(live(repos));
    return json({});
  }) as typeof fetch;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<AppRouterContext.Provider value={router as never}><QueryClientProvider client={client}><ToastProvider><ContextLens deskId={deskId} state="empty" initialTab={tab} /></ToastProvider></QueryClientProvider></AppRouterContext.Provider>));
  await waitFor(() => Boolean(host.querySelector(`[data-lens-panel="${tab}"]`)) && client.getQueryState(["shell"])?.status === "success");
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
  const view = await openLens({ space, repos, tab: "repos" });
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

const dismissButton = (host: HTMLElement) => host.querySelector<HTMLButtonElement>('button[aria-label="Dismiss Get started"]');
const customizeButton = (host: HTMLElement) => host.querySelector<HTMLButtonElement>('button[title="Add a tab"]')!;
const restoreButton = () => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((button) => button.textContent === "Show Get started on Overview");

test("dismissing Get started clears the row on reload and customization restores its actions", async () => {
  const saved = new Map<string, boolean>();
  const space = { id: "work" };
  const first = await openLens({ space, saved });
  try {
    await waitFor(() => Boolean(dismissButton(first.host)));
    const dismiss = dismissButton(first.host)!;
    dismiss.focus();
    await act(async () => dismiss.click());
    await waitFor(() => !first.host.querySelector("[data-lens-start]"));
    assert.doesNotMatch(first.host.textContent!, /Get started/);
    assert.equal(document.activeElement, customizeButton(first.host));
    assert.deepEqual([...saved], [["ui.context.get-started.dismissed.work.branch", true]]);
  } finally { await first.close(); }

  const reopened = await openLens({ space, saved, repos: REPOS });
  try {
    await waitFor(() => reopened.host.textContent!.includes("fieldnote/relay"));
    assert.doesNotMatch(reopened.host.textContent!, /Get started/, "a populated tile returns even while the strip stays dismissed");
    const customize = customizeButton(reopened.host);
    customize.focus();
    await act(async () => customize.click());
    assert.ok(restoreButton());
    await act(async () => restoreButton()!.click());
    await waitFor(() => Boolean(dismissButton(reopened.host)));
    assert.equal(document.activeElement, customize);
    assert.deepEqual([...saved.values()], [false]);

    await act(async () => customize.click());
    assert.equal(restoreButton(), undefined, "the dialog only offers restore when dismissed");
    await act(async () => document.querySelector<HTMLButtonElement>('[role="dialog"] [aria-label="Close"]')!.click());
    const addPerson = reopened.host.querySelector<HTMLButtonElement>('button[data-start="people"]')!;
    await act(async () => addPerson.click());
    assert.equal(window.location.search, "?tab=people");
  } finally { await reopened.close(); }
});

test("the dismissal is personal to the space and desk and leaves shared-space actions read-only", async () => {
  const saved = new Map([["ui.context.get-started.dismissed.work.branch", true]]);
  for (const [spaceId, deskId] of [["home", "branch"], ["work", "semester"]] as const) {
    const view = await openLens({ space: { id: spaceId, ...editor }, deskId, saved });
    try {
      await waitFor(() => Boolean(view.host.querySelector('[data-start="people"][data-static]')));
      assert.ok(dismissButton(view.host));
      assert.equal(view.host.querySelector("button[data-start]"), null);
    } finally { await view.close(); }
  }

  const shared = await openLens({ space: { id: "work", ...editor }, saved });
  try {
    await waitFor(() => !customizeButton(shared.host).disabled);
    await act(async () => customizeButton(shared.host).click());
    assert.equal(dismissButton(shared.host), null);
    await act(async () => restoreButton()!.click());
    await waitFor(() => Boolean(shared.host.querySelector('[data-start="people"][data-static]')));
    assert.equal(shared.host.querySelector("button[data-start]"), null);
  } finally { await shared.close(); }
});

test("a failed dismissal restores the strip and reports the save failure", async () => {
  const view = await openLens({ failWrite: true });
  try {
    await waitFor(() => Boolean(dismissButton(view.host)));
    await act(async () => dismissButton(view.host)!.click());
    await waitFor(() => view.host.textContent!.includes("Could not save your preference."));
    assert.ok(dismissButton(view.host));
    assert.equal(document.activeElement, customizeButton(view.host));
  } finally { await view.close(); }
});
