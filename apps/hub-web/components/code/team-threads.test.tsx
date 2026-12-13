import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { shortAgo } from "@/lib/code-agent";
import type { RoleRecord } from "@/lib/roles";
import { CodeHome } from "./code-home.js";

Object.defineProperty(globalThis, "self", { configurable: true, value: window });
(globalThis as { React?: typeof React }).React = React;
Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });

const at = "2026-12-03T10:00:00.000Z";
const later = "2026-12-03T10:20:00.000Z";
function role(id: string, name: string, over: Partial<RoleRecord> = {}): RoleRecord {
  return { id, slug: id, name, summary: "", instructions: "", skillIds: [], skills: [], agent: null, model: null, effort: null, mode: "prefer", canEdit: true, leads: false, templateId: null, position: 0, createdAt: at, updatedAt: at, ...over };
}
const ROLES = [role("lead", "Orchestrator", { leads: true }), role("b", "Builder", { agent: "codex", model: "gpt-6.1-terra" }), role("r", "Reviewer"), role("t", "Tester")];
const PLACE = { deviceId: null, deviceName: null, folder: null, workdir: null };
const LEAD = "4a1c2a7c-5b3c-4f4e-9a21-3d1c2b4a5e6f";
const BUILDER = "5b1c2a7c-5b3c-4f4e-9a21-3d1c2b4a5e6f";
const REVIEWER = "6c1c2a7c-5b3c-4f4e-9a21-3d1c2b4a5e6f";
const TESTER = "7d1c2a7c-5b3c-4f4e-9a21-3d1c2b4a5e6f";
const OTHER = "8e1c2a7c-5b3c-4f4e-9a21-3d1c2b4a5e6f";
const last = (id: string, status: string, engine = "claude-code", model = "claude-opus-5-5") => ({ id, status, engine, model });
const row = (id: string, title: string, over: Record<string, unknown> = {}) => ({ id, title, createdAt: at, updatedAt: at, turns: 1, last: null, place: PLACE, ...over });
const THREADS = [
  row(LEAD, "Add retries to the API client", { last: last("j2", "succeeded"), updatedAt: later }),
  row(BUILDER, "Builder · Retry wrapper", { parentId: LEAD, role: { id: "b", name: "Builder" }, last: last("jb", "running", "codex", "gpt-6.1-terra"), createdAt: "2026-12-03T10:01:00.000Z" }),
  row(REVIEWER, "Reviewer · Review the retry wrapper", { parentId: LEAD, role: { id: "r", name: "Reviewer" }, last: last("jr", "succeeded"), createdAt: "2026-12-03T10:02:00.000Z" }),
  row(TESTER, "Tester · Tests for retries", { parentId: LEAD, role: { id: "t", name: "Tester" }, last: last("jt", "running", "copilot-cli", "mai-code-2"), createdAt: "2026-12-03T10:03:00.000Z" }),
  row(OTHER, "Fix the flaky board test", { last: last("jo", "succeeded") }),
];
const turn = (id: string, over: Record<string, unknown>) => ({
  id, taskId: LEAD, title: "Add retries", priority: "p1", kind: "code", status: "succeeded", position: null, executionMode: "sandbox", delivery: "local", useCredentials: false, askBeforePublish: false,
  folder: null, repoUrl: null, branch: "", provider: "claude-code", model: "claude-opus-5-5", progress: null, summary: "", error: null, turns: 1, toolCalls: 2, tokensIn: 0, tokensOut: 0,
  maxToolCalls: 80, maxMinutes: 30, continueFromJobId: null, instructions: "", runId: null, files: [], reviewId: null, createdAt: at, startedAt: at, finishedAt: "2026-12-03T10:02:00.000Z", ...over,
});
const child = (id: string, name: string, roleId: string, state: string, over: Record<string, unknown> = {}) => ({ id, title: "Step", role: { id: roleId, name }, agent: "codex", model: "gpt-6.1-terra", state, lastLine: null, needsYou: state === "needs_you", question: null, round: 1, isolation: "shared", branch: null, report: null, jobId: null, updatedAt: at, ...over });
const LEAD_DETAIL = {
  thread: { id: LEAD, title: "Add retries to the API client", place: PLACE, team: { on: true, roleIds: ["lead", "b", "r", "t"] }, parent: null, role: null },
  turns: [
    turn("j1", { instructions: "Add retries with backoff to the hub-web API client.", runId: "run1", summary: "Plan, in four steps." }),
    turn("j2", { instructions: "Ensemble: your team finished round 1. Each role's report follows.", wake: true, continueFromJobId: "j1", summary: "The Reviewer found 1 critical and 1 important issue." }),
  ],
  asks: [],
  children: [
    child(BUILDER, "Builder", "b", "running", { lastLine: "Fixing 2 findings from round 1 in lib/api.ts", round: 2 }),
    child(REVIEWER, "Reviewer", "r", "done", { agent: "claude-code", model: "claude-opus-5-5" }),
    child(TESTER, "Tester", "t", "needs_you", { agent: "copilot-cli", model: "mai-code-2", lastLine: "Asks: may it start the dev server on port 3000?" }),
  ],
  plan: [{ title: "Retry wrapper with backoff", roles: ["Builder"], status: "done" }],
  reports: [{ childId: REVIEWER, jobId: "jr", role: "Reviewer", agent: "claude-code", model: "claude-opus-5-5", round: 1, outcome: "done", text: "Spec met except the auth case.", findings: [{ severity: "critical", text: "Retries forever on a 401" }], at }],
  wakes: { count: 1, max: 30 },
};
const call = (id: string, name: string, args: unknown, output: unknown) => ({ id, name, args, output: JSON.stringify(output), ok: true });
const RUN = {
  run: {
    id: "run1",
    startedAt: at,
    endedAt: "2026-12-03T10:02:00.000Z",
    outcome: "succeeded",
    result: null,
    steps: [
      { id: "s1", index: 0, title: "Tools", status: "done", output: null, error: null, model: null, credits: null, toolCalls: [call("c1", "mcp__ensemble__ensemble_delegate", { role: "builder", task: "Add a retry wrapper to lib/api.ts.", title: "Retry wrapper" }, { id: BUILDER, role: "Builder", status: "queued" })] },
      { id: "s2", index: 1, title: "Tools", status: "done", output: null, error: null, model: null, credits: null, toolCalls: [call("c2", "mcp__ensemble__ensemble_message_role", { id: BUILDER, message: "Fix the 401 retry.\nThen run the tests." }, { id: BUILDER, status: "queued" })] },
      { id: "s3", index: 2, title: "Tools", status: "done", output: null, error: null, model: null, credits: null, toolCalls: [call("c3", "mcp__ensemble__ensemble_team", { plan: [{ title: "Retry wrapper" }] }, { plan: "kept" })] },
    ],
  },
  job: null,
};
const CHILD_DETAIL = {
  thread: { id: BUILDER, title: "Builder · Retry wrapper", place: PLACE, team: null, parent: { id: LEAD, title: "Add retries to the API client" }, role: { id: "b", name: "Builder" }, roleTitle: "Retry wrapper" },
  turns: [turn("jb", { taskId: BUILDER, status: "succeeded", provider: "codex", model: "gpt-6.1-terra", instructions: "Add a retry wrapper to lib/api.ts.", summary: "Added the wrapper." })],
  asks: [],
  children: [],
  plan: null,
  reports: [],
};

function server(over: Record<string, unknown> = {}) {
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = url.replace(/^https?:\/\/[^/]+/, "").split("?")[0]!;
    const answers: Record<string, unknown> = {
      "/api/shell": { hostCode: true, modules: "code,skills,workspace", user: { name: "Mira Chen" } },
      "/api/settings": { settings: { ideTheme: { activeId: "builtin:ensemble-default", favourites: [] } } },
      "/api/code/reviews": { reviews: [], ttlDays: 14 },
      "/api/code/repos": { repos: [], roots: [] },
      "/api/roles": { roles: ROLES },
      "/api/agent/threads": { threads: THREADS },
      "/api/agent/projects": { projects: [] },
      [`/api/agent/threads/${LEAD}`]: LEAD_DETAIL,
      [`/api/agent/threads/${BUILDER}`]: CHILD_DETAIL,
      "/api/runs/run1": RUN,
      "/api/subscriptions": { computers: [{ id: "c1", name: "This Mac", local: true, online: true, agents: [{ id: "claude-code", via: "cli", version: "1", signedIn: true, models: [{ id: "claude-opus-5-5", label: "Opus 5.5", isDefault: true }], checkedAt: at }] }] },
      ...over,
    };
    return new Response(JSON.stringify(answers[path] ?? {}), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { restore: () => void (globalThis.fetch = real) };
}

async function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(<QueryClientProvider client={client}><CodeHome jobId={null} file={null} onCloseRun={() => undefined} /></QueryClientProvider>));
  const view = {
    host,
    async settle(rounds = 10) {
      for (let i = 0; i < rounds; i += 1) await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 10))));
    },
    shown: () => [...host.querySelectorAll<HTMLElement>('[data-testid="agent-view"]')].find((node) => !node.closest(".hidden"))!,
    async click(element: Element | null | undefined) {
      assert.ok(element, "the element is there");
      await act(async () => (element as HTMLElement).click());
      await view.settle();
    },
    session: (title: string) => [...host.querySelectorAll<HTMLButtonElement>('[data-testid="agent-session"], [data-testid="agent-session-child"]')].find((node) => node.textContent?.includes(title)) ?? null,
    async done() {
      await act(async () => root.unmount());
      host.remove();
      client.clear();
      window.localStorage.clear();
    },
  };
  await view.settle();
  return view;
}

test("the sessions nest a lead's roles' threads under it, with their role and state, and fold with it", async (t) => {
  t.mock.method(Date, "now", () => Date.parse(later));
  const fake = server({ "/api/agent/threads": { threads: THREADS.map((thread) => thread.id === REVIEWER ? { ...thread, updatedAt: new Date(Date.parse(later) - 700 * 86_400_000).toISOString() } : thread) } });
  const view = await mount();
  try {
    const team = view.host.querySelector('[data-testid="agent-session-team"]')!;
    assert.ok(team, "open while its roles work");
    const rows = [...team.querySelectorAll<HTMLElement>('[data-testid="agent-session-child"]')];
    assert.deepEqual(rows.map((node) => [node.querySelector(".truncate")?.firstChild?.textContent, node.dataset.state, node.querySelector(".code-session-time")?.textContent]), [
      ["Builder · Retry wrapper", "running", shortAgo(at)],
      ["Reviewer · Review the retry wrapper", "done", "1y"],
      ["Tester · Tests for retries", "running", shortAgo(at)],
    ]);
    assert.deepEqual(rows.map((node) => [...node.children].map((part) => part.querySelector("[data-provider-logo]")?.getAttribute("data-provider-logo") ?? (part.classList.contains("truncate") ? "title" : part.tagName))), [
      ["openai", "title", "TIME"], ["claude", "title", "TIME"], ["copilot", "title", "TIME"],
    ]);
    assert.ok(rows.every((node) => !node.querySelector(".code-session-model, .code-session-dot")));
    for (const node of rows) {
      assert.ok((node.querySelector("time")?.textContent?.length ?? Infinity) <= 3, "nested rows keep compact ages while running");
      assert.doesNotMatch(node.textContent ?? "", /gpt-6\.1-terra|claude-opus-5-5|mai-code-2/);
    }
    assert.match(rows[0]!.querySelector(".sr-only")?.textContent ?? "", /Running/);
    assert.equal(view.host.querySelectorAll('[data-testid="agent-session"]').length, 2, "the roles' threads are not listed on their own");
    const lead = view.session("Add retries to the API client")!;
    assert.equal(lead.querySelector(".code-session-time")?.textContent, shortAgo(later));
    assert.match(lead.querySelector(".sr-only")?.textContent ?? "", /Team working/, "team activity remains accessible");
    await view.click(lead);
    const needsYou = view.session("Tester · Tests for retries")!;
    assert.equal(needsYou.dataset.state, "needs_you");
    assert.equal(needsYou.querySelector("time")?.textContent, shortAgo(at));
    assert.match(needsYou.querySelector(".sr-only")?.textContent ?? "", /Needs you/);
    assert.equal(needsYou.firstElementChild?.getAttribute("title"), "Needs you");
    await view.settle(30);
    const runningRole = view.session("Builder · Retry wrapper")!;
    assert.equal(runningRole.firstElementChild?.children.length, 1, "a running role keeps only its provider logo in the first slot");
    assert.equal(runningRole.firstElementChild?.firstElementChild?.getAttribute("data-provider-logo"), "openai");
    const fold = view.host.querySelector<HTMLButtonElement>('button[aria-label="Hide its team"]')!;
    assert.equal(fold.getAttribute("aria-expanded"), "true");
    await view.click(fold);
    assert.equal(view.host.querySelector('[data-testid="agent-session-team"]'), null);
    assert.equal(view.host.querySelector('button[aria-label="Show its team"]')?.getAttribute("aria-expanded"), "false");
  } finally {
    await view.done();
    fake.restore();
  }
});

test("session rows keep provider, ellipsized title and an age of at most three characters, without model text", async (t) => {
  const now = Date.parse(later);
  t.mock.method(Date, "now", () => now);
  const minute = 60_000, day = 86_400_000;
  const ages = [
    [0, "now"], [minute, "1m"], [55 * minute, "55m"], [60 * minute, "1h"], [23 * 60 * minute, "23h"],
    [day, "1d"], [2 * day, "2d"], [14 * day, "2w"], [699 * day, "99w"], [700 * day, "1y"], [3650 * day, "10y"], [36_500 * day, "99y"],
  ] as const;
  const states = ["running", "waiting_approval", "failed", "queued", "claimed", "stopping"];
  const threads = ages.map(([ms], index) => row(`age-${index}`, `Session ${index}: ${"A long chat title that needs room ".repeat(4)}`, {
    updatedAt: new Date(now - ms).toISOString(),
    last: index === ages.length - 1 ? null : last(`j-${index}`, states[index] ?? "succeeded", index % 2 ? "codex" : "claude-code", index % 2 ? "gpt-6.1-terra" : "claude-opus-5-5"),
  }));
  window.localStorage.setItem("ensemble.code.seen", JSON.stringify({ "age-6": "j-6" }));
  const fake = server({ "/api/agent/threads": { threads } });
  const view = await mount();
  try {
    await view.click([...view.host.querySelectorAll<HTMLButtonElement>(".agent-more")].find((button) => button.textContent?.startsWith("Show ")));
    const sessions = [...view.host.querySelectorAll<HTMLElement>('[data-testid="agent-session"]')];
    assert.equal(sessions.length, ages.length);
    for (const [index, node] of sessions.entries()) {
      const [mark, title, time] = [...node.children];
      assert.equal(node.children.length, 3, "only the provider, title and age occupy the row");
      assert.equal(mark?.querySelector("[data-provider-logo]")?.getAttribute("data-provider-logo"), index === ages.length - 1 ? "ensemble" : index % 2 ? "openai" : "claude");
      assert.equal(title?.firstChild?.textContent, threads[index]!.title, "the full title remains available for ellipsis");
      assert.ok(title?.classList.contains("truncate") && title.classList.contains("min-w-0") && title.classList.contains("flex-1"));
      assert.equal(node.title, threads[index]!.title, "hover reveals the full title");
      assert.equal(time?.tagName, "TIME");
      assert.equal(time?.textContent, ages[index]![1]);
      assert.ok((time?.textContent?.length ?? 0) <= 3);
      assert.equal(time?.getAttribute("datetime"), threads[index]!.updatedAt, "the exact old date is retained");
      assert.equal(time?.getAttribute("title"), threads[index]!.updatedAt);
      assert.equal(node.querySelector(".code-session-model, .code-session-dot"), null);
      assert.doesNotMatch(node.textContent ?? "", /gpt-6\.1-terra|claude-opus-5-5|opus-5-5/);
    }
    assert.equal(sessions[0]!.dataset.state, "running");
    assert.match(sessions[0]!.querySelector(".sr-only")?.textContent ?? "", /Running/);
    assert.match(sessions[1]!.querySelector(".sr-only")?.textContent ?? "", /Needs you/);
    assert.equal(sessions[6]!.dataset.state, "read");
    assert.equal(sessions[7]!.dataset.state, "new");
    assert.ok(sessions[7]!.children[1]?.classList.contains("font-medium"), "unread titles stay emphasized");
    await view.settle(30);
    assert.equal(sessions[0]!.firstElementChild?.children.length, 1, "a running session keeps only its provider logo in the first slot");
    assert.equal(sessions[0]!.firstElementChild?.firstElementChild?.getAttribute("data-provider-logo"), "claude");
  } finally {
    await view.done();
    fake.restore();
  }
});

test("a selected role's thread keeps its folded group open, and its team's fold still works", async () => {
  const fake = server();
  const view = await mount();
  try {
    await view.click(view.session("Retry wrapper"));
    const group = view.session("Retry wrapper")!.closest<HTMLElement>(".code-project-group")!;
    await view.click(group.querySelector(".code-project-fold"));
    assert.ok(view.session("Retry wrapper"), "the group stays open for its selected role's thread");
    assert.equal(view.session("Retry wrapper")?.getAttribute("aria-current"), "true");
    // Hiding the team while one of its roles is selected selects the lead, so the fold holds.
    await view.click(view.host.querySelector('button[aria-label="Hide its team"]'));
    assert.equal(view.host.querySelector('[data-testid="agent-session-team"]'), null);
    assert.equal(view.session("Add retries to the API client")?.getAttribute("aria-current"), "true");
    assert.equal(view.host.querySelector('button[aria-label="Show its team"]')?.getAttribute("aria-expanded"), "false");
  } finally {
    await view.done();
    fake.restore();
  }
});

test("a team you folded opens again when one of its roles newly needs you", async () => {
  window.localStorage.setItem("ensemble.code.teams", JSON.stringify({ [LEAD]: { open: false, asks: [] } }));
  const asking = THREADS.map((thread) => (thread.id === TESTER ? { ...thread, last: last("jt2", "waiting_approval", "copilot-cli", "mai-code-2") } : thread));
  const fake = server({ "/api/agent/threads": { threads: asking } });
  const view = await mount();
  try {
    const team = view.host.querySelector('[data-testid="agent-session-team"]');
    assert.ok(team, "the fold gives way to a role that needs you");
    assert.equal(team!.querySelector<HTMLElement>('[data-state="needs_you"]') !== null, true);
    await view.click(view.host.querySelector('button[aria-label="Hide its team"]'));
    assert.equal(view.host.querySelector('[data-testid="agent-session-team"]'), null, "folded again for the same question");
  } finally {
    await view.done();
    fake.restore();
  }
});

test("a lead's thread: its team strip over the box, a turn the team woke, its hand-offs as plain lines and Team in the panel", async () => {
  const fake = server();
  const view = await mount();
  try {
    await view.click(view.session("Add retries to the API client"));
    const agent = view.shown();
    const strip = agent.querySelector('[data-testid="team-strip"]')!;
    assert.ok(strip, "the strip while the team works");
    assert.equal(strip.querySelectorAll('[data-testid="team-row"]').length, 3);
    assert.equal(agent.querySelector('[data-testid="agent-composer"] textarea')?.getAttribute("placeholder"), "Message the lead. The team keeps working.");
    assert.ok(agent.querySelector('[data-testid="team-picker"]'), "the lead keeps its Team chip");

    const turns = [...agent.querySelectorAll<HTMLElement>('[data-testid="agent-turn"]')];
    assert.equal(turns.length, 2);
    assert.match(turns[1]!.querySelector('[data-testid="agent-wake"]')?.textContent ?? "", /Woken by the team/);
    assert.equal(turns[1]!.querySelector('[data-testid="agent-user-message"]'), null, "Ensemble's message to the lead is not shown as yours");
    assert.doesNotMatch(agent.textContent ?? "", /your team finished round 1/);

    await view.click(turns[0]!.querySelector(".agent-work-toggle"));
    const lines = [...turns[0]!.querySelectorAll<HTMLElement>('[data-kind="team"]')].map((node) => node.textContent);
    assert.deepEqual(lines, ["Handed to Builder· Retry wrapper", "Sent to Builder· Fix the 401 retry.", "Updated the team's plan· 1 step"]);
    assert.equal(turns[0]!.querySelector('[data-kind="team"] button'), null, "plain lines, nothing to open");

    // A role waits for you: Team in the right panel, with its count, is shown on opening the thread.
    const tab = [...view.host.querySelectorAll<HTMLButtonElement>('[data-testid="code-panel"] [role="tab"]')].find((button) => button.getAttribute("title") === "Team")!;
    assert.equal(tab.getAttribute("aria-label"), "Team (1)");
    assert.equal(tab.getAttribute("aria-selected"), "true");
    assert.ok(view.host.querySelector('[data-testid="team-panel"]'));

    // A row of the strip opens the role's thread as a tab.
    await view.click(strip.querySelector('button[aria-label="Open Builder\'s thread"]'));
    assert.match(view.shown().querySelector('[data-testid="agent-lead-line"]')?.textContent ?? "", /Working for the lead/, "the Builder's thread, open");
    assert.ok([...view.host.querySelectorAll('[data-testid="code-home-tabs"] [role="tab"]')].some((node) => node.textContent?.includes("Builder · Retry wrapper")), "as a tab of its own");
  } finally {
    await view.done();
    fake.restore();
  }
});

test("a role's thread has no Team chip, and a line back to its lead", async () => {
  const fake = server();
  const view = await mount();
  try {
    await view.click(view.session("Retry wrapper"));
    const agent = view.shown();
    assert.equal(agent.querySelector('[data-testid="team-picker"]'), null, "a role's thread never leads a team");
    assert.equal(agent.querySelector('[data-testid="team-strip"]'), null);
    const line = agent.querySelector('[data-testid="agent-lead-line"]')!;
    assert.match(line.textContent ?? "", /Working for the lead:\s*Add retries to the API client/);
    await view.click(line.querySelector("button"));
    assert.match(view.shown().textContent ?? "", /Woken by the team/, "the lead's thread, open");
  } finally {
    await view.done();
    fake.restore();
  }
});

test("in a space shared with you there is no team: no strip, no Team in the panel, no Team chip", async () => {
  const fake = server({ "/api/shell": { hostCode: true, modules: "code,skills,workspace", user: { name: "Mira Chen" }, space: { id: "s1", name: "Mira's space", shared: { role: "editor", owner: { id: "u2", name: "Mira Chen" } } } } });
  const view = await mount();
  try {
    await view.click(view.session("Add retries to the API client"));
    const agent = view.shown();
    assert.equal(agent.querySelector('[data-testid="team-strip"]'), null);
    assert.equal(agent.querySelector('[data-testid="team-picker"]'), null);
    assert.equal([...view.host.querySelectorAll('[data-testid="code-panel"] [role="tab"]')].some((button) => button.getAttribute("title") === "Team"), false);
    assert.equal(view.host.querySelector('[data-testid="team-panel"]'), null);
  } finally {
    await view.done();
    fake.restore();
  }
});

test("a lead's thread shows its roles' asks by role, answered there; the strip's Needs you goes to the ask", async () => {
  const ask = {
    id: "d-tester", source: "ensemble", event: "question", toolName: "Question", title: "May it start the dev server on port 3000?",
    detail: { options: ["Yes, start it", "No, use the test server"], allowCustom: true, recommended: null, taskId: TESTER, taskTitle: "Tester · Tests for retries", jobId: "jt" },
    sessionId: "jt", cwd: null, canAnswer: true, runnerAccountId: null, status: "pending", decision: null, scope: null, reason: null,
    requestedAt: at, decidedAt: null, expiresAt: "2026-12-04T10:00:00.000Z", holdUntil: "2026-12-03T10:02:00.000Z", surfacedAt: null, decideAt: null, recommendedByAgent: null, autoDecidedAt: null, autoChoice: null,
    role: { id: "t", name: "Tester" }, thread: { id: TESTER, title: "Tests for retries" },
  };
  const fake = server({ [`/api/agent/threads/${LEAD}`]: { ...LEAD_DETAIL, teamAsks: [ask] } });
  const sent: Array<{ method: string; path: string; body: unknown }> = [];
  const inner = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if ((init?.method ?? "GET") !== "GET") sent.push({ method: init!.method!, path: url.replace(/^https?:\/\/[^/]+/, "").split("?")[0]!, body: JSON.parse(String(init?.body ?? "{}")) });
    return inner(input, init);
  }) as typeof fetch;
  const view = await mount();
  try {
    await view.click(view.session("Add retries to the API client"));
    const agent = view.shown();
    const group = agent.querySelector<HTMLElement>('[data-testid="team-asks"]')!;
    assert.match(group.querySelector("h3")?.textContent ?? "", /Your team asks/);
    const card = group.querySelector<HTMLElement>('[data-testid="agent-ask"]')!;
    assert.equal(card.getAttribute("aria-label"), "Tester asks");
    assert.match(card.textContent ?? "", /Tester asks · Tests for retries.*May it start the dev server on port 3000\?/);

    // The strip's Needs you brings the ask into view, here in the lead's thread.
    await view.click(agent.querySelector('[data-testid="team-strip"] .team-needs'));
    assert.equal(document.activeElement, card, "the ask, focused");
    assert.equal(agent.querySelector('[data-testid="agent-lead-line"]'), null, "still the lead's thread");

    await view.click([...card.querySelectorAll<HTMLButtonElement>(".agent-ask-option")].find((node) => node.textContent?.includes("Yes, start it")));
    assert.deepEqual(sent.filter((call) => call.path.startsWith("/api/decisions/")), [{ method: "POST", path: "/api/decisions/d-tester/decide", body: { decision: "allow", scope: "once", reason: "Yes, start it" } }]);
  } finally {
    await view.done();
    globalThis.fetch = inner;
    fake.restore();
  }
});

test("a role's ask in its lead's thread opens the role's own thread too", async () => {
  const ask = {
    id: "d-builder", source: "ensemble", event: "permission", toolName: "Bash", title: "Install the packages", detail: { command: "npm install", taskId: BUILDER, jobId: "jb" },
    sessionId: "jb", cwd: "/work/app", canAnswer: true, runnerAccountId: null, status: "pending", decision: null, scope: null, reason: null,
    requestedAt: at, decidedAt: null, expiresAt: "2026-12-04T10:00:00.000Z", holdUntil: null, surfacedAt: at, decideAt: null, recommendedByAgent: null, autoDecidedAt: null, autoChoice: null,
    role: { id: "b", name: "Builder" }, thread: { id: BUILDER, title: "Retry wrapper" },
  };
  const fake = server({ [`/api/agent/threads/${LEAD}`]: { ...LEAD_DETAIL, teamAsks: [ask] } });
  const view = await mount();
  try {
    await view.click(view.session("Add retries to the API client"));
    const card = view.shown().querySelector<HTMLElement>('[data-testid="team-asks"] [data-testid="agent-ask"]')!;
    assert.match(card.textContent ?? "", /Builder wants to run a command · Retry wrapper.*Install the packages.*npm install/);
    await view.click(card.querySelector('button[aria-label="Open Builder\'s thread"]'));
    assert.match(view.shown().querySelector('[data-testid="agent-lead-line"]')?.textContent ?? "", /Working for the lead/, "the Builder's own thread");
  } finally {
    await view.done();
    fake.restore();
  }
});

test("a fork nests under the thread it came from with its own task, and a thread's sub-agents list under it", async (t) => {
  t.mock.method(Date, "now", () => Date.parse(later));
  const FORK = "9f1c2a7c-5b3c-4f4e-9a21-3d1c2b4a5e6f";
  const sub = (id: string, title: string | null, jobId: string, over: Record<string, unknown> = {}) => ({ id, kind: "inside", engine: "claude-code", title, model: null, jobId, at, ...over });
  const threads = [
    row(OTHER, "Fix the flaky board test", { last: last("jo", "running"), subAgents: [sub("s2", "Read the board tests", "jo", { model: "claude-haiku-5-5" }), sub("s1", null, "j0")] }),
    row(FORK, "Fix the flaky board test › Try a fake clock", { forkOf: OTHER, last: last("jf", "succeeded"), createdAt: "2026-12-03T10:05:00.000Z" }),
  ];
  const fake = server({ "/api/agent/threads": { threads } });
  const view = await mount();
  try {
    assert.equal(view.host.querySelectorAll('[data-testid="agent-session"]').length, 1, "the fork is not listed on its own");
    const nested = view.host.querySelector('[data-testid="agent-session-team"]');
    assert.ok(nested, "open while a sub-agent works");
    const subs = [...nested.querySelectorAll<HTMLElement>('[data-testid="agent-session-sub"]')];
    assert.deepEqual(subs.map((node) => [node.querySelector(".truncate")?.firstChild?.textContent, node.dataset.state]), [["Read the board tests", "running"], ["Sub-agent", "done"]]);
    assert.equal(subs[0]!.querySelector(".code-session-model")?.textContent, "haiku-5-5");
    assert.match(subs[0]!.title, /^Fix the flaky board test › Read the board tests/);
    const fork = nested.querySelector<HTMLElement>('[data-testid="agent-session-child"]')!;
    assert.equal(fork.dataset.relation, "fork");
    assert.equal(fork.querySelector(".truncate")?.firstChild?.textContent, "Try a fake clock");
    assert.match(fork.querySelector(".sr-only")?.textContent ?? "", /a fork of Fix the flaky board test/);
    const fold = view.host.querySelector<HTMLButtonElement>('button[aria-label="Hide 1 fork, 2 sub-agents"]');
    assert.ok(fold, "the fold says what it hides");
    await view.click(fold);
    assert.equal(view.host.querySelector('[data-testid="agent-session-team"]'), null);
  } finally {
    await view.done();
    fake.restore();
  }
});
