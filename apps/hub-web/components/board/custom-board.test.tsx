/** @jsxRuntime automatic */
/** @jsxImportSource react */
import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext, SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { compareSave, mergeSaveObject, saveObject } from "@ensemble/shared-types/save-merge";
import { answerSaveChoice, listenSaveChoices, pendingSaveChoice } from "@/lib/save-conflict";
import type { BoardPage, PageBoardRecord } from "@ensemble/shared-types";
import { PeekProvider } from "../shell/peek";
import { ToastProvider } from "../toast";

createRequire(import.meta.url).extensions[".css"] = () => undefined;

(globalThis as { React?: typeof React }).React = React;
globalThis.CSS ??= { escape: (value: string) => value } as typeof CSS;
Object.defineProperty(globalThis, "self", { configurable: true, value: window });
Object.defineProperty(globalThis, "CustomEvent", { configurable: true, value: window.CustomEvent });
class Observer { observe() {} unobserve() {} disconnect() {} }
Object.defineProperty(globalThis, "ResizeObserver", { configurable: true, value: Observer });
// No editor warm-up in tests.
Object.defineProperty(navigator, "connection", { configurable: true, value: { saveData: true } });
const date = "2026-10-28T10:00:00.000Z";
const board: PageBoardRecord = {
  id: "research", title: "Research", description: "Experiments", revision: 1, pageCount: 2,
  createdAt: date, updatedAt: date, tiles: ["count", "distribution"],
  columns: [{ id: "ideas", name: "Ideas", color: "blue" }, { id: "testing", name: "Testing", color: "violet" }],
};
const pages: BoardPage[] = [
  { id: "note1", kind: "page", title: "Lab notes", columnId: "ideas", boardOrder: 0, createdAt: date, updatedAt: date },
  { id: "task1", kind: "task", title: "Run experiment", columnId: "testing", boardOrder: 1, createdAt: date, updatedAt: date },
];

// A task page on the board: shown with the Ensemble board's task card.
const task = { id: "task1", title: "Run experiment", status: "todo", priority: "p0", owner: "agent", people: [], labels: ["lab"], due: null, boardOrder: 1, projectId: null } as unknown as import("@/lib/api").TaskRecord;

function boardStore(record: PageBoardRecord = structuredClone(board)) {
  return { record, preferences: new Map<string, unknown>(), revisions: [] as number[] };
}

async function mount({ viewer = false, editor = false, store = boardStore(), beforeWrite }: {
  viewer?: boolean; editor?: boolean; store?: ReturnType<typeof boardStore>; beforeWrite?: (method: string) => Promise<void>;
} = {}) {
  const { CustomBoard } = await import("./custom-board");
  const pushes: string[] = [], requests: string[] = [];
  let rows = [...pages];
  const realFetch = globalThis.fetch;
  const shell = { user: { id: "u1" }, space: { id: "s1", shared: viewer || editor ? { role: viewer ? "viewer" : "editor", owner: { name: "Owner" } } : null } };
  globalThis.fetch = (async (input, init) => {
    const path = new URL(String(input), "http://localhost").pathname;
    const method = init?.method ?? "GET";
    requests.push(`${method} ${path}`);
    let data: unknown = {};
    if (path === `/api/boards/${store.record.id}` && method === "PATCH") {
      const { revision, tiles } = JSON.parse(String(init?.body));
      store.revisions.push(revision);
      await beforeWrite?.(method);
      if (revision !== store.record.revision) return Response.json({ error: "This board changed in another tab.", code: "BOARD_CONFLICT" }, { status: 409 });
      store.record = { ...store.record, revision: revision + 1, tiles };
      data = { board: store.record };
    } else if (path === `/api/boards/${store.record.id}`) data = { board: store.record, pages: rows };
    else if (path === "/api/preferences") data = { preferences: [...store.preferences].map(([key, value]) => ({ key, value })) };
    else if (path.startsWith("/api/preferences/") && method === "PUT") {
      const key = decodeURIComponent(path.slice("/api/preferences/".length));
      const { value, _base } = JSON.parse(String(init?.body));
      assert.ok(_base, "even a board's first resize is guarded");
      await beforeWrite?.(method);
      const current = { value: store.preferences.get(key) ?? null };
      const result = compareSave(_base, current, { value });
      if (result.conflicts.length) return Response.json({ code: "SAVE_CONFLICT", current, ...result }, { status: 409 });
      const patch = result.patch.value;
      const saved = saveObject(patch) && saveObject(current.value) ? mergeSaveObject(current.value, patch) : patch ?? current.value;
      store.preferences.set(key, saved);
      data = { preference: { id: key, key, value: saved, source: "me", confidence: 1, evidence: [] } };
    }
    else if (path === "/api/pages") data = { pages: [] };
    else if (path === "/api/tasks") data = { tasks: [task] };
    else if (path === "/api/shell") data = shell;
    else if (path === "/api/pages/note1" && method === "DELETE") { rows = rows.filter((page) => page.id !== "note1"); return new Response(null, { status: 204 }); }
    else throw new Error(`Unexpected request: ${method} ${path}`);
    return new Response(JSON.stringify(data), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  client.setQueryData(["boards", store.record.id], { board: store.record, pages: rows });
  client.setQueryData(["pages", "directory"], { pages: [] });
  client.setQueryData(["shell"], shell);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const router = { push: (href: string) => pushes.push(href), replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} };
  await act(async () => root.render(
    <AppRouterContext.Provider value={router}>
      <PathnameContext.Provider value="/board">
        <SearchParamsContext.Provider value={new URLSearchParams({ board: store.record.id })}>
          <QueryClientProvider client={client}><ToastProvider><PeekProvider><CustomBoard id={store.record.id} /></PeekProvider></ToastProvider></QueryClientProvider>
        </SearchParamsContext.Provider>
      </PathnameContext.Provider>
    </AppRouterContext.Provider>,
  ));
  return {
    host, pushes, requests,
    card: (title: string) => [...host.querySelectorAll<HTMLElement>("[data-bdg-card]")].find((node) => node.textContent?.includes(title)),
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
      client.clear();
      globalThis.fetch = realFetch;
    },
  };
}

test("custom boards draw the Ensemble board's cards and columns, and a card opens in the side peek", async () => {
  const board = await mount();
  try {
    assert.equal(board.host.querySelectorAll(".board-column").length, 2, "the shared column");
    const note = board.card("Lab notes")!;
    assert.ok(note.querySelector(".board-card"), "the shared card");
    assert.equal(note.querySelector("a"), null, "no link to the Pages tab");
    assert.equal(note.querySelector("[aria-label^='Move ']"), null, "no separate drag handle");
    assert.ok(note.querySelector("button[aria-label='Delete Lab notes']"), "the hover trash button");
    await act(async () => note.click());
    assert.deepEqual(board.pushes.at(-1), "/board?board=research&peek=note1&kind=page");
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    const taskCard = board.card("Run experiment")!;
    assert.match(taskCard.textContent ?? "", /Agent/, "a task page shows its owner, priority and labels like the Ensemble board");
    assert.match(taskCard.textContent ?? "", /lab/);
    await act(async () => taskCard.click());
    assert.deepEqual(board.pushes.at(-1), "/board?board=research&peek=task1");
  } finally { await board.done(); }
});

test("the trash button moves a page to Trash with Undo; viewers have none", async () => {
  const board = await mount();
  try {
    const button = board.card("Lab notes")!.querySelector<HTMLButtonElement>("button[aria-label='Delete Lab notes']")!;
    await act(async () => { button.click(); await new Promise((resolve) => setTimeout(resolve, 20)); });
    assert.ok(board.requests.includes("DELETE /api/pages/note1"));
    assert.equal(board.card("Lab notes"), undefined, "gone from the board at once");
    assert.match(document.body.textContent ?? "", /Moved to Trash\./);
    assert.ok([...document.body.querySelectorAll("button")].some((node) => node.textContent === "Undo"));
  } finally { await board.done(); }
  const viewer = await mount({ viewer: true });
  try {
    assert.equal(viewer.host.querySelector("button[aria-label^='Delete ']"), null);
    assert.ok(viewer.host.querySelector("[data-board-insight]"), "viewers see the overview");
    assert.equal(viewer.host.querySelector(".tgrip, .tresize, [data-tile-options]"), null);
  } finally { await viewer.done(); }
});


const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 12)); });
function gate() {
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  return { waiting, release };
}
function spans(host: HTMLElement) {
  return [...host.querySelectorAll<HTMLElement>("[data-board-insight]")].map((node) =>
    `${node.dataset.boardInsight}:${node.style.gridColumn.slice(5)}x${node.style.gridRow.slice(5)}`);
}
async function arrow(host: HTMLElement, tile: string, control: string, key: string) {
  const button = host.querySelector<HTMLElement>(`[data-board-insight="${tile}"] ${control}`);
  assert.ok(button, `${tile} has ${control}`);
  await act(async () => { button.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
  await settle();
}

test("rapid custom board moves and resizes persist together across reloads, isolated from other boards", async () => {
  const store = boardStore({ ...board, tiles: ["count", "flow", "recent"] });
  const held = gate();
  const view = await mount({ store, editor: true, beforeWrite: () => held.waiting });
  try {
    await settle();
    await arrow(view.host, "count", ".tgrip", "ArrowRight");
    await arrow(view.host, "count", ".tresize", "ArrowDown");
    await arrow(view.host, "count", ".tgrip", "ArrowRight");
    await arrow(view.host, "count", ".tresize", "ArrowRight");
    assert.deepEqual(spans(view.host), ["flow:4x2", "recent:4x2", "count:5x3"]);
    assert.deepEqual(store.record.tiles, ["count", "flow", "recent"]);
    held.release();
    await settle();
    assert.deepEqual(store.revisions, [1, 2]);
  } finally { held.release(); await view.done(); }
  const reloaded = await mount({ store });
  try { await settle(); assert.deepEqual(spans(reloaded.host), ["flow:4x2", "recent:4x2", "count:5x3"]); }
  finally { await reloaded.done(); }
  const fresh = boardStore({ ...board, id: "another" });
  fresh.preferences = store.preferences;
  const other = await mount({ store: fresh });
  try { await settle(); assert.deepEqual(spans(other.host), ["count:6x2", "distribution:6x2"]); }
  finally { await other.done(); }
});

test("a concurrent reorder is kept on conflict, while independent size changes merge into queued edits", async () => {
  const store = boardStore();
  const key = "board.research.overview";
  store.preferences.set(key, { sizes: { count: { c: 6, r: 2 }, distribution: { c: 6, r: 2 } } });
  const held = gate();
  const view = await mount({ store, beforeWrite: () => held.waiting });
  try {
    await settle();
    await arrow(view.host, "count", ".tresize", "ArrowDown");
    await arrow(view.host, "count", ".tresize", "ArrowRight");
    await arrow(view.host, "count", ".tgrip", "ArrowRight");
    // A second editor changes the other tile's width and replaces a tile while both writes are in flight.
    store.preferences.set(key, { sizes: { count: { c: 6, r: 2 }, distribution: { c: 5, r: 2 } } });
    store.record = { ...store.record, revision: 2, tiles: ["recent", "distribution", "count"] };
    held.release();
    await settle();
    assert.deepEqual(spans(view.host), ["recent:4x2", "distribution:5x2", "count:7x3"]);
    assert.match(document.body.textContent ?? "", /This board changed in another tab/);
  } finally { held.release(); await view.done(); }
});

test("two first resizes from different editors ask which size to keep", async () => {
  const store = boardStore(), held = gate();
  const view = await mount({ store, beforeWrite: () => held.waiting });
  let conflicts = 0;
  const stop = listenSaveChoices(() => {
    if (pendingSaveChoice()) { conflicts++; answerSaveChoice("saved"); }
  });
  try {
    await settle();
    await arrow(view.host, "count", ".tresize", "ArrowRight");
    store.preferences.set("board.research.overview", { sizes: { count: { c: 5, r: 2 } } });
    held.release();
    await settle();
    assert.equal(conflicts, 1);
    assert.deepEqual(spans(view.host), ["count:5x2", "distribution:6x2"]);
  } finally { stop(); held.release(); await view.done(); }
});
