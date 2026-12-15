import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api, type NodeSessionRow } from "@/lib/api";
import { ToastProvider } from "../toast.js";
import { HandToNodePicker, NodeSessionView, NodeSessionsGroup } from "./node-sessions.js";

(globalThis as { React?: typeof React }).React = React;
Object.defineProperty(globalThis, "self", { configurable: true, value: window });

const row: NodeSessionRow = {
  id: "session-1", title: "Update the changelog", agent: "claude-code", agentName: "Claude Code", model: "claude-sonnet", status: "idle", lastStatus: "succeeded",
  computer: "Laptop", deviceId: "device-1", folder: "/repo", summary: "Wrote the 0.4 entry.", runs: 2, lastActiveAt: new Date().toISOString(),
  node: { id: "node-1", slug: "scout", name: "Scout", avatar: { shape: "orb" }, paused: false }, href: "/nodes/r/room-1", room: { id: "room-1", kind: "dm", title: "Scout" },
};

async function mount(element: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<QueryClientProvider client={client}><ToastProvider>{element}</ToastProvider></QueryClientProvider>));
  const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  await settle();
  return {
    host,
    settle,
    button: (text: RegExp) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((button) => text.test((button.textContent ?? "").trim()) || text.test(button.getAttribute("aria-label") ?? "")),
    async done() {
      await act(async () => root.unmount());
      host.remove();
      client.clear();
    },
  };
}

function type(field: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
  setter.call(field, value);
  field.dispatchEvent(new window.Event("input", { bubbles: true }));
}

test("the Nodes group lists each node's sessions with the node's face and opens one", async () => {
  const opened: string[] = [];
  const view = await mount(<NodeSessionsGroup rows={[row, { ...row, id: "session-2", title: "Fix the flaky test", status: "working" }]} selected="session-2" onOpen={(picked) => opened.push(picked.id)} />);
  try {
    const rows = [...view.host.querySelectorAll<HTMLButtonElement>('[data-testid="node-session"]')];
    assert.equal(rows.length, 2);
    assert.match(rows[0]!.textContent ?? "", /Update the changelog.*Scout/);
    assert.ok(rows[0]!.querySelector("svg.node-face"), "each row carries the node's face");
    assert.equal(rows[1]!.getAttribute("aria-current"), "true");
    assert.match(view.host.textContent ?? "", /1 working/);
    await act(async () => rows[0]!.click());
    assert.deepEqual(opened, ["session-1"]);
  } finally {
    await view.done();
  }
  const none = await mount(<NodeSessionsGroup rows={[]} selected={null} onOpen={() => {}} />);
  try {
    assert.equal(none.host.querySelector('[data-testid="code-node-sessions"]'), null, "no node sessions, no group");
  } finally {
    await none.done();
  }
});

test("a node's session reads only: Stop tells the node, and Continue makes it a thread of the person's own", async () => {
  const originals = { nodeSession: api.nodeSession, stopNodeSession: api.stopNodeSession, continueNodeSession: api.continueNodeSession };
  const stopped: string[] = [];
  const continued: Array<[string, string]> = [];
  api.nodeSession = async () => ({ session: { id: "session-1", runs: [{ jobId: "job-1", title: "Changelog", prompt: "Write the 0.4 entry", status: "succeeded", summary: "Done", error: null, createdAt: new Date().toISOString(), finishedAt: null }] } });
  api.stopNodeSession = async (id: string) => { stopped.push(id); return { ok: true }; };
  api.continueNodeSession = async (id: string, message: string) => { continued.push([id, message]); return { thread: { id: "thread-9", title: "Update the changelog", createdAt: "", updatedAt: "" }, jobId: "job-2" }; };
  const threads: string[] = [];
  try {
    const working = await mount(<NodeSessionView row={{ ...row, status: "working" }} onThread={(id) => threads.push(id)} onClose={() => {}} />);
    try {
      assert.match(working.host.textContent ?? "", /Scout manages this session/);
      assert.match(working.host.textContent ?? "", /Write the 0\.4 entry/, "its recent turns show");
      assert.equal(working.host.querySelector("textarea")?.disabled, true, "nothing is sent into a session the node is working in");
      await act(async () => working.button(/^Stop$/)!.click());
      await working.settle();
      assert.deepEqual(stopped, ["session-1"]);
    } finally {
      await working.done();
    }
    const idle = await mount(<NodeSessionView row={row} onThread={(id) => threads.push(id)} onClose={() => {}} />);
    try {
      assert.equal(idle.button(/^Stop$/), undefined, "an idle session has nothing to stop");
      await act(async () => type(idle.host.querySelector("textarea")!, "Add the 0.5 entry too"));
      await act(async () => idle.button(/^Continue here$/)!.click());
      await idle.settle();
      assert.deepEqual(continued, [["session-1", "Add the 0.5 entry too"]]);
      assert.deepEqual(threads, ["thread-9"], "the new thread opens");
    } finally {
      await idle.done();
    }
  } finally {
    Object.assign(api, originals);
  }
});

test("Hand to a node: pick a node, take it over or watch, with a note", async () => {
  const originals = { nodeAssignable: api.nodeAssignable, handThreadToNode: api.handThreadToNode };
  const handed: unknown[] = [];
  api.nodeAssignable = async () => ({ nodes: [{ id: "node-1", slug: "scout", name: "Scout", role: "Research", avatar: null }, { id: "node-2", slug: "nap", name: "Napper", role: "", paused: true }], crews: [] });
  api.handThreadToNode = async (threadId, data) => { handed.push({ threadId, ...data }); return { nodeId: data.nodeId, roomId: "room-1", href: "/nodes/r/room-1", sessionId: "s", watching: data.mode === "watch" ? "job-1" : null }; };
  let done = 0;
  const view = await mount(<HandToNodePicker threadId="thread-1" onDone={() => (done += 1)} />);
  try {
    assert.doesNotMatch(view.host.textContent ?? "", /Napper/, "a paused node is not offered");
    assert.equal(view.button(/^Hand it over$/)!.disabled, true, "a node first");
    const radios = [...view.host.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    await act(async () => radios.find((radio) => radio.name === "hand-node")!.click());
    await act(async () => radios.filter((radio) => radio.name === "hand-mode")[1]!.click());
    await act(async () => type(view.host.querySelector("textarea")!, "Tell me if the tests fail"));
    await act(async () => view.button(/^Ask it to watch$/)!.click());
    await view.settle();
    assert.deepEqual(handed, [{ threadId: "thread-1", nodeId: "node-1", mode: "watch", note: "Tell me if the tests fail" }]);
    assert.equal(done, 1);
  } finally {
    Object.assign(api, originals);
    await view.done();
  }
});
