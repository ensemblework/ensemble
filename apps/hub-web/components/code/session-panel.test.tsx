import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { CodeTurn } from "@/lib/api";
import { SessionPanel, threadChanges, threadResults } from "./session-panel.js";

Object.defineProperty(globalThis, "self", { configurable: true, value: window });
(globalThis as { React?: typeof React }).React = React;

const at = "2026-11-29T10:00:00Z";
function turn(id: string, extra: Partial<CodeTurn>): CodeTurn {
  return {
    id, taskId: "t1", title: "Tighten address validation", priority: "p1", kind: "code", status: "succeeded", position: null, executionMode: "native", delivery: "local",
    useCredentials: false, askBeforePublish: false, folder: "/work/web", repoUrl: null, branch: "", provider: "claude-code", model: "claude-opus-5.5", progress: null, summary: null,
    error: null, turns: 2, toolCalls: 4, tokensIn: 1200, tokensOut: 300, maxToolCalls: 80, maxMinutes: null, continueFromJobId: null, instructions: "", runId: null, files: [], reviewId: null,
    createdAt: at, startedAt: at, finishedAt: "2026-11-29T10:01:00Z", ...extra,
  } as CodeTurn;
}

test("a thread's changes are each file once with the lines of all its turns, and its pull requests and commits once each", () => {
  const turns = [
    turn("j1", { files: [{ path: "src/a.ts", added: 3, removed: 1 }, { path: "src/b.ts", added: 2, removed: 0 }], results: [{ kind: "commit", url: "https://github.com/o/r/commit/abc1234", sha: "abc1234" }] }),
    turn("j2", { files: [{ path: "src/a.ts", added: 4, removed: 2 }], completion: { pr: { state: "opened", url: "https://github.com/o/r/pull/7", source: "ensemble" } } as CodeTurn["completion"], results: [{ kind: "pr", url: "https://github.com/o/r/pull/7" }] }),
  ];
  assert.deepEqual(threadChanges(turns), [{ path: "src/a.ts", added: 7, removed: 3, turns: 2 }, { path: "src/b.ts", added: 2, removed: 0, turns: 1 }]);
  assert.deepEqual(threadResults(turns).map((row) => [row.kind, row.url]), [["pr", "https://github.com/o/r/pull/7"], ["commit", "https://github.com/o/r/commit/abc1234"]]);
});

test("the Session panel shows what the agent did: its files (each opens its changes), the checks Ensemble ran, the pull request and every model call", async () => {
  const completion = {
    conversation: { state: "finished" }, files: { state: "changed", count: 1, added: 4, removed: 2 },
    checks: { state: "failed", passed: 1, failed: 1, notRun: 0, claimed: 2, runs: [
      { name: "Unit tests", id: "AC-1", command: "pnpm test", claimed: "pass", verdict: "pass", reason: null, exitCode: 0, ms: 10, output: "" },
      { name: "Lint", id: null, command: "pnpm lint", claimed: "pass", verdict: "fail", reason: "2 errors", exitCode: 1, ms: 10, output: "" },
    ] },
    accepted: { state: "pending", by: null, at: null }, pr: { state: "opened", url: "https://github.com/o/r/pull/7", source: "ensemble" }, claim: { outcome: "done" },
  } as CodeTurn["completion"];
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: 0 } } });
  client.setQueryData(["code-thread", "t1"], {
    thread: { id: "t1", title: "Tighten address validation", place: { deviceId: null, deviceName: null, folder: "/work/web", workdir: "/work/web" } },
    turns: [
      turn("j1", { instructions: "Make postal codes follow the country", files: [{ path: "src/checkout/validators.ts", added: 4, removed: 2 }], runId: "run-1", completion, packet: { skills: ["ensemble-review", "owner-release-notes"], criteria: [{ id: "AC-1", text: "Tests pass" }] } as CodeTurn["packet"] }),
      turn("j2", { instructions: "Also reject PO boxes", model: "gpt-6-luna", provider: "codex", tokensIn: 0, tokensOut: 0 }),
    ],
  });
  client.setQueryData(["skills", "list"], { skills: [{ id: "l1", slug: "release-notes", name: "Release notes", provenance: "declared" }] });
  client.setQueryData(["skills", "ensemble"], { skills: [{ name: "review", description: "Use when reviewing a change.", license: "MIT", body: "## Review\n\nRead the diff twice.", references: [], sha256: "c".repeat(64) }] });
  const opened: string[] = [];
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><SessionPanel threadId="t1" place={{ deviceId: null, folder: "/work/web" }} onOpenFile={(path) => opened.push(path)} /></QueryClientProvider>));
    const panel = host.querySelector('[data-testid="session-panel"]')!;
    assert.match(panel.textContent ?? "", /Tighten address validation/);
    assert.match(panel.textContent ?? "", /Turns2/);
    await act(async () => panel.querySelector<HTMLButtonElement>('[data-testid="session-changes"] button')!.click());
    assert.deepEqual(opened, ["src/checkout/validators.ts"]);
    assert.ok(panel.querySelector('[aria-label="Passed"]') && panel.querySelector('[aria-label="Failed"]'), "each check with Ensemble's own verdict");
    assert.equal(panel.querySelector('a[href="https://github.com/o/r/pull/7"]')?.textContent?.trim(), "Pull request o/r #7");
    assert.match(panel.textContent ?? "", /ensemble-review/, "the skills it got");
    const skillLinks = [...panel.querySelectorAll("a")].filter((link) => link.getAttribute("href")?.startsWith("/skills"));
    assert.deepEqual(skillLinks.map((link) => [link.textContent, link.getAttribute("href")]), [["owner-release-notes", "/skills?skill=l1"]], "the owner's skill opens its page; Ensemble's own has no page");
    // Ensemble's own opens what it says, read-only, with where it comes from.
    const own = [...panel.querySelectorAll<HTMLButtonElement>("button.code-panel-row")].find((button) => button.textContent === "ensemble-review")!;
    assert.ok(own, "Ensemble's own skill can be opened");
    await act(async () => own.click());
    const reading = document.querySelector('[data-testid="ensemble-skill"]')!;
    assert.match(reading.textContent ?? "", /skills\/review\/SKILL\.md/);
    assert.match(reading.textContent ?? "", /Read the diff twice/);
    assert.match(panel.textContent ?? "", /Tests pass/, "what done means");
    const calls = [...panel.querySelectorAll('[data-testid="session-calls"] li')].map((row) => row.textContent ?? "");
    assert.equal(calls.length, 2);
    assert.match(calls[0]!, /gpt-6-luna.*Also reject PO boxes/, "newest first");
    assert.match(calls[1]!, /opus-5\.5.*1\.2k in, 300 out/);
    assert.equal(panel.querySelector('[data-testid="session-calls"] a')?.getAttribute("href"), "/runs?run=run-1", "a call opens its run");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
  }
});

test("Linked work names each record by its title, never its id, and marks one this space does not have", async () => {
  const page = "7cdac7a7-e425-49d0-a86c-721283118d2e";
  const gone = "08700212-bbdf-4b22-af87-ccd7f1a14550";
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: 0 } } });
  client.setQueryData(["code-thread", "t1"], {
    thread: { id: "t1", title: "Tidy the launch docs", place: { deviceId: null, deviceName: null, folder: "/work/web", workdir: "/work/web" } },
    turns: [turn("j1", { summary: `Read ensemble://page/${page} and ensemble://file/${gone}.` })],
  });
  client.setQueryData(["entities"], { entities: [{ kind: "page", id: page, label: "Launch notes", detail: "" }] });
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: "Not found, or it is in Trash." }), { status: 404, headers: { "content-type": "application/json" } })) as typeof fetch;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><SessionPanel threadId="t1" place={{ deviceId: null, folder: "/work/web" }} onOpenFile={() => undefined} /></QueryClientProvider>));
    for (let i = 0; i < 5; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    const rows = [...host.querySelectorAll<HTMLElement>(".code-panel-row")].filter((row) => row.querySelector(".code-panel-kind"));
    assert.deepEqual(rows.map((row) => [row.tagName, row.textContent, row.getAttribute("href")]), [
      ["A", "pageLaunch notes", `/pages/${page}`],
      ["SPAN", "fileUnavailable", null],
    ]);
    assert.equal(host.textContent?.includes(page), false, "no id on screen");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    globalThis.fetch = original;
  }
});
