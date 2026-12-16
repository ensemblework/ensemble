import "../ui-test-dom.js";
import React, { act } from "react";
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api, type AgentDecisionRecord } from "@/lib/api";
import { ToastProvider } from "@/components/toast";
import { DecidedForYou } from "./decided-for-you";
import { decidedSeenKey, decidedUnread } from "@/lib/needs-me";
(globalThis as { React?: typeof React }).React = React;
// Next's Link schedules its prefetch with `self.requestIdleCallback`.
(globalThis as { self?: unknown }).self ??= globalThis;

const decided = (over: Partial<AgentDecisionRecord> = {}): AgentDecisionRecord => ({
  id: "d1",
  source: "ensemble",
  event: "question",
  toolName: "question",
  title: "Which table keeps the export?",
  detail: { options: ["exports", "reports", "a new table"], recommended: "exports", taskId: "t1" },
  sessionId: "j1",
  cwd: null,
  canAnswer: true,
  runnerAccountId: null,
  status: "decided",
  decision: "allow",
  scope: "auto",
  reason: "exports",
  requestedAt: new Date(Date.now() - 70 * 60_000).toISOString(),
  decidedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
  expiresAt: new Date(Date.now() + 20 * 3_600_000).toISOString(),
  recommendedByAgent: true,
  autoDecidedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
  autoChoice: "exports",
  link: "/code?view=agent&thread=t1",
  origin: { agent: "Claude Code", folder: "fieldnote", computer: null, task: null, node: null },
  ...over,
});

async function mount(rows: AgentDecisionRecord[]) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  const dismissed: string[] = [];
  const old = { decidedForYou: api.decidedForYou, dismissDecided: api.dismissDecided, shell: api.shell };
  let list = rows;
  api.decidedForYou = async () => ({ decisions: list });
  api.shell = (async () => ({ space: { id: "space-1" } })) as unknown as typeof api.shell;
  api.dismissDecided = async (id: string) => {
    dismissed.push(id);
    list = list.filter((row) => row.id !== id);
  };
  await act(async () => root.render(<QueryClientProvider client={client}><ToastProvider><DecidedForYou /></ToastProvider></QueryClientProvider>));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  return {
    host,
    dismissed,
    async done() {
      api.decidedForYou = old.decidedForYou;
      api.dismissDecided = old.dismissDecided;
      api.shell = old.shell;
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

const options = (card: Element) => [...card.querySelectorAll(".decided-option")].map((row) => `${row.textContent}${row.hasAttribute("data-picked") ? " [picked]" : ""}`);

test("Decided for you shows the question, every option with the agent's recommendation, what was picked, when, and a link to the thread", async () => {
  const view = await mount([
    decided(),
    decided({ id: "d2", title: "Keep the old column names?", detail: { options: ["Yes", "No"], recommended: "Yes" }, decision: "deny", reason: null, recommendedByAgent: false, autoChoice: null, link: "/runs?run=r2" }),
    decided({ id: "d3", title: "Which region?", detail: { options: ["eu", "us"], recommended: "eu" }, decision: "deny", reason: null, recommendedByAgent: null, autoChoice: null, link: "/tasks/t3" }),
    decided({ id: "d4", title: "How should I refactor? (Strategy)", detail: { options: ["Conservative", "Aggressive"], recommended: "Conservative", form: true }, decision: "deny", reason: null, recommendedByAgent: false, autoChoice: null, link: null }),
  ]);
  try {
    const section = view.host.querySelector('[data-testid="decided-for-you"]')!;
    assert.match(section.querySelector("header")?.textContent ?? "", /Decided for you.*4/);
    const [picked, chose, unknown, form] = [...section.querySelectorAll('[data-testid="decided-card"]')];
    assert.match(picked!.textContent ?? "", /Ensemble picked the recommended option\s*· 5 min ago/);
    assert.deepEqual(options(picked!), ["AexportsRecommended Picked [picked]", "Breports", "Ca new table"]);
    assert.equal(picked!.querySelector("a")?.getAttribute("href"), "/code?view=agent&thread=t1");
    assert.equal(picked!.querySelector("a")?.textContent?.trim(), "Open the thread");
    // Ensemble's fallback is not the agent's recommendation: nothing is marked and nothing picked.
    assert.match(chose!.textContent ?? "", /Nobody answered, so Ensemble left it to the agent/);
    assert.deepEqual(options(chose!), ["AYes", "BNo"]);
    assert.match(chose!.textContent ?? "", /The agent marked no option as its recommendation, so it chooses and says which in its reply\./);
    assert.equal(chose!.querySelector("a")?.textContent?.trim(), "Open the run");
    // An older computer did not say: the copy does not claim the agent marked nothing.
    assert.match(unknown!.textContent ?? "", /Nobody answered, so Ensemble left it to the agent/);
    assert.match(unknown!.textContent ?? "", /Its computer did not say which option the agent recommended/);
    assert.doesNotMatch(unknown!.textContent ?? "", /marked no option/);
    assert.equal(unknown!.querySelector("a")?.textContent?.trim(), "Open the task");
    // A form is cancelled, not chosen; with no screen to link to there is no link.
    assert.match(form!.textContent ?? "", /Nobody answered, so Ensemble cancelled the form/);
    assert.match(form!.textContent ?? "", /The form was cancelled, and the agent carries on without it\./);
    assert.doesNotMatch(form!.textContent ?? "", /chooses|says which/);
    assert.equal(form!.querySelector("a"), null);
    assert.doesNotMatch(section.textContent ?? "", /—|--/);
  } finally {
    await view.done();
  }
});

test("a node run's missed decision links to its card in the Node chat", async () => {
  const view = await mount([decided({ id: "d5", link: "https://node.example.test/r/room1#m-card1" })]);
  try {
    const card = view.host.querySelector('[data-testid="decided-card"]')!;
    assert.match(card.textContent ?? "", /Ensemble picked the recommended option/);
    assert.equal(card.querySelector("a")?.getAttribute("href"), "https://node.example.test/r/room1#m-card1");
    assert.equal(card.querySelector("a")?.textContent?.trim(), "Open in the Node chat");
  } finally {
    await view.done();
  }
});

test("Dismiss clears one at once; with none left the section is gone", async () => {
  const view = await mount([decided()]);
  try {
    const dismiss = view.host.querySelector<HTMLButtonElement>('button[aria-label="Dismiss Which table keeps the export?"]')!;
    await act(async () => dismiss.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    assert.deepEqual(view.dismissed, ["d1"]);
    assert.equal(view.host.querySelector('[data-testid="decided-for-you"]'), null);
  } finally {
    await view.done();
  }
});

test("opening Decided for you marks its newest question read, so the sidebar's dot goes", async () => {
  const key = decidedSeenKey("space-1");
  window.localStorage.removeItem(key);
  const newest = new Date(Date.now() - 60_000).toISOString();
  const view = await mount([decided({ id: "d2", autoDecidedAt: newest }), decided()]);
  try {
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    const seen = JSON.parse(window.localStorage.getItem(key) ?? "null") as string | null;
    assert.equal(seen, newest);
    assert.equal(decidedUnread(newest, seen), false);
  } finally {
    await view.done();
    window.localStorage.removeItem(key);
  }
});
