import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CODE_ENGINES, ENGINE_LABELS } from "@ensemble/shared-types";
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
  assert.match(text, /Copilot/);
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
    assert.match(sheet.textContent ?? "", /Ensemble3\.5 credits/);
    const again = [...sheet.querySelectorAll("button")].find((button) => /Run again/.test(button.textContent ?? "")) as HTMLButtonElement;
    assert.ok(again, "Run again is offered");
    await act(async () => again.click());
    assert.deepEqual(retried, ["job-1"]);
    for (let attempt = 0; attempt < 50 && !again.textContent?.includes("Queued"); attempt++) {
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    }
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
    [{ agent: "claude-code", startedAt: "", endedAt: "", changes: [{ id: "five_hour", label: "5-hour limit", kind: "session", points: 3, startedOver: false }, { id: "seven_day", label: "Weekly limit", kind: "weekly", points: 1, startedOver: false }] }, "5-hour: 3 percentage points · Weekly: 1 percentage point"],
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
    if (expected) assert.match(fact!.parentElement?.textContent ?? "", /Claude plan change/);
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

async function inspectRun(nextRun: RunDetail, nextJob: RunJob | null, inspect: (sheet: HTMLElement) => void | Promise<void>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
  client.setQueryData(["run", nextRun.id], { run: nextRun, job: nextJob });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><RunPreview runId={nextRun.id} onClose={() => {}} /></QueryClientProvider>));
    await inspect(document.querySelector('[role="dialog"]') as HTMLElement);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
  }
}

test("each coding engine has compact requested-model metadata, including ACP jobs from older Runs responses", async () => {
  for (const engine of CODE_ENGINES) {
    for (const legacy of [false, true]) {
      const nextJob: RunJob = { ...job, engine: legacy ? "ensemble" : engine, provider: legacy ? engine : null, engineName: legacy ? "Ensemble agent" : ENGINE_LABELS[engine], model: "gpt-6", modelUsed: "gpt-6", reasoningEffort: "low" };
      await inspectRun({ ...run, requestedModel: "gpt-6", steps: [] }, nextJob, sheet => {
        const metadata = sheet.querySelector("[data-run-model]")!;
        const engineLabel = engine === "copilot-cli" ? "Copilot" : ENGINE_LABELS[engine];
        assert.equal(metadata.querySelector("dd")?.textContent, engineLabel);
        assert.equal((sheet.textContent?.match(new RegExp(engineLabel, "g")) ?? []).length, 1, "the engine is shown once");
        assert.equal((metadata.textContent?.match(/gpt-6/g) ?? []).length, 1, "an identical reported model is not repeated");
        assert.match(metadata.textContent ?? "", /Requestedgpt-6Thinkinglow/);
        assert.equal(metadata.querySelector("[data-run-reported-model]"), null);
        assert.doesNotMatch(metadata.textContent ?? "", /Harness|Answered by|GitHub Copilot/);
      });
    }
  }
});

test("reported model details appear for a changed model, agent defaults, and multiple models, without inventing an answer", async () => {
  const scenarios = [
    { requested: "gpt-6", actual: "gemini-2.5-flash", models: [], primary: /Requestedgpt-6/, reported: "Reported modelgemini-2.5-flash", warning: true },
    { requested: "auto", actual: "gpt-6", models: [], primary: /RequestedAgent default/, reported: "Reported modelgpt-6", warning: false },
    { requested: "default", actual: "gpt-6", models: [], primary: /RequestedAgent default/, reported: "Reported modelgpt-6", warning: false },
    { requested: "claude-sonnet-4-6", actual: "claude-sonnet-4-6-20260101", models: [], primary: /Requestedclaude-sonnet-4-6/, reported: null, warning: false },
    { requested: "gpt-6", actual: null, models: ["gemini-2.5-flash", "gpt-6"], primary: /Requestedgpt-6/, reported: "Reported modelsgemini-2.5-flash · gpt-6", warning: false },
    { requested: "", actual: "gpt-6", models: [], primary: /Reported modelgpt-6/, reported: null, warning: false },
    { requested: "", actual: "gpt-6", models: ["gemini-2.5-flash", "gpt-6"], primary: /Reported modelsgemini-2.5-flash · gpt-6/, reported: null, warning: false },
    { requested: "gpt-6", actual: null, models: [], primary: /Requestedgpt-6/, reported: null, warning: false },
    { requested: "", actual: null, models: [], primary: /ModelNot reported/, reported: null, warning: false },
  ];
  for (const scenario of scenarios) {
    const steps = scenario.models.map((model, index) => ({ ...run.steps[2]!, id: `m-${index}`, index, model }));
    await inspectRun({ ...run, requestedModel: scenario.requested, steps }, { ...job, model: scenario.requested, modelUsed: scenario.actual, reasoningEffort: "default" }, sheet => {
      const metadata = sheet.querySelector("[data-run-model]")!;
      assert.match(metadata.textContent ?? "", scenario.primary);
      assert.equal(metadata.querySelector("[data-run-reported-model]")?.textContent ?? null, scenario.reported);
      assert.equal(Boolean(metadata.querySelector('[aria-label="Different from requested model"]')), scenario.warning);
      assert.doesNotMatch(metadata.textContent ?? "", /Thinkingdefault|Answered by|Not yet/);
    });
  }
});

test("usage separates estimates, Ensemble credits, tokens, and each vendor's counted or percentage-point plan changes", async () => {
  const changes = [{ id: "window", label: "Weekly limit", kind: "weekly" as const, points: 0.1, startedOver: false }];
  const scenarios = [
    { agent: "copilot-cli" as const, changes: [{ ...changes[0]!, label: "Monthly AI credits", used: 0, unit: "AI credits" }], expected: /Copilot plan changeMonthly: 0 AI credits/ },
    { agent: "copilot-cli" as const, changes: [{ ...changes[0]!, label: "Premium requests", used: 0.025, unit: "premium requests" }], expected: /Copilot plan change0\.025 premium requests/ },
    { agent: "claude-code" as const, changes, expected: /Claude plan changeWeekly: 0\.1 percentage points/ },
    { agent: "codex" as const, changes: [{ ...changes[0]!, scope: "GPT-6", startedOver: true }], expected: /ChatGPT plan changeWeekly \(GPT-6\): 0\.1 percentage points since reset/ },
    { agent: "cursor-agent" as const, changes: [{ ...changes[0]!, label: "Monthly · Cursor models", scope: "Cursor models" }], expected: /Cursor plan changeMonthly · Cursor models: 0\.1 percentage points/ },
    { agent: "grok-cli" as const, changes, expected: /Grok plan changeWeekly: 0\.1 percentage points/ },
    { agent: "kimi-code" as const, changes, expected: /Kimi plan changeWeekly: 0\.1 percentage points/ },
    { agent: "opencode" as const, changes, expected: /OpenCode plan changeWeekly: 0\.1 percentage points/ },
  ];
  for (const scenario of scenarios) {
    const planUsage = { agent: scenario.agent, startedAt: at(0), endedAt: at(20), changes: scenario.changes };
    const nextJob = { ...job, planUsage };
    const original = JSON.stringify(nextJob);
    await inspectRun(run, nextJob, sheet => {
      const usage = sheet.querySelector("[data-run-usage]")!;
      assert.equal(sheet.querySelectorAll("[data-run-usage]").length, 1);
      assert.match(usage.textContent ?? "", /Estimated cost\$0\.012/);
      assert.match(usage.textContent ?? "", /Tokens1,200 in · 300 out/);
      assert.match(usage.textContent ?? "", scenario.expected);
      if (scenario.agent !== "copilot-cli") assert.doesNotMatch(usage.textContent ?? "", /AI credits|premium requests/);
    });
    assert.equal(JSON.stringify(nextJob), original, "displaying usage preserves the reported data");
  }
  await inspectRun({ ...run, cost: { costUsd: null, credits: 3.5 } }, job, sheet => {
    const usage = sheet.querySelector("[data-run-usage]")!;
    assert.match(usage.textContent ?? "", /Ensemble3\.5 credits/);
    assert.doesNotMatch(usage.textContent ?? "", /\$|AI credits|plan change/);
  });
});

test("usage keeps unavailable values distinct from measured zero, and supports runs without a job", async () => {
  for (const cost of [undefined, { costUsd: null, credits: null }]) {
    await inspectRun({ ...run, cost }, { ...job, costUsd: 99, tokensIn: 0, tokensOut: 0 }, sheet => {
      const usage = sheet.querySelector("[data-run-usage]")!;
      assert.match(usage.textContent ?? "", /CostNot reportedTokensNot reported/);
      assert.doesNotMatch(usage.textContent ?? "", /\$0|\$99|plan change|credits/);
    });
  }
  await inspectRun({ ...run, cost: { costUsd: 0, credits: null } }, job, sheet => {
    assert.match(sheet.querySelector("[data-run-usage]")?.textContent ?? "", /Estimated cost\$0Tokens/);
  });
  await inspectRun({ ...run, cost: { costUsd: null, credits: 0 } }, job, sheet => {
    assert.match(sheet.querySelector("[data-run-usage]")?.textContent ?? "", /Ensemble0 credits/);
  });
  await inspectRun({ ...run, steps: [{ ...run.steps[2]!, tokensIn: 250, tokensOut: 80 }] }, null, sheet => {
    assert.match(sheet.querySelector("[data-run-usage]")?.textContent ?? "", /Tokens250 in · 80 out/);
    assert.match(sheet.querySelector("[data-run-model]")?.textContent ?? "", /Reported modelgemini-2.5-flash/);
  });
});

test("with the agent's own report, the run shows requested next to reported only where both exist, and never a step's asked-for model as the answer", async () => {
  const requested = { model: "gpt-6", effort: "high", context: null, fast: false } as const;
  const none = { model: null, effort: null, context: null, contextTokens: null, fast: null } as const;
  const engineJob: RunJob = { ...job, engine: "codex", engineName: "Codex", provider: null, model: "gpt-6", modelUsed: null, reasoningEffort: "high", requested };
  // The step carries the model the run asked for; the agent reported none.
  const steps = [{ ...run.steps[2]!, model: "gpt-6-old" }];
  await inspectRun({ ...run, requestedModel: "gpt-6", steps }, { ...engineJob, reported: none }, sheet => {
    const metadata = sheet.querySelector("[data-run-model]")!;
    assert.match(metadata.textContent ?? "", /Requestedgpt-6Thinkinghigh/);
    assert.equal(metadata.querySelector("[data-run-reported-model]"), null, "no reported model is invented from a step");
    assert.equal(metadata.querySelector("[data-run-reported-effort]"), null);
  });
  await inspectRun({ ...run, requestedModel: "gpt-6", steps }, { ...engineJob, modelUsed: "gpt-5.5", reported: { ...none, model: "gpt-5.5", effort: "medium" } }, sheet => {
    const metadata = sheet.querySelector("[data-run-model]")!;
    assert.equal(metadata.querySelector("[data-run-reported-model]")?.textContent, "Reported modelgpt-5.5");
    assert.equal(metadata.querySelector("[data-run-reported-effort]")?.textContent, "Reported thinkingmedium");
    assert.doesNotMatch(metadata.textContent ?? "", /gpt-6-old/);
  });
  await inspectRun({ ...run, requestedModel: "gpt-6", steps }, { ...engineJob, requested: { ...requested, effort: null }, reasoningEffort: null, modelUsed: "gpt-6", reported: { ...none, model: "gpt-6", effort: "medium" } }, sheet => {
    assert.equal(sheet.querySelector("[data-run-reported-effort]"), null, "a reported effort with nothing asked for is not a comparison");
  });
});

test("a cloud run names its cloud and status, and says when the picked model was not offered there", async () => {
  const cloud = { agent: "cursor-agent", name: "Cursor cloud", status: "finished", url: null, repo: "ensemblework/ensemble", branch: null, pullRequest: null, model: null, modelSkipped: "gpt-6" } as const;
  await inspectRun(run, { ...job, engine: "cursor-agent", engineName: "Cursor", provider: null, cloud }, sheet => {
    const fact = sheet.querySelector("[data-run-cloud]")!;
    assert.match(fact.textContent ?? "", /Cursor cloud·Finished/);
    assert.match(fact.textContent ?? "", /Its own model; gpt-6 is not offered there/);
  });
  await inspectRun(run, { ...job, cloud: null }, sheet => assert.equal(sheet.querySelector("[data-run-cloud]"), null));
});

test("usage from a newer server: zero tokens are a reading, missing tokens are not, plan runs show no dollars, and other runs in the plan window are named", async () => {
  const usage = { tokensIn: 0, tokensOut: 0, tokensFrom: "agent", billing: "api", costFrom: null } as const;
  await inspectRun(run, { ...job, tokensIn: 0, tokensOut: 0, usage }, sheet => {
    const text = sheet.querySelector("[data-run-usage]")?.textContent ?? "";
    assert.match(text, /Tokens0 in · 0 out/);
    assert.match(text, /Billed toAPI key/);
  });
  await inspectRun({ ...run, cost: { costUsd: null, credits: null } }, { ...job, usage: { ...usage, tokensIn: null, tokensOut: null, tokensFrom: null, billing: "plan" } }, sheet => {
    const text = sheet.querySelector("[data-run-usage]")?.textContent ?? "";
    assert.match(text, /CostCovered by the planTokensNot reported/);
    assert.match(text, /Billed toThe agent's plan/);
    assert.doesNotMatch(text, /\$/);
  });
  await inspectRun({ ...run, cost: { costUsd: 0.5, credits: null } }, { ...job, costUsd: 0.5, usage: { ...usage, tokensIn: 10, tokensOut: 5, billing: "unknown", costFrom: "agent" } }, sheet => {
    const text = sheet.querySelector("[data-run-usage]")?.textContent ?? "";
    assert.match(text, /Reported cost\$0\.50?/);
    assert.match(text, /Billed toNot known/);
  });
  const planUsage = { agent: "claude-code" as const, startedAt: at(0), endedAt: at(20), otherRuns: 2, changes: [{ id: "five_hour", label: "5-hour limit", kind: "session" as const, points: 3, startedOver: false }] };
  await inspectRun(run, { ...job, planUsage }, sheet => {
    assert.equal(sheet.querySelector("[data-run-plan-others]")?.textContent, "Includes 2 other runs of this agent in the same window");
  });
});

test("the sheet links to the run that started it and lists the runs it started", async () => {
  const children = [
    { id: "run-build", title: "Builder · Retry wrapper", role: "Builder", outcome: "succeeded", startedAt: at(2), endedAt: at(9) },
    { id: "run-review", title: "Reviewer · Check the wrapper", role: "Reviewer", outcome: null, startedAt: at(10), endedAt: null },
  ];
  await inspectRun({ ...run, parent: { id: "run-lead", title: "Add retries to the API client" }, children, childCount: 3 }, job, sheet => {
    const parent = sheet.querySelector<HTMLAnchorElement>("[data-testid=run-parent]")!;
    assert.equal(parent.textContent, "Started by Add retries to the API client");
    assert.equal(parent.getAttribute("href"), "/runs?run=run-lead");
    const list = sheet.querySelector("[data-testid=run-children]")!;
    assert.deepEqual([...list.querySelectorAll("a")].map((link) => [link.textContent, link.getAttribute("href")]), [["Builder · Retry wrapper", "/runs?run=run-build"], ["Reviewer · Check the wrapper", "/runs?run=run-review"]]);
    assert.match(list.textContent ?? "", /1 more run not listed\./);
  });
  await inspectRun(run, job, sheet => {
    assert.equal(sheet.querySelector("[data-testid=run-parent]"), null);
    assert.equal(sheet.querySelector("[data-testid=run-children]"), null, "a run that started none lists nothing");
  });
});
