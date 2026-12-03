import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AgentJob, TaskTeam } from "@/lib/api";
import { ToastProvider } from "../toast.js";
import { TaskAgentPanel } from "./job-card.js";

(globalThis as { React?: typeof React }).React = React;
Object.defineProperty(globalThis, "self", { configurable: true, value: window });

const at = "2026-12-03T10:00:00.000Z";
const lead = (over: Partial<AgentJob> = {}) =>
  ({
    id: "lead-2", taskId: "thread-1", title: "Add retries", kind: "code", status: "succeeded", provider: "copilot-cli", model: "gpt-6.1-terra", deviceId: "device-1", deviceName: "Studio", deviceOnline: true, deviceRevoked: false, yours: true,
    runId: "run-2", summary: "Done: retries with backoff, tests pass.", error: null, progress: null, results: [], files: [], turns: 3, toolCalls: 9, tokensIn: 0, tokensOut: 0, createdAt: at, startedAt: at, finishedAt: at, reviewId: null,
    ...over,
  }) as AgentJob & { reviewId: string | null };
const team = (over: Partial<TaskTeam> = {}): TaskTeam => ({
  threadId: "thread-1", title: "Add retries", deviceId: "device-1", deviceName: "Studio", folder: "/work/app", state: "done",
  roles: { total: 2, working: 0, needsYou: 0, names: ["Builder", "Reviewer"] }, lead: lead(), results: [{ kind: "pr", url: "https://github.com/acme/app/pull/7" }], createdAt: at, ...over,
});

async function render(answer: { jobs: AgentJob[]; team: TaskTeam | null }) {
  const calls: Array<{ path: string; method: string }> = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    calls.push({ path, method: init?.method ?? "GET" });
    const body = path.startsWith("/api/agent/jobs?") ? answer : path.includes("/stop") ? {} : { error: "not found" };
    return new Response(JSON.stringify(body), { status: body && "error" in body ? 404 : 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  client.setQueryData(["shell"], { modules: "code,runs,skills,workspace" });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<QueryClientProvider client={client}><ToastProvider><TaskAgentPanel taskId="task-1" /></ToastProvider></QueryClientProvider>));
  for (let i = 0; i < 6; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 15)); });
  return {
    host,
    calls,
    async done() {
      await act(async () => root.unmount());
      host.remove();
      client.clear();
      globalThis.fetch = realFetch;
    },
  };
}

test("a task its team finished shows the team, the lead's reply, the thread and the pull request", async () => {
  const view = await render({ jobs: [], team: team() });
  try {
    const panel = view.host.querySelector<HTMLElement>('[data-testid="task-team"]')!;
    assert.ok(panel, "the team's panel instead of a run's");
    assert.match(panel.textContent ?? "", /Done/);
    assert.match(panel.textContent ?? "", /Team · Builder, Reviewer/);
    assert.match(panel.textContent ?? "", /GitHub Copilot leads · gpt-6\.1-terra/);
    assert.match(panel.textContent ?? "", /Done: retries with backoff, tests pass\./, "the lead's last reply is the task's outcome");
    assert.equal(panel.querySelector<HTMLAnchorElement>('a[href="/code?view=agent&thread=thread-1"]')?.textContent?.trim(), "Open the thread");
    assert.equal(panel.querySelector<HTMLAnchorElement>('a[href="https://github.com/acme/app/pull/7"]')?.textContent?.trim(), "Pull request #7");
    assert.equal([...panel.querySelectorAll("button")].find((button) => /Stop/.test(button.textContent ?? "")), undefined, "nothing to stop");
  } finally {
    await view.done();
  }
});

test("while the team works: its roles at work and needing the person, the lead's line, and Stop", async () => {
  const working = team({ state: "needs_you", roles: { total: 2, working: 1, needsYou: 1, names: ["Builder", "Reviewer"] }, lead: lead({ status: "succeeded" }), results: [] });
  const view = await render({ jobs: [], team: working });
  try {
    const panel = view.host.querySelector<HTMLElement>('[data-testid="task-team"]')!;
    assert.match(panel.textContent ?? "", /Needs you/);
    assert.match(panel.textContent ?? "", /1 working/);
    assert.equal(panel.querySelector<HTMLAnchorElement>('a[href="/needs-me"]')?.textContent, "1 needs you");
    assert.doesNotMatch(panel.textContent ?? "", /Done: retries/, "no outcome while the team works");
    const stop = [...panel.querySelectorAll<HTMLButtonElement>("button")].find((button) => /Stop/.test(button.textContent ?? ""))!;
    await act(async () => stop.click());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    assert.ok(view.calls.some((call) => call.method === "POST" && call.path === "/api/agent/threads/thread-1/team/stop"), "the lead waits, so Stop stops its roles");
  } finally {
    await view.done();
  }
});

test("a run alone after the team shows as before", async () => {
  const later = { ...lead({ id: "job-9", taskId: "task-1", createdAt: "2026-12-03T12:00:00.000Z", summary: "Fixed alone." }) };
  const view = await render({ jobs: [later], team: team() });
  try {
    assert.equal(view.host.querySelector('[data-testid="task-team"]'), null);
    assert.match(view.host.textContent ?? "", /Fixed alone\./);
  } finally {
    await view.done();
  }
});
