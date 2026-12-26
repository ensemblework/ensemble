import "./ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { api, type AgentState } from "@/lib/api";
import { fileListOrRecord } from "@/lib/api-files";
import { INVALIDATES, LiveProvider, refreshActedKey, useLive } from "./live";

(globalThis as { React?: typeof React }).React = React;
Object.defineProperty(globalThis, "CustomEvent", { configurable: true, value: window.CustomEvent });

class TestEvents {
  static current: TestEvents;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  listeners = new Map<string, Array<(event: { data: string }) => void>>();
  constructor() { TestEvents.current = this; }
  addEventListener(name: string, handler: (event: { data: string }) => void) {
    this.listeners.set(name, [...this.listeners.get(name) ?? [], handler]);
  }
  emit(name: string, data: unknown) {
    for (const listener of this.listeners.get(name) ?? []) listener({ data: JSON.stringify(data) });
  }
  close() {}
}

const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 90)); });

function Probe() {
  const { working, setWorking } = useLive();
  const state = useQuery({ queryKey: ["agent-state"], queryFn: api.agentState });
  return <><button onClick={() => setWorking("Reading this conversation")}>Local turn</button><output data-working>{working}</output><output data-calls>{state.data?.calls.map(row => row.id).join(",")}</output></>;
}

test("lifecycle events reconcile activity without replacing another conversation's local status", async () => {
  const oldEvents = globalThis.EventSource;
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: TestEvents });
  const oldTicket = api.eventsTicket;
  const oldState = api.agentState;
  let fetches = 0;
  let snapshot: AgentState = { paused: false, calls: [], running: [], waiting: [], queued: [] };
  api.eventsTicket = async () => ({ ticket: "test-ticket" });
  api.agentState = async () => { fetches++; return snapshot; };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><LiveProvider><Probe /></LiveProvider></QueryClientProvider>));
    await act(async () => TestEvents.current.onopen?.());
    await settle();
    assert.ok(fetches >= 2, "opening the stream reconciles any lifecycle change missed during connection");
    await act(async () => host.querySelector("button")!.click());
    await act(async () => TestEvents.current.emit("assistant.frame", { conversationId: "another-chat", frame: { type: "status", text: "Another conversation's tool" } }));
    assert.equal(host.querySelector("[data-working]")!.textContent, "Reading this conversation");
    const call = (id: string) => ({ id, kind: "assistant", label: "Working", startedAt: "2026-01-01T00:00:00Z" });
    snapshot = { ...snapshot, calls: [call("first"), call("second")] };
    const before = fetches;
    await act(async () => {
      TestEvents.current.emit("activity.changed", { id: "first", phase: "started" });
      TestEvents.current.emit("activity.changed", { id: "first", phase: "updated" });
      TestEvents.current.emit("activity.changed", { id: "second", phase: "started" });
    });
    await settle();
    assert.equal(fetches, before + 1, "nearby lifecycle events share one refetch");
    assert.equal(host.querySelector("[data-calls]")!.textContent, "first,second");
    snapshot = { ...snapshot, calls: [call("second")] };
    await act(async () => TestEvents.current.emit("activity.changed", { id: "first", phase: "ended" }));
    await settle();
    assert.equal(host.querySelector("[data-calls]")!.textContent, "second", "one ended turn cannot clear another active turn");
    assert.equal(host.querySelector("[data-working]")!.textContent, "Reading this conversation");
    snapshot = { ...snapshot, calls: [] };
    await act(async () => TestEvents.current.onopen?.());
    await settle();
    assert.equal(host.querySelector("[data-calls]")!.textContent, "", "reconnection repairs a missed terminal event");
  } finally {
    await act(async () => root.unmount());
    client.clear(); host.remove();
    api.eventsTicket = oldTicket;
    api.agentState = oldState;
    Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: oldEvents });
  }
});

test("a task changed anywhere, an undo or an assistant change refreshes Today's tiles", () => {
  const has = (event: string, key: string) => (INVALIDATES[event] ?? []).some((row) => row[0] === key);
  for (const event of ["task", "undo.changed", "assistant.acted"]) assert.equal(has(event, "desk-live"), true, event);
  assert.equal(has("undo.changed", "preferences"), true, "an undone tile layout change shows at once");
});

test("a file added, edited or moved to Trash anywhere refreshes the file lists and records, never bytes or thumbnails", () => {
  assert.equal(INVALIDATES.documents, undefined, "a prefix would reach every file's bytes too");
  for (const key of [["files", ""], ["files", "budget"], ["files", "one", "f1"]]) assert.equal(fileListOrRecord(key), true, JSON.stringify(key));
  for (const key of [["files", "original", "f1", "sha"], ["files", "thumb", "f1", "sha"], ["files", "import-sources"], ["pages"]]) assert.equal(fileListOrRecord(key), false, JSON.stringify(key));
});

test("an assistant or editor change that names files refreshes lists and records, never originals or thumbnails", async () => {
  const client = new QueryClient();
  const keys = [["files", ""], ["files", "one", "f1"], ["files", "original", "f1", "sha"], ["files", "thumb", "f1", "sha"], ["pages"]];
  for (const key of keys) client.setQueryData(key, { ok: true });
  refreshActedKey(client, "files");
  refreshActedKey(client, "pages");
  await new Promise((resolve) => setTimeout(resolve, 200));
  const stale = (key: unknown[]) => client.getQueryState(key)?.isInvalidated ?? false;
  assert.equal(stale(["files", ""]), true);
  assert.equal(stale(["files", "one", "f1"]), true);
  assert.equal(stale(["files", "original", "f1", "sha"]), false, "an original is cached by hash");
  assert.equal(stale(["files", "thumb", "f1", "sha"]), false, "a thumbnail is cached by hash");
  assert.equal(stale(["pages"]), true, "other keys refresh as before");
  client.clear();
});

test("the Nodes shelf is read again when a turn or a run starts or ends, once a burst settles, never for a step in between", async () => {
  const { shelfMoved, SHELF_WAIT_MS } = await import("./live");
  assert.equal(shelfMoved({ id: "assistant:c1", phase: "started" }), true);
  assert.equal(shelfMoved({ id: "job:j1", phase: "ended" }), true);
  assert.equal(shelfMoved({ id: "assistant:c1", phase: "updated" }), false, "a tool step");
  assert.equal(shelfMoved({ id: "model:m1", phase: "started" }), false, "a model call inside a turn");
  assert.equal(shelfMoved({ phase: "started" }), false);
  const oldEvents = globalThis.EventSource;
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: TestEvents });
  const oldTicket = api.eventsTicket;
  const oldState = api.agentState;
  api.eventsTicket = async () => ({ ticket: "test-ticket" });
  api.agentState = async () => ({ paused: false, calls: [], running: [], waiting: [], queued: [] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  client.setQueryData(["node-shelf"], { nodeUrl: null, nodes: [], total: 0, needsYou: 0, working: 0 });
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  const stale = () => client.getQueryState(["node-shelf"])?.isInvalidated ?? false;
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><LiveProvider><Probe /></LiveProvider></QueryClientProvider>));
    await act(async () => TestEvents.current.onopen?.());
    await act(async () => { for (let i = 0; i < 5; i++) TestEvents.current.emit("activity.changed", { id: "assistant:c1", phase: "updated" }); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, SHELF_WAIT_MS + 200)); });
    assert.equal(stale(), false, "tool steps leave the shelf alone");
    await act(async () => {
      TestEvents.current.emit("activity.changed", { id: "assistant:c1", phase: "started" });
      TestEvents.current.emit("activity.changed", { id: "job:j1", phase: "ended" });
    });
    await settle();
    assert.equal(stale(), false, "a burst waits before one read");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, SHELF_WAIT_MS)); });
    assert.equal(stale(), true);
  } finally {
    await act(async () => root.unmount());
    client.clear(); host.remove();
    api.eventsTicket = oldTicket;
    api.agentState = oldState;
    Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: oldEvents });
  }
});

test("a long burst of turns and runs cannot put the shelf off: a read within the wait of the first event, and one after the last", async () => {
  const { invalidateThrottled } = await import("@/lib/invalidate");
  const client = new QueryClient();
  const reads: number[] = [];
  const start = Date.now();
  client.invalidateQueries = (async () => { reads.push(Date.now() - start); }) as typeof client.invalidateQueries;
  // An event every 40 ms for 400 ms, with a 100 ms wait.
  for (let at = 0; at <= 400; at += 40) {
    invalidateThrottled(client, ["throttle-test"], 100);
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  await new Promise((resolve) => setTimeout(resolve, 350));
  assert.ok(reads[0]! < 200, `first read ${reads[0]} ms after the first event`);
  assert.ok(reads.length >= 4, `read every wait while the burst lasts: ${reads.join(", ")}`);
  const last = reads.at(-1)!;
  assert.ok(last >= 400, `a read after the last event: ${reads.join(", ")}`);
  const settled = reads.length;
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal(reads.length, settled, "then nothing more");
});

test("a write no writer announced refreshes the screens that show it: Needs me, a page, the Agents tab and the open chat", async () => {
  const { ASSISTANT_CHANGED_EVENT, MODEL_KEYS, keysForModels } = await import("@/lib/live-models");
  const has = (models: string[], key: string) => keysForModels(models).some((entry) => entry[0] === key);
  assert.ok(has(["agentDecision"], "decisions") && has(["approval"], "node-approvals"), "a new request shows in Needs me");
  assert.ok(has(["taskPage"], "page") && has(["task"], "desk-live"), "pages and Today");
  assert.ok(has(["workspaceJob"], "code-threads") && has(["run"], "runs"), "the Agents tab and Runs");
  assert.ok(has(["assistantMessage"], "assistant-chats"));
  assert.equal(keysForModels(["task", "task"]).length, MODEL_KEYS.task!.length, "each key once");
  assert.deepEqual(keysForModels(["not-a-model"]), []);
  const oldEvents = globalThis.EventSource;
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: TestEvents });
  const oldTicket = api.eventsTicket;
  const oldState = api.agentState;
  api.eventsTicket = async () => ({ ticket: "test-ticket" });
  api.agentState = async () => ({ paused: false, calls: [], running: [], waiting: [], queued: [] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  client.setQueryData(["decisions"], { decisions: [] });
  client.setQueryData(["page", "p1"], { id: "p1" });
  client.setQueryData(["settings"], {});
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  const stale = (key: unknown[]) => client.getQueryState(key)?.isInvalidated ?? false;
  const chats: unknown[] = [];
  const onChat = (event: Event) => chats.push((event as CustomEvent).detail);
  window.addEventListener(ASSISTANT_CHANGED_EVENT, onChat);
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><LiveProvider><Probe /></LiveProvider></QueryClientProvider>));
    await act(async () => TestEvents.current.onopen?.());
    await settle();
    await act(async () => TestEvents.current.emit("changed", { models: ["agentDecision", "taskPage", "assistantMessage"], ids: ["p1", "m1"] }));
    await settle();
    assert.equal(stale(["decisions"]), true);
    assert.equal(stale(["page", "p1"]), true);
    assert.equal(stale(["settings"]), false, "only what the models show");
    assert.equal(chats.length, 1, "the open chat is told");
    await act(async () => TestEvents.current.emit("changed", "not a frame"));
  } finally {
    window.removeEventListener(ASSISTANT_CHANGED_EVENT, onChat);
    await act(async () => root.unmount());
    client.clear(); host.remove();
    api.eventsTicket = oldTicket;
    api.agentState = oldState;
    Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: oldEvents });
  }
});
