import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { TeamChild, TeamReport } from "@/lib/api";
import type { RoleRecord } from "@/lib/roles";
import { TeamStrip } from "./team-strip.js";
import { TeamSessionPanel } from "./team-panel.js";

Object.defineProperty(globalThis, "self", { configurable: true, value: window });
(globalThis as { React?: typeof React }).React = React;
Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });

const at = "2026-12-03T10:00:00.000Z";
const LEAD = "4a1c2a7c-5b3c-4f4e-9a21-3d1c2b4a5e6f";
function role(id: string, name: string, over: Partial<RoleRecord> = {}): RoleRecord {
  return { id, slug: id, name, summary: "", instructions: "", skillIds: [], skills: [], agent: null, model: null, effort: null, mode: "prefer", canEdit: true, leads: false, templateId: null, position: 0, createdAt: at, updatedAt: at, ...over };
}
const ROLES = [
  role("lead", "Orchestrator", { leads: true }),
  role("b", "Builder", { agent: "codex", model: "gpt-6.1-terra" }),
  role("r", "Reviewer", { agent: "claude-code", model: "claude-opus-5-5" }),
  role("t", "Tester", { agent: "copilot-cli", model: "mai-code-2" }),
  role("s", "Security auditor"),
];
function child(id: string, name: string, roleId: string, over: Partial<TeamChild>): TeamChild {
  return { id, title: "Step", role: { id: roleId, name }, agent: "codex", model: "gpt-6.1-terra", state: "running", lastLine: null, needsYou: false, question: null, round: 1, isolation: "shared", branch: null, worktree: null, report: null, jobId: `job-${id}`, updatedAt: at, ...over };
}
const TEAM: TeamChild[] = [
  child("c-b", "Builder", "b", { state: "running", lastLine: "Fixing 2 findings from round 1 in lib/api.ts", round: 2 }),
  child("c-r", "Reviewer", "r", { state: "done", agent: "claude-code", model: "claude-opus-5-5", lastLine: "Spec met except the auth case." }),
  child("c-t", "Tester", "t", { state: "needs_you", agent: "copilot-cli", model: "mai-code-2", needsYou: true, question: "May it start the dev server on port 3000?", lastLine: "Asks: may it start the dev server on port 3000?" }),
  child("c-s", "Security auditor", "s", { state: "queued", lastLine: "Queued" }),
];
const FINDINGS = [
  { severity: "minor" as const, text: "Name doFetch says little", file: "lib/api.ts", line: 41 },
  { severity: "critical" as const, text: "Retries forever on a 401: auth errors must not retry", file: "lib/api.ts", line: 88 },
  { severity: "important" as const, text: "No jitter between retries; many tabs retry in step", file: "/elsewhere/vendor.ts", line: 64 },
  { severity: "minor" as const, text: "Reads a file outside the folder", file: "/work/app/../../etc/passwd", line: 1 },
];
const REPORTS: TeamReport[] = [
  { childId: "c-r", jobId: "job-c-r", role: "Reviewer", agent: "claude-code", model: "claude-opus-5-5", round: 1, outcome: "done", text: "Spec met except the auth case. Tests cover the happy path only.", findings: FINDINGS, at },
  { childId: "c-b", jobId: "job-c-b-1", role: "Builder", agent: "codex", model: "gpt-6.1-terra", round: 1, outcome: "done", text: "Added the retry wrapper.", findings: [], at },
];
const PLAN = [
  { title: "Retry wrapper with backoff", roles: ["Builder"], status: "done" as const },
  { title: "Review and test the wrapper", roles: ["Reviewer", "Tester"], status: "doing" as const },
  { title: "Security pass", roles: ["Security auditor"], status: "todo" as const },
];
const AGENTS = [
  { id: "codex", via: "cli", version: "1", signedIn: true, models: [{ id: "gpt-6.1-terra", label: "GPT-6.1 Terra", isDefault: true }], checkedAt: at },
  { id: "claude-code", via: "cli", version: "1", signedIn: true, models: [{ id: "claude-opus-5-5", label: "Opus 5.5", isDefault: true }], checkedAt: at },
  { id: "copilot-cli", via: "cli", version: "1", signedIn: true, models: [{ id: "mai-code-2", label: "MAI Code 2", isDefault: true }], checkedAt: at },
];

type Sent = { method: string; path: string };
function server(thread: unknown = null) {
  const sent: Sent[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = url.replace(/^https?:\/\/[^/]+/, "").split("?")[0]!;
    const method = init?.method ?? "GET";
    if (method !== "GET") sent.push({ method, path });
    const answers: Record<string, unknown> = {
      "/api/shell": { modules: "code,skills,workspace", user: { name: "Mira Chen" } },
      "/api/roles": { roles: ROLES },
      "/api/subscriptions": { computers: [{ id: "c1", name: "Studio", local: true, online: true, agents: AGENTS }] },
      [`/api/agent/threads/${LEAD}`]: thread,
      [`/api/agent/threads/${LEAD}/team/stop`]: { stopped: 2 },
    };
    return new Response(JSON.stringify(answers[path] ?? {}), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { sent, restore: () => void (globalThis.fetch = real) };
}

async function mount(node: React.ReactElement) {
  // gcTime Infinity: no five-minute timer holds the test process open.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>));
  const view = {
    host,
    async settle(rounds = 8) {
      for (let i = 0; i < rounds; i += 1) await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 10))));
    },
    async click(element: Element | null | undefined) {
      assert.ok(element, "the element is there");
      await act(async () => (element as HTMLElement).click());
      await view.settle(4);
    },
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

test("the strip has one row per role's thread, with its state, where it runs, its line and Needs you", async () => {
  const fake = server();
  const opened: string[] = [];
  const view = await mount(<TeamStrip threadId={LEAD} team={TEAM} reports={REPORTS} round={{ round: 2, max: 30 }} motion={false} onOpen={(id) => opened.push(id)} />);
  try {
    const strip = view.host.querySelector('[data-testid="team-strip"]')!;
    assert.equal(strip.getAttribute("role"), "region");
    assert.equal(strip.getAttribute("aria-label"), "Team");
    const summary = strip.querySelector('[data-testid="team-strip-summary"]')!;
    assert.equal(summary.getAttribute("role"), "status");
    assert.equal(summary.getAttribute("aria-atomic"), "true");
    assert.equal(summary.textContent, "Round 2 of 30 · 1 working · 1 needs you");
    assert.equal(summary.querySelector(".text-warn")?.textContent, "1 needs you", "needs you in the warning colour");

    const rows = [...strip.querySelectorAll<HTMLElement>('[data-testid="team-row"]')];
    assert.deepEqual(rows.map((row) => row.dataset.state), ["running", "needs_you", "queued", "done"], "roles at work first, a finished one last");
    const text = (row: HTMLElement) => row.textContent ?? "";
    assert.match(text(rows[0]!), /Builder.*Codex · GPT-6\.1 Terra.*Fixing 2 findings from round 1 in lib\/api\.ts/);
    assert.match(text(rows[3]!), /Reviewer.*Claude Code · Opus 5\.5.*Round 1 done · 1 critical, 1 important/);
    assert.match(text(rows[1]!), /Tester.*GitHub Copilot · MAI Code 2.*Asks: may it start the dev server on port 3000\?.*Needs you/);
    assert.match(text(rows[2]!), /Security auditor.*Same as the lead.*Queued/);
    // Marks: a hand, a check, a faint ring; only a role at work could move.
    assert.equal(rows[3]!.querySelector('[data-team-state="done"] svg.text-ok') !== null, true);
    assert.equal(rows[1]!.querySelector('[data-team-state="needs_you"] svg.text-warn') !== null, true);
    assert.equal(rows[2]!.querySelector('[data-team-state="queued"] .code-session-dot') !== null, true);
    assert.equal(rows.filter((row) => row.querySelector(".team-needs")).length, 1, "only the role that waits for you has Needs you");
    assert.equal(strip.querySelector('[data-testid="team-done"]'), null, "one finished role keeps its own row");

    await view.click(rows[1]!.querySelector(".team-needs"));
    await view.click(rows[0]!.querySelector('button[aria-label="Open Builder\'s thread"]'));
    await view.click(rows[2]!);
    assert.deepEqual(opened, ["c-t", "c-b", "c-s"], "Needs you, Open and the row itself open the role's thread");
  } finally {
    await view.done();
    fake.restore();
  }
});

test("in a lead's thread, Needs you goes to the role's ask there; the row and Open still open its thread", async () => {
  const fake = server();
  const opened: string[] = [];
  const needs: string[] = [];
  const view = await mount(<TeamStrip threadId={LEAD} team={TEAM} reports={REPORTS} round={{ round: 2, max: 30 }} motion={false} onOpen={(id) => opened.push(id)} onNeeds={(id) => needs.push(id)} asksHere={["c-t"]} />);
  try {
    const row = [...view.host.querySelectorAll<HTMLElement>('[data-testid="team-row"]')].find((node) => node.dataset.state === "needs_you")!;
    const button = row.querySelector<HTMLButtonElement>(".team-needs")!;
    assert.equal(button.getAttribute("aria-label"), "Tester needs you: answer here");
    assert.equal(button.getAttribute("title"), "Answer here: May it start the dev server on port 3000?");
    await view.click(button);
    await view.click(row.querySelector('button[aria-label="Open Tester\'s thread"]'));
    assert.deepEqual([needs, opened], [["c-t"], ["c-t"]]);
  } finally {
    await view.done();
    fake.restore();
  }
});

test("a role that needs you with no card in the lead's thread says Needs you opens its thread, and opens it", async () => {
  const fake = server();
  const opened: string[] = [];
  const needs: string[] = [];
  const view = await mount(<TeamStrip threadId={LEAD} team={TEAM} reports={REPORTS} round={{ round: 2, max: 30 }} motion={false} onOpen={(id) => opened.push(id)} onNeeds={(id) => needs.push(id)} asksHere={["c-b"]} />);
  try {
    const row = [...view.host.querySelectorAll<HTMLElement>('[data-testid="team-row"]')].find((node) => node.dataset.state === "needs_you")!;
    const button = row.querySelector<HTMLButtonElement>(".team-needs")!;
    assert.equal(button.getAttribute("aria-label"), "Tester needs you: open its thread");
    assert.equal(button.getAttribute("title"), "Open its thread: May it start the dev server on port 3000?");
    await view.click(button);
    assert.deepEqual([needs, opened], [[], ["c-t"]], "its own thread, never an ask that is not here");
  } finally {
    await view.done();
    fake.restore();
  }
});

test("many roles: finished ones fold into one row that opens, and the rows scroll in the strip", async () => {
  const fake = server();
  const done = ["Planner", "Writer", "Linter"].map((name, index) => child(`c-d${index}`, name, `d${index}`, { state: "done", agent: null, model: null, lastLine: "Done" }));
  const view = await mount(<TeamStrip threadId={LEAD} team={[done[0]!, ...TEAM, ...done.slice(1)]} reports={REPORTS} round={{ round: 2, max: 30 }} motion={false} onOpen={() => undefined} />);
  try {
    const states = () => [...view.host.querySelectorAll<HTMLElement>('[data-testid="team-row"]')].map((row) => row.dataset.state);
    assert.deepEqual(states(), ["running", "needs_you", "queued"]);
    const toggle = view.host.querySelector<HTMLButtonElement>('[data-testid="team-done"]')!;
    assert.equal(toggle.textContent, "4 done");
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    await view.click(toggle);
    assert.equal(toggle.getAttribute("aria-expanded"), "true");
    assert.deepEqual(states(), ["running", "needs_you", "queued", "done", "done", "done", "done"]);
    await view.click(toggle);
    assert.equal(states().length, 3);
  } finally {
    await view.done();
    fake.restore();
  }
});

test("Stop team stops the roles at once, and the strip folds to its head and back", async () => {
  const fake = server();
  // The strip sits in the message box's column: when Stop team takes it away, focus goes to the box.
  const view = await mount(
    <div data-testid="agent-composer">
      <TeamStrip threadId={LEAD} team={TEAM} reports={REPORTS} round={{ round: 2, max: 30 }} motion={false} onOpen={() => undefined} />
      <textarea aria-label="Message" />
    </div>,
  );
  try {
    const stop = [...view.host.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent?.includes("Stop team"));
    stop?.focus();
    await view.click(stop);
    assert.deepEqual(fake.sent, [{ method: "POST", path: `/api/agent/threads/${LEAD}/team/stop` }], "no confirm first");
    assert.equal(document.activeElement, view.host.querySelector("textarea"), "focus waits in the message box");
    const fold = view.host.querySelector<HTMLButtonElement>('button[aria-label="Collapse the team"]')!;
    assert.equal(fold.getAttribute("aria-expanded"), "true");
    await view.click(fold);
    assert.equal(view.host.querySelectorAll('[data-testid="team-row"]').length, 0);
    const open = view.host.querySelector<HTMLButtonElement>('button[aria-label="Expand the team"]')!;
    assert.equal(open.getAttribute("aria-expanded"), "false");
    assert.deepEqual(JSON.parse(window.localStorage.getItem("ensemble.code.teamStrip") ?? "[]"), [LEAD], "kept per thread");
    await view.click(open);
    assert.equal(view.host.querySelectorAll('[data-testid="team-row"]').length, 4);
  } finally {
    await view.done();
    fake.restore();
  }
});

test("a role in its own worktree says so quietly, and without a round the head says who works", async () => {
  const fake = server();
  const team = [{ ...TEAM[0]!, isolation: "worktree" as const, branch: "team/builder-1a2b3c4d", worktree: { name: "team-x", branch: "team/builder-1a2b3c4d", state: "kept" as const, reason: "Its branch team/builder-1a2b3c4d is not merged into the folder yet." } }, ...TEAM.slice(1)];
  const view = await mount(<TeamStrip threadId={LEAD} team={team} reports={REPORTS} round={null} motion={false} onOpen={() => undefined} />);
  try {
    assert.equal(view.host.querySelector('[data-testid="team-strip-summary"]')?.textContent, "1 working · 1 needs you");
    const role = view.host.querySelector('[data-testid="team-row"] .team-row-role')!;
    assert.ok(role.querySelector("svg"), "a branch mark beside the role");
    assert.match(role.textContent ?? "", /Builder, Running, Worktree kept on team\/builder-1a2b3c4d: Its branch team\/builder-1a2b3c4d is not merged into the folder yet$/);
    assert.equal(view.host.querySelectorAll('[data-testid="team-row"] .team-row-role svg').length, 1, "only the role in a worktree");
  } finally {
    await view.done();
    fake.restore();
  }
});

const THREAD = {
  thread: { id: LEAD, title: "Add retries to the API client", place: { deviceId: null, deviceName: null, folder: "/work/app", workdir: "/work/app" }, team: { on: true, roleIds: ["lead", "b", "r", "t", "s"] }, parent: null, role: null },
  turns: [{ id: "j1", provider: "claude-code", status: "succeeded" }],
  asks: [],
  children: TEAM.map((row) => (row.id === "c-b" ? { ...row, isolation: "worktree" as const, branch: "team/builder-1a2b", worktree: { name: "team-x", branch: "team/builder-1a2b", state: "removed" as const, reason: null } } : row)),
  plan: PLAN,
  reports: REPORTS,
  wakes: { count: 1, max: 30 },
};

test("the Team panel: who leads, the round and roles, the plan, and each report with its findings", async () => {
  const fake = server(THREAD);
  const files: Array<[string, number | undefined]> = [];
  const threads: string[] = [];
  const view = await mount(<TeamSessionPanel threadId={LEAD} folder="/work/app" onOpenThread={(id) => threads.push(id)} onOpenFile={(path, line) => files.push([path, line])} />);
  try {
    const panel = view.host.querySelector('[data-testid="team-panel"]')!;
    assert.match(panel.querySelector(".code-session-summary")?.textContent ?? "", /Team.*Orchestrator leads·Round 2 of 30·4 roles/);

    const plan = [...panel.querySelectorAll<HTMLElement>('[data-testid="team-plan"] li')];
    assert.deepEqual(plan.map((row) => row.querySelector(".team-step")?.getAttribute("data-status")), ["done", "doing", "todo"]);
    assert.match(plan[1]!.textContent ?? "", /2Review and test the wrapper, NowReviewer · Tester/);
    assert.match(panel.textContent ?? "", /as the lead last wrote it/);

    const reports = [...panel.querySelectorAll<HTMLElement>('[data-testid="team-report"]')];
    assert.equal(reports.length, 2);
    assert.match(reports[0]!.textContent ?? "", /Reviewer · Round 1/);
    assert.deepEqual([...reports[0]!.querySelectorAll("[data-severity]")].map((tag) => [tag.getAttribute("data-severity"), tag.textContent]), [["critical", "11 critical"], ["important", "11 important"]], "counts, with their words read out");
    const top = reports[0]!.querySelector<HTMLButtonElement>(".team-report-top")!;
    assert.equal(top.getAttribute("aria-expanded"), "false");
    await view.click(top);
    assert.equal(top.getAttribute("aria-expanded"), "true");
    const findings = [...reports[0]!.querySelectorAll<HTMLElement>(".team-finding")];
    assert.deepEqual(findings.map((row) => row.querySelector("[data-severity]")?.textContent), ["Critical", "Important", "Minor", "Minor"], "ranked");
    assert.equal(findings[3]!.querySelector("button.team-finding-place"), null, "a path that leaves the folder has no Open");
    assert.match(findings[0]!.textContent ?? "", /Retries forever on a 401.*lib\/api\.ts:88/);
    // In the folder: a link into the editor at the line; outside it, words only.
    assert.equal(findings[0]!.querySelector("button.team-finding-place")?.textContent, "lib/api.ts:88");
    assert.equal(findings[1]!.querySelector("button.team-finding-place"), null);
    assert.equal(findings[1]!.querySelector("span.team-finding-place")?.textContent, "/elsewhere/vendor.ts:64");
    await view.click(findings[0]!.querySelector("button.team-finding-place"));
    assert.deepEqual(files, [["lib/api.ts", 88]]);
    assert.match(reports[0]!.textContent ?? "", /Claude Code · Opus 5\.5/);
    assert.match(reports[0]!.querySelector(".team-report-text")?.textContent ?? "", /Spec met except the auth case/);
    await view.click([...reports[0]!.querySelectorAll("button")].find((button) => button.textContent === "Open its thread"));
    assert.deepEqual(threads, ["c-r"]);
    assert.equal(reports[0]!.querySelector('[data-testid="team-report-worktree"]'), null, "the Reviewer read in the folder");
    await view.click(reports[1]!.querySelector(".team-report-top"));
    assert.equal(reports[1]!.querySelector('[data-testid="team-report-worktree"]')?.textContent, "Merged from team/builder-1a2b; its worktree is removed");
  } finally {
    await view.done();
    fake.restore();
  }
});

test("the Team panel leaves the plan out when the lead kept none", async () => {
  const fake = server({ ...THREAD, plan: null, reports: [] });
  const view = await mount(<TeamSessionPanel threadId={LEAD} folder={null} onOpenThread={() => undefined} onOpenFile={null} />);
  try {
    const panel = view.host.querySelector('[data-testid="team-panel"]')!;
    assert.equal(panel.querySelector('[data-testid="team-plan"]'), null);
    assert.doesNotMatch(panel.textContent ?? "", /as the lead last wrote it/);
    assert.match(panel.textContent ?? "", /No role has reported yet\./);
  } finally {
    await view.done();
    fake.restore();
  }
});
