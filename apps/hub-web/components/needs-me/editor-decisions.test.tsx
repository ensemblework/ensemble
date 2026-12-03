import "../ui-test-dom.js";
import React, { act } from "react";
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api, ApiError, type AgentDecisionRecord } from "@/lib/api";
import { ToastProvider } from "@/components/toast";
import { EditorDecisions } from "./editor-decisions";
(globalThis as { React?: typeof React }).React = React;
// Next's Link schedules its prefetch with `self.requestIdleCallback`.
(globalThis as { self?: unknown }).self ??= globalThis;

const HOUR = 3_600_000;
const request = (over: Partial<AgentDecisionRecord> = {}): AgentDecisionRecord => ({
  id: "d1",
  source: "claude",
  event: "permission",
  toolName: "mcp__github__create_pull_request",
  title: "Open a pull request in fieldnote/relay",
  detail: { input: { repo: "fieldnote/relay", head: "ensemble/attempt-signature", base: "main", draft: false } },
  sessionId: null,
  cwd: "/work/relay",
  canAnswer: true,
  runnerAccountId: null,
  status: "pending",
  decision: null,
  scope: null,
  reason: null,
  requestedAt: new Date(Date.now() - 60_000).toISOString(),
  decidedAt: null,
  expiresAt: new Date(Date.now() + 23 * HOUR + 10 * 60_000).toISOString(),
  ...over,
});

/** Needs me's request list over a fake API; `answers` records every answer sent. */
async function mount(rows: AgentDecisionRecord[], decide: (id: string) => Promise<unknown> = async () => ({})) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  const answers: string[] = [];
  const old = { decisions: api.decisions, decideAgent: api.decideAgent };
  let list = rows;
  api.decisions = async () => ({ decisions: list });
  api.decideAgent = (async (id: string, data: { decision: string; reason?: string }) => {
    answers.push(`${id} ${data.decision}${data.reason ? ` ${data.reason}` : ""}`);
    return decide(id);
  }) as typeof api.decideAgent;
  await act(async () => root.render(<QueryClientProvider client={client}><ToastProvider><EditorDecisions /></ToastProvider></QueryClientProvider>));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  return {
    host,
    answers,
    /** What the next reload of the list returns. */
    next: (rows: AgentDecisionRecord[]) => { list = rows; },
    async done() {
      api.decisions = old.decisions;
      api.decideAgent = old.decideAgent;
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

const button = (host: HTMLElement, label: RegExp) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((item) => label.test(item.textContent ?? ""));

test("an editor's request reads in words: a plain verb, labelled fields, a short time left under the title", async () => {
  const view = await mount([request()]);
  try {
    const text = view.host.textContent ?? "";
    assert.match(text, /wants to create pull request in GitHub/);
    assert.doesNotMatch(text, /mcp__|[{}"]/, "no tool name or JSON");
    const fields = [...view.host.querySelectorAll('[data-testid="request-fields"] dt')].map((row) => `${row.textContent}: ${row.nextElementSibling?.textContent}`);
    assert.deepEqual(fields, ["Repository: fieldnote/relay", "Head: ensemble/attempt-signature", "Base: main", "Draft: No"]);
    // The time left is its own short line under the title, so the header can wrap on a phone.
    const title = [...view.host.querySelectorAll("div")].find((row) => row.textContent === "Open a pull request in fieldnote/relay")!;
    assert.equal(title.nextElementSibling?.textContent, "23 h left");
    assert.doesNotMatch(text, /before it asks in the editor/);
    assert.equal(button(view.host, /Allow for this session/), undefined, "no session named: no button that can never be pressed");
    assert.ok(view.host.querySelector('input[aria-label="Reason, sent back to the agent on deny"]'), "the reason has a label");
  } finally {
    await view.done();
  }
  const withSession = await mount([request({ sessionId: "s1" })]);
  try {
    assert.equal(button(withSession.host, /Allow for this session/)?.disabled, false);
  } finally {
    await withSession.done();
  }
});

test("an answer is sent once and the card leaves at once; answered elsewhere meanwhile, it stays gone without an error", async () => {
  const question = request({ id: "q1", source: "ensemble", event: "question", toolName: "Question", title: "Keep the old column names?", detail: { options: ["Yes", "No"], allowCustom: true } });
  let settle: (value: unknown) => void = () => {};
  const view = await mount([question], () => new Promise((_resolve, reject) => { settle = () => reject(new ApiError("Already answered in Claude Code.", 409)); }));
  try {
    const input = view.host.querySelector<HTMLInputElement>('input[aria-label="Your own answer"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "Keep them");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    assert.deepEqual(view.answers, ["q1 allow Keep them"], "a second Enter sends nothing");
    assert.doesNotMatch(view.host.textContent ?? "", /Keep the old column names/, "the card left at once");
    view.next([]);
    await act(async () => { settle(null); await new Promise((resolve) => setTimeout(resolve, 0)); });
    assert.doesNotMatch(view.host.textContent ?? "", /Keep the old column names/, "a 409 does not bring the card back");
    const toast = [...view.host.querySelectorAll<HTMLElement>("[role=status]")].find((row) => /Already answered in Claude Code/.test(row.textContent ?? ""));
    assert.ok(toast, "the server's one line");
    assert.doesNotMatch(toast.className, /danger/, "said as a notice, not an error");
  } finally {
    await view.done();
  }
});

test("any other failure brings the card back with its error, and it can be answered again", async () => {
  let fail = true;
  const view = await mount([request({ id: "e1" })], async () => {
    if (fail) throw new ApiError("Could not reach the editor.", 500);
    return {};
  });
  try {
    await act(async () => button(view.host, /Allow once/)!.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    assert.match(view.host.textContent ?? "", /Could not reach the editor/);
    assert.ok(button(view.host, /Allow once/), "the card is back");
    fail = false;
    view.next([]);
    await act(async () => button(view.host, /Allow once/)!.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    assert.deepEqual(view.answers, ["e1 allow", "e1 allow"]);
  } finally {
    await view.done();
  }
});

test("a long list comes a page at a time", async () => {
  const rows = Array.from({ length: 120 }, (_, i) => request({ id: `r${i}`, title: `Request ${i}` }));
  const view = await mount(rows);
  try {
    assert.equal(view.host.querySelectorAll('[data-testid="request-fields"]').length, 50);
    assert.match(view.host.textContent ?? "", /From your editors \(120\)/);
    await act(async () => button(view.host, /Show 50 more/)!.click());
    assert.equal(view.host.querySelectorAll('[data-testid="request-fields"]').length, 100);
    await act(async () => button(view.host, /Show 20 more/)!.click());
    assert.equal(view.host.querySelectorAll('[data-testid="request-fields"]').length, 120);
    assert.equal(button(view.host, /more$/), undefined);
  } finally {
    await view.done();
  }
});

/** The Needs me page over a fake API whose node requests fail with `status`. */
async function page(status: number) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  const old = { waitingTasks: api.waitingTasks, decisions: api.decisions, nodeApprovals: api.nodeApprovals };
  let nodeCalls = 0;
  api.waitingTasks = async () => ({ tasks: [] });
  api.decisions = async () => ({ decisions: [] });
  api.nodeApprovals = async () => {
    nodeCalls++;
    throw new ApiError(status === 404 ? "Not found." : "Node is not answering.", status);
  };
  const { default: NeedsMePage } = await import("@/app/(hub)/needs-me/page");
  await act(async () => root.render(<QueryClientProvider client={client}><ToastProvider><NeedsMePage /></ToastProvider></QueryClientProvider>));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  return {
    host,
    calls: () => nodeCalls,
    async done() {
      Object.assign(api, old);
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

test("node requests that fail to load are a failure with Try again, not an empty inbox; no Node here is empty", async () => {
  const broken = await page(500);
  try {
    assert.doesNotMatch(broken.host.textContent ?? "", /All caught up/);
    assert.match(broken.host.querySelector('[role="alert"]')?.textContent ?? "", /could not load/);
    const before = broken.calls();
    await act(async () => button(broken.host, /Try again/)!.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    assert.equal(broken.calls(), before + 1, "Try again reloads the node requests too");
  } finally {
    await broken.done();
  }
  const none = await page(404);
  try {
    assert.match(none.host.textContent ?? "", /All caught up/);
    assert.equal(none.host.querySelector('[role="alert"]'), null);
  } finally {
    await none.done();
  }
});

test("a role's ask of a team names the role and links its lead's thread, where the team's asks are answered", async () => {
  const origin = { agent: "GitHub Copilot", folder: "app", computer: "Studio", task: { id: "t-builder", title: "Builder · Retry wrapper" }, node: null, role: "Builder", lead: { id: "lead-1", title: "Add retries to the API client" } };
  const view = await mount([
    request({ id: "d-run", source: "ensemble", toolName: "Bash", title: "Install the packages", detail: { command: "npm install", taskId: "t-builder", taskTitle: "Builder · Retry wrapper", jobId: "j1" }, origin }),
    request({ id: "d-ask", source: "ensemble", event: "question", toolName: "Question", title: "Which table keeps the export?", detail: { options: ["exports", "reports"], taskId: "t-r", deviceId: "c1", deviceName: "Studio", tier: "ordinary" }, origin: { ...origin, role: "Reviewer" } }),
  ]);
  try {
    const roles = [...view.host.querySelectorAll('[data-testid="ask-role"]')].map((node) => node.textContent);
    assert.deepEqual(roles, ["Builder wants to run a command", "Reviewer asks"]);
    const leads = [...view.host.querySelectorAll<HTMLAnchorElement>('[data-testid="ask-lead"]')];
    assert.deepEqual(leads.map((link) => [link.textContent, link.getAttribute("href"), link.getAttribute("aria-label")]), [
      ["Add retries to the API client", "/code?view=agent&thread=lead-1", "Open the lead's thread, Add retries to the API client"],
      ["Add retries to the API client", "/code?view=agent&thread=lead-1", "Open the lead's thread, Add retries to the API client"],
    ]);
    assert.ok(![...view.host.querySelectorAll("a")].some((link) => link.getAttribute("href") === "/tasks/t-builder"), "not the role's internal thread task");
  } finally {
    await view.done();
  }
});
