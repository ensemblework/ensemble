import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api, type RunSummary } from "@/lib/api";
import { ToastProvider } from "../toast.js";
import { RunRow, type RunFold } from "./run-row.js";

(globalThis as { React?: typeof React }).React = React;
// next/link schedules its prefetch with self.requestIdleCallback.
Object.defineProperty(globalThis, "self", { configurable: true, value: window });

const at = (hour: number) => new Date(2026, 9, 20, hour, 5).toISOString();
const base: RunSummary = {
  id: "run-1", taskId: "task-1", title: "Review the attempt signature change", worker: "workspace", outcome: "cancelled", error: null,
  model: "gemini-2.5-pro", credits: null, costUsd: null, engineName: "Ensemble agent", where: "local", deviceName: null,
  jobId: "job-1", jobStatus: "cancelled", canRetry: true, deletable: true, startedAt: at(21), endedAt: at(23), stepCount: 2, toolCalls: 0,
};

async function render(run: RunSummary, seed?: (client: QueryClient) => void, extra: { fold?: RunFold; showParent?: boolean } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  seed?.(client);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  let opened = 0;
  await act(async () => root.render(<QueryClientProvider client={client}><ToastProvider><RunRow run={run} onOpen={() => (opened += 1)} {...extra} /></ToastProvider></QueryClientProvider>));
  return {
    host,
    opened: () => opened,
    button: (text: RegExp) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) => text.test((button.textContent ?? "").trim()) || text.test(button.getAttribute("aria-label") ?? "")),
    async done() {
      await act(async () => root.unmount());
      host.remove();
      client.clear();
    },
  };
}

test("a stopped run whose task can run again offers Run again on its row", async () => {
  const calls: string[] = [];
  const original = api.retryJob;
  api.retryJob = async (id: string) => {
    calls.push(id);
    return { jobId: "job-2" };
  };
  const view = await render(base);
  try {
    assert.match(view.host.textContent ?? "", /20 Oct, 9:05 pm/, "the start time tells two runs of one task apart");
    const again = view.button(/^Run again$/)!;
    await act(async () => {
      again.click();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    assert.deepEqual(calls, ["job-1"]);
    assert.equal(view.opened(), 0, "Run again does not open the sheet");
    for (let attempt = 0; attempt < 50 && !again.textContent?.includes("Queued"); attempt++) {
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    }
    assert.match(again.textContent ?? "", /Queued/);
    assert.equal(again.disabled, true);
  } finally {
    api.retryJob = original;
    await view.done();
  }
});

test("Delete shows on touch screens, offers Undo, and is not offered for a run still going", async () => {
  const deleted: string[] = [];
  const restored: string[] = [];
  const originals = { deleteRun: api.deleteRun, restoreRun: api.restoreRun };
  api.deleteRun = (async (id: string) => { deleted.push(id); }) as typeof api.deleteRun;
  api.restoreRun = async (id: string) => { restored.push(id); };
  const view = await render(base);
  try {
    const trash = view.button(/Delete run/)!;
    assert.match(trash.className, /\[@media\(hover:hover\)\]:opacity-0/, "hidden until hover only where there is hover");
    assert.doesNotMatch(trash.className, /(^|\s)sm:opacity-0/);
    await act(async () => trash.click());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
    assert.deepEqual(deleted, ["run-1"]);
    const undo = view.button(/^Undo$/)!;
    assert.ok(undo, "the notice offers Undo");
    await act(async () => undo.click());
    assert.deepEqual(restored, ["run-1"]);
  } finally {
    Object.assign(api, originals);
    await view.done();
  }

  const live = await render({ ...base, id: "run-2", jobStatus: "running", outcome: null, endedAt: null, canRetry: false, deletable: false });
  try {
    assert.equal(live.button(/Delete run/), undefined);
    assert.equal(live.button(/^Run again$/), undefined);
  } finally {
    await live.done();
  }
});

test("the row shows the server's cost: dollars or credits, never both, nothing for a plan", async () => {
  for (const [cost, shown] of [[{ costUsd: 0.42, credits: null }, /\$0\.42/], [{ costUsd: null, credits: 3.5 }, /3\.5 credits/]] as const) {
    const view = await render({ ...base, ...cost });
    try {
      assert.match(view.host.textContent ?? "", shown);
      assert.doesNotMatch(view.host.textContent ?? "", /est\./);
    } finally {
      await view.done();
    }
  }
  const plan = await render(base);
  try {
    assert.doesNotMatch(plan.host.textContent ?? "", /\$|credits/);
  } finally {
    await plan.done();
  }
});

test("a run a node started shows the node's face and name, linking to its chat in the Nodes tab (#493)", async () => {
  const node = { node: { id: "node-1", name: "Scout", avatar: { shape: "orb", color: "#3366ff" }, paused: false }, href: "/nodes/r/room-1" };
  const view = await render({ ...base, node }, (client) => {
    client.setQueryData(["shell"], { user: { id: "user-1" }, space: { id: "space-1", shared: false } });
    client.setQueryData(["node-shelf"], { nodeUrl: "https://node.ensemblework.com", nodes: [], total: 1, needsYou: 0, working: 0 });
  });
  try {
    const mark = view.host.querySelector('[data-testid="run-node"]');
    assert.ok(mark, "the row names the node");
    assert.match(mark!.textContent ?? "", /Scout/);
    assert.ok(mark!.querySelector("svg.node-face"), "with its face");
    const link = mark!.querySelector("a");
    assert.equal(link?.getAttribute("href"), "/nodes/r/room-1", "opening the node's chat in the Nodes tab");
    await act(async () => link!.click());
    assert.equal(view.opened(), 0, "the link does not open the run's sheet");
  } finally {
    await view.done();
  }
  const own = await render(base);
  try {
    assert.equal(own.host.querySelector('[data-testid="run-node"]'), null, "a run of the person's own names no node");
  } finally {
    await own.done();
  }
});

test("a run that started others folds them from its row without opening its sheet", async () => {
  let toggled = 0;
  const view = await render({ ...base, childCount: 2 }, undefined, { fold: { count: 2, folded: false, onToggle: () => (toggled += 1) } });
  try {
    const fold = view.host.querySelector<HTMLButtonElement>("[data-testid=run-fold]")!;
    assert.equal(fold.textContent?.trim(), "2 runs");
    assert.equal(fold.getAttribute("aria-expanded"), "true");
    assert.equal(fold.getAttribute("aria-label"), "Hide 2 runs it started");
    await act(async () => fold.click());
    assert.equal(toggled, 1);
    assert.equal(view.opened(), 0, "folding does not open the sheet");
  } finally {
    await view.done();
  }
});

test("a run whose parent is not listed above it links to the run that started it", async () => {
  const child = { ...base, parentRunId: "run-lead", parent: { id: "run-lead", title: "Add retries to the API client" } };
  const listed = await render(child);
  try {
    assert.equal(listed.host.querySelector("[data-testid=run-started-by]"), null, "under its parent the row needs no link");
  } finally {
    await listed.done();
  }
  const alone = await render(child, undefined, { showParent: true });
  try {
    const link = alone.host.querySelector<HTMLAnchorElement>("[data-testid=run-started-by]")!;
    assert.equal(link.textContent?.trim(), "Started by Add retries to the API client");
    assert.equal(link.getAttribute("href"), "/runs?run=run-lead");
  } finally {
    await alone.done();
  }
});
