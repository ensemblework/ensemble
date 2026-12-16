import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AgentJob, WorkspaceBoard } from "@/lib/api";
import { ApiError } from "@/lib/api";
import { boardPollMs, boardSummary, RunQueue } from "./run-queue.js";
import { ToastProvider } from "../toast.js";

(globalThis as { React?: typeof React }).React = React;
// next/link schedules its prefetch with self.requestIdleCallback.
Object.defineProperty(globalThis, "self", { configurable: true, value: window });

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const wait = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });

let next = 0;
function job(over: Partial<AgentJob> = {}): AgentJob {
  next += 1;
  return {
    id: `job-${next}`, taskId: `task-${next}`, title: `Task ${next}`, priority: "p1", kind: "code", status: "running", position: null,
    executionMode: "sandbox", delivery: "local", useCredentials: false, askBeforePublish: false, model: "claude-sonnet-4-5",
    runId: `run-${next}`, deviceId: "mac", deviceName: "Mira's MacBook", deviceOnline: true, deviceRevoked: false, yours: true,
    turns: 0, toolCalls: 0, tokensIn: 0, tokensOut: 0, progress: null, error: null, summary: null, results: [],
    createdAt: new Date().toISOString(), startedAt: new Date().toISOString(), finishedAt: null,
    ...over,
  } as AgentJob;
}

function boardWith(over: Partial<WorkspaceBoard> = {}): WorkspaceBoard {
  return { root: null, maxConcurrent: 3, paused: false, sandboxAvailable: false, queued: [], running: [], waiting: [], ...over };
}

async function render(board: WorkspaceBoard, onPost: (path: string) => Response | undefined = () => undefined) {
  const posts: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const path = url.replace(/^.*\/api\//, "/api/");
    if (init?.method === "POST") {
      posts.push(path);
      return onPost(path) ?? json({});
    }
    if (path.startsWith("/api/workspace")) return json(board);
    if (path.startsWith("/api/shell")) return json({ user: { id: "u1" }, modules: "runs,workspace", activeTemplateId: "mkt.branch-desk", space: null });
    return json({});
  }) as typeof fetch;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<QueryClientProvider client={client}><ToastProvider><RunQueue /></ToastProvider></QueryClientProvider>));
  for (let i = 0; i < 30 && !host.querySelector("[data-run-queue]"); i++) await wait();
  await wait();
  return {
    host,
    posts,
    button: (text: RegExp) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((button) => text.test((button.textContent ?? "").trim())),
    async done() {
      await act(async () => root.unmount());
      host.remove();
      client.clear();
      globalThis.fetch = original;
    },
  };
}

test("Needs you lists waiting jobs, first where lanes stack, each with Answer and Trace", async () => {
  const asking = job({ status: "waiting_approval", title: "Review the SDK retry helper", request: { kind: "question", id: "d1", text: "Push branch ensemble/sdk-retry-helper to origin so the review can start on GitHub" } });
  const view = await render(boardWith({
    running: [job({ title: "Wire the replay button" })],
    waiting: [asking],
  }));
  try {
    const needs = view.host.querySelector('section[aria-label="Needs you"]') as HTMLElement;
    assert.match(needs.textContent ?? "", /Needs you1/, "Approval-table approvals are not listed: Needs me no longer shows them");
    const lanes = [...view.host.querySelectorAll("[data-run-queue] > section")].map((lane) => lane.getAttribute("aria-label"));
    assert.deepEqual(lanes, ["Needs you", "Working now", "Up next"], "urgency order where lanes stack or sit two to a row, and for the keyboard");
    assert.match(needs.className, /xl:order-3/, "last where all three fit, in the queue's own order");
    assert.match(view.host.querySelector('section[aria-label="Up next"]')!.className, /xl:order-1/);
    const questions = [...needs.querySelectorAll('[data-testid="job-question"]')];
    assert.equal(questions[0]!.textContent, "Push branch ensemble/sdk-retry-helper to origin so the review can start on GitHub", "the whole question, clamped to two lines by CSS");
    assert.match(questions[0]!.className, /line-clamp-2/);
    assert.equal(questions.length, 1);
    const links = [...needs.querySelectorAll("a")].map((link) => [link.textContent?.trim(), link.getAttribute("href")]);
    assert.deepEqual(links, [["Answer", "/needs-me"], ["Trace", `/runs?run=${asking.runId}`]]);
  } finally {
    await view.done();
  }
});

test("a queue card opens from the keyboard, names its real state, and says briefly what it waits for", async () => {
  const offline = job({ title: "Add the failed-attempt count", kind: "research", deviceName: "Office Linux", deviceOnline: false });
  const queued = job({ status: "queued", position: 1, title: "Review the replay empty state", waitingBrief: "After: Wire the console replay button to the same event id", waitingFor: "Same repository as “Wire the console replay button to the same event id”, which is running: it starts when that one ends." });
  const view = await render(boardWith({ running: [offline], queued: [queued] }));
  try {
    const card = view.host.querySelector(`[data-job-card="${offline.id}"]`) as HTMLElement;
    assert.equal(card.getAttribute("role"), null, "the card is not a fake button");
    const open = card.querySelector("button[data-job-open]") as HTMLButtonElement;
    assert.equal(open.textContent, "Add the failed-attempt count", "the title is the card's real button");
    assert.match(card.textContent ?? "", /Waiting for Office Linux/, "an offline computer's job does not read Working");
    assert.doesNotMatch(card.textContent ?? "", /Working/);
    const reason = view.host.querySelector('[data-testid="job-waiting-for"]') as HTMLElement;
    assert.equal(reason.textContent, "After: Wire the console replay button to the same event id");
    assert.match(reason.getAttribute("title") ?? "", /^Same repository as/, "the whole sentence is in the tooltip");
    assert.doesNotMatch(view.host.querySelector(`[data-job-card="${queued.id}"]`)!.textContent ?? "", /local only/, "the shared git limit is said once, in the summary");
    assert.match(view.host.querySelector("[data-board-summary]")!.textContent ?? "", /^1 of 3 slots in use · Local only/);
  } finally {
    await view.done();
  }
});

test("Up next shows three cards with Show more; Cancel queued asks and counts only your own; Stop everything confirms with the count", async () => {
  const queued = [1, 2, 3, 4, 5].map((position) => job({ status: "queued", position, title: `Queued ${position}`, ...(position === 5 ? { yours: false, runnerAccountId: "member" } : {}) }));
  const view = await render(boardWith({ queued, running: [job(), job()], waiting: [job({ status: "waiting_approval" })] }), (path) => (path === "/api/agent/cancel-queued" ? json({ cancelled: 5 }) : path === "/api/agent/pause" ? json({ stopped: 3, cancelled: 0 }) : undefined));
  try {
    const lane = view.host.querySelector('section[aria-label="Up next"]') as HTMLElement;
    assert.equal(lane.querySelectorAll("[data-job-card]").length, 3);
    await act(async () => view.button(/Show 2 more/)!.click());
    assert.equal(lane.querySelectorAll("[data-job-card]").length, 5);
    assert.ok(view.button(/Show fewer/));

    assert.equal(view.button(/Cancel queued \(5\)/), undefined, "a job queued on a member's computer is not counted");
    await act(async () => view.button(/Cancel queued \(4\)/)!.click());
    await wait();
    assert.deepEqual(view.posts, [], "nothing is cancelled before the person confirms");
    assert.match(view.host.querySelector('[role="group"][aria-label="Cancel queued"]')!.textContent ?? "", /Cancel 4 queued tasks\? Running work keeps going\./);
    await act(async () => view.button(/^Cancel 4 tasks$/)!.click());
    await wait();
    assert.deepEqual(view.posts, ["/api/agent/cancel-queued"]);

    assert.equal(view.button(/Pause all/), undefined, "the control says what it does");
    await act(async () => view.button(/^Stop everything$/)!.click());
    await wait();
    assert.deepEqual(view.posts, ["/api/agent/cancel-queued"], "nothing stops before the person confirms");
    const confirm = view.host.querySelector('[role="group"][aria-label="Stop everything"]') as HTMLElement;
    assert.match(confirm.textContent ?? "", /Stop 3 tasks now\? Nothing new starts until you resume\./);
    assert.equal(document.activeElement?.textContent?.trim(), "Stop 3 tasks", "focus moves to the confirm button");
    await act(async () => view.button(/^Stop 3 tasks$/)!.click());
    await wait();
    assert.deepEqual(view.posts, ["/api/agent/cancel-queued", "/api/agent/pause"]);
  } finally {
    await view.done();
  }
});

test("a team's role steps nest under their lead: its card in the same lane, else one Started by line with the lead's state and trace", async () => {
  const lead = job({ title: "Ship the export", taskId: "lead-task" });
  const parent = { jobId: lead.id, taskId: "lead-task", title: "Ship the export", status: "running", runId: lead.runId ?? null };
  const writer = job({ title: "Writer · Ship the export", parent, parentJobId: lead.id });
  const tester = job({ title: "Tester · Ship the export", parent, parentJobId: lead.id });
  const asking = job({ status: "waiting_approval", title: "Reviewer · Ship the export", parent: { ...parent, status: "succeeded", runId: "run-lead-earlier" }, request: { kind: "question", id: "d2", text: "Delete the old export?" } });
  const view = await render(boardWith({ running: [writer, job({ title: "Alone" }), lead, tester], waiting: [asking] }));
  try {
    const working = view.host.querySelector('section[aria-label="Working now"]') as HTMLElement;
    const steps = working.querySelector('[data-testid="lane-steps"]') as HTMLElement;
    assert.equal(steps.getAttribute("aria-label"), "Roles of Ship the export");
    assert.deepEqual([...steps.querySelectorAll("[data-job-card]")].map((card) => card.getAttribute("data-job-card")), [writer.id, tester.id]);
    const alone = view.host.querySelectorAll("[data-job-card]");
    assert.deepEqual([...working.querySelectorAll("[data-job-card]")].map((card) => card.getAttribute("data-job-card")), [lead.id, writer.id, tester.id, [...alone].find((card) => card.textContent?.includes("Alone"))!.getAttribute("data-job-card")], "the lead's card heads its team where the team's first card was");
    assert.equal(working.querySelector('[data-testid="lane-lead"]'), null, "no Started by line when the lead's card is in the lane");

    const needs = view.host.querySelector('section[aria-label="Needs you"]') as HTMLElement;
    const line = needs.querySelector('[data-testid="lane-lead"]') as HTMLElement;
    assert.match(line.textContent ?? "", /^Started by\s*Ship the export\s*Trace$/, "a finished lead's turn shows no state");
    assert.equal(line.querySelector("a")?.getAttribute("href"), "/runs?run=run-lead-earlier");
    assert.ok(needs.querySelector('[data-testid="lane-steps"] [data-job-card]'), "the step sits under the line");
  } finally {
    await view.done();
  }
});

test("an empty board is one line, and Stop everything is off when nothing runs or waits", async () => {
  const view = await render(boardWith());
  try {
    assert.equal(view.host.querySelector("[data-run-queue]")?.textContent?.trim(), "Nothing running or queued.");
    assert.equal(view.host.querySelectorAll("section[aria-label]").length, 1, "no empty lanes, only the page's own section");
    assert.equal(view.button(/^Stop everything$/)!.disabled, true);
  } finally {
    await view.done();
  }
});

test("the board polls quickly only while work is live, and never after a 403", () => {
  assert.equal(boardPollMs(boardWith({ running: [job()] }), null), 5_000);
  assert.equal(boardPollMs(boardWith(), null), 30_000);
  assert.equal(boardPollMs(undefined, new ApiError("no", 403)), false);
  assert.equal(boardSummary(boardWith({ running: [job({ delivery: "push" })], maxConcurrent: 1 })), "1 of 1 slot in use", "no Local only when a job may push");
});
