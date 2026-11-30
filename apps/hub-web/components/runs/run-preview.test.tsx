import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api, type RunDetail, type RunJob } from "@/lib/api";
import { RunPreview } from "./run-preview.js";

// next/link schedules its prefetch with self.requestIdleCallback.
Object.defineProperty(globalThis, "self", { configurable: true, value: window });

const at = (seconds: number) => new Date(Date.UTC(2026, 9, 14, 10, 0, seconds)).toISOString();

const run: RunDetail = {
  id: "run-1",
  taskId: "task-1",
  worker: "workspace",
  outcome: "success",
  result: "## Summary\n\n| Part | What |\n| --- | --- |\n| tracer | hooks fetch |",
  error: null,
  startedAt: at(0),
  endedAt: at(20),
  plannerModel: null,
  requestedModel: "mai-code-1.1-flash",
  task: { id: "task-1", title: "Summarise the rea repo" },
  cost: { costUsd: 0.0123, credits: null },
  steps: [
    { id: "s0", index: 0, title: "Thinking", status: "done", output: null, error: null, reasoning: "Clone it first.", model: null, credits: null, toolCalls: [], startedAt: at(1), endedAt: at(1) },
    {
      id: "s1",
      index: 1,
      title: "$ git clone https://github.com/morluto/rea",
      status: "done",
      output: "Cloning…",
      error: null,
      model: null,
      credits: null,
      toolCalls: [{ id: "t1", name: "Bash", args: '{"command":"git clone https://github.com/morluto/rea"}', output: "Done: Ensemble cloned it into rea/.", ok: true, ms: 3200, engine: "claude-code" }],
      startedAt: at(2),
      endedAt: at(6),
    },
    { id: "s2", index: 2, title: "Result", status: "done", output: "Wrote REA_SUMMARY.md", error: null, model: "gemini-2.5-flash", credits: null, toolCalls: [], startedAt: at(19), endedAt: at(19) },
  ],
};

const job: RunJob = {
  id: "job-1",
  kind: "code",
  status: "succeeded",
  engine: "ensemble",
  engineName: "Ensemble agent",
  provider: "copilot",
  model: "mai-code-1.1-flash",
  modelUsed: "gemini-2.5-flash",
  reasoningEffort: null,
  where: "device",
  deviceName: "Akash's MacBook",
  runnerAccountId: null,
  sandbox: true,
  networkAccess: true,
  delivery: "local",
  accessMode: "read-write",
  unattended: false,
  folder: "/workspace/runs/rea-summary",
  repoUrl: null,
  branch: null,
  turns: 4,
  toolCalls: 1,
  tokensIn: 1200,
  tokensOut: 300,
  limits: { turns: 40, toolCalls: 80, minutes: 60 },
  costUsd: 0.0123,
  files: [{ path: "REA_SUMMARY.md", added: 40, removed: 0 }],
  results: [],
  createdAt: at(0),
  startedAt: at(0),
  finishedAt: at(20),
};

test("a run opens on Results with three tabs: facts, timeline with tool timings, result as Markdown, and the task one click away", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity }, mutations: {gcTime:Infinity} } });
  client.setQueryData(["run", "run-1"], { run, job });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  let closed = 0;
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <RunPreview runId="run-1" onClose={() => (closed += 1)} />
      </QueryClientProvider>,
    );
  });
  const sheet = document.querySelector('[role="dialog"]') as HTMLElement;
  assert.ok(sheet, "the preview opens as a dialog");
  const tabs = [...sheet.querySelectorAll('[role="tab"]')];
  assert.deepEqual(tabs.map(tab => tab.textContent?.replace(/\d+$/,"")),["Results","Files","Traces"]);
  assert.ok(sheet.querySelector("table"), "Results is open by default");
  await act(async () => (tabs[2] as HTMLButtonElement).click());
  const text = sheet.textContent ?? "";
  assert.match(text, /Summarise the rea repo/);
  assert.match(text, /Ensemble agent/);
  assert.match(text, /Checkoutrea-summary/, "the run shows the readable checkout name");
  assert.equal(sheet.querySelector('[title="/workspace/runs/rea-summary"]')?.textContent, "Checkoutrea-summary", "the full path is available without replacing the task title");
  assert.match(text, /copilot/);
  assert.match(text, /mai-code-1\.1-flash/);
  assert.match(text, /gemini-2\.5-flash/, "the model that answered is shown");
  assert.ok(sheet.querySelector(".text-warn"), "an answer from another model than the one asked for is flagged");
  assert.match(text, /Bash/);
  assert.match(text, /3\.2s/, "each tool call shows its time");
  assert.match(text, /\$0\.012/);
  const open = [...sheet.querySelectorAll("button")].find((button) => /Open task/.test(button.textContent ?? ""));
  assert.ok(open, "Open task is in the sheet's header");
  assert.ok(![...sheet.querySelectorAll("button")].some((button) => /Run again/.test(button.textContent ?? "")), "a finished run offers no Run again");

  const resultTab = [...sheet.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === "Results") as HTMLButtonElement;
  await act(async () => resultTab.click());
  assert.ok(sheet.querySelector("table"), "the result renders its Markdown table");

  const close = sheet.querySelector('[aria-label="Close"]') as HTMLButtonElement;
  await act(async () => close.click());
  assert.equal(closed, 1);
  await act(async () => open!.click());
  assert.equal(closed, 2, "Open task closes the sheet and opens the task beside the list, as a history row does");
  await act(async () => root.unmount());
  host.remove();
  client.clear();
});

test("a stopped run the person can rerun offers Run again in the sheet; the cost is the history row's", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  client.setQueryData(["run", "run-1"], { run: { ...run, outcome: "cancelled", canRetry: true, cost: { costUsd: null, credits: 3.5 } }, job: { ...job, status: "cancelled" } });
  const retried: string[] = [];
  const original = api.retryJob;
  api.retryJob = async (id: string) => {
    retried.push(id);
    return { jobId: "job-2" };
  };
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><RunPreview runId="run-1" onClose={() => {}} /></QueryClientProvider>));
    const sheet = document.querySelector('[role="dialog"]') as HTMLElement;
    assert.match(sheet.textContent ?? "", /Cost3\.5 credits/);
    const again = [...sheet.querySelectorAll("button")].find((button) => /Run again/.test(button.textContent ?? "")) as HTMLButtonElement;
    assert.ok(again, "Run again is offered");
    await act(async () => again.click());
    assert.deepEqual(retried, ["job-1"]);
    assert.match(again.textContent ?? "", /Queued/);
    assert.equal(again.disabled, true, "one click queues one run");
  } finally {
    api.retryJob = original;
    await act(async () => root.unmount());
    host.remove();
    client.clear();
  }
});

test("tool JSON renders readable newlines, raw/copy preserve the record, and Said shows only distinct commentary", async () => {
  const content = 'first line\n+const answer = "hello";\nlast line';
  const output = JSON.stringify({ content, detailedContent: content });
  const partial = '{"content":"first\\nsecond\\ntruncated';
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
  client.setQueryData(["run", run.id], { run: {
    ...run,
    steps: [
      { ...run.steps[1]!, output, toolCalls: [{ name: "bash", args: '{"command":"echo hello","initial_wait":120}', output, ok: true }] },
      { ...run.steps[1]!, id: "partial", index: 2, output: partial, toolCalls: [{ name: "bash", output: partial, ok: false }] },
      { ...run.steps[1]!, id: "comment", index: 3, output: "I will fix this.", toolCalls: [{ name: "read", output: "No file", ok: false }] },
    ],
  }, job });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  let copied = "";
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { copied = text; } } });
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><RunPreview runId={run.id} onClose={() => {}} /></QueryClientProvider>));
    const sheet = document.querySelector('[role="dialog"]') as HTMLElement;
    await act(async () => (sheet.querySelectorAll('[role="tab"]')[2] as HTMLButtonElement).click());
    await act(async () => ([...sheet.querySelectorAll("button")].find(button => button.textContent === "Expand all")!).click());
    const blocks = [...sheet.querySelectorAll("pre")];
    assert.equal(blocks[0]!.textContent, "command:\necho hello\n\ninitial_wait:\n120");
    assert.equal(blocks[1]!.textContent, content);
    assert.equal(blocks[2]!.textContent, "first\nsecond\ntruncated");
    assert.match(sheet.textContent ?? "", /Stored JSON is incomplete/);
    assert.equal((sheet.textContent?.match(/Said/g) ?? []).length, 1);
    assert.match(sheet.textContent ?? "", /I will fix this\./);
    const raw = sheet.querySelector('[aria-label="Show raw output"]') as HTMLButtonElement;
    await act(async () => raw.click());
    assert.equal(raw.getAttribute("aria-pressed"), "true");
    assert.equal(blocks[1]!.textContent, output);
    await act(async () => (sheet.querySelector('[aria-label="Copy raw output"]') as HTMLButtonElement).click());
    assert.equal(copied, output);
    await act(async () => raw.click());
    assert.equal(blocks[1]!.textContent, content);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => { throw new Error("denied"); } } });
    await act(async () => (sheet.querySelector('[aria-label="Copy raw output"]') as HTMLButtonElement).click());
    assert.match(sheet.querySelector('[role="alert"]')?.textContent ?? "", /Could not copy/);
  } finally {
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
    await act(async () => root.unmount());
    host.remove();
    client.clear();
  }
});

test("inside a run: what it used of the person's plan, from the agent's readings before and after; nothing without them", async () => {
  for (const [planUsage, expected] of [
    [{ agent: "claude-code", startedAt: "", endedAt: "", changes: [{ id: "five_hour", label: "5-hour limit", kind: "session", points: 3, startedOver: false }, { id: "seven_day", label: "Weekly limit", kind: "weekly", points: 1, startedOver: false }] }, "5-hour 3% · Weekly 1%"],
    [null, null],
  ] as const) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
    client.setQueryData(["run", "run-1"], { run, job: { ...job, planUsage } });
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <RunPreview runId="run-1" onClose={() => undefined} />
        </QueryClientProvider>,
      );
    });
    const fact = document.querySelector("[data-run-plan-usage]");
    assert.equal(fact?.textContent ?? null, expected);
    if (expected) assert.match(fact!.closest("[title]")?.getAttribute("title") ?? "", /your Claude plan/);
    await act(async () => root.unmount());
    host.remove();
    client.clear();
  }
});

test("the checkout fact handles Windows paths, unprepared runs and existing UUID folders without changing the task title", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    for (const [folder, label] of [
      ["C:\\workspace\\runs\\graph-shortest-path", "graph-shortest-path"],
      [null, "Not prepared"],
      ["/workspace/runs/00000000-0000-4000-8000-000000000001", "Its own checkout"],
    ] as const) {
      await act(async () => {
        client.setQueryData(["run", run.id], { run, job: { ...job, folder } });
        root.render(<QueryClientProvider client={client}><RunPreview runId={run.id} onClose={() => {}} /></QueryClientProvider>);
      });
      const sheet = document.querySelector('[role="dialog"]')!;
      assert.match(sheet.textContent ?? "", /Summarise the rea repo/);
      assert.ok(sheet.textContent?.includes(`Checkout${label}`));
      assert.ok(!sheet.textContent?.includes("00000000-0000-4000-8000-000000000001"));
    }
  } finally {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
  }
});
