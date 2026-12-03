import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CODE_ENGINES, RunProfile, Settings, type TeamChoice } from "@ensemble/shared-types";
import type { RoleRecord } from "@/lib/roles";
import { agentOptions } from "./agent-picker.js";
import { AssignDialog } from "./assign-dialog.js";
import { TeamPicker } from "./team-picker.js";

(globalThis as { React?: typeof React }).React = React;
Object.defineProperty(globalThis, "self", { configurable: true, value: window });

const at = "2026-12-02T10:00:00Z";
function role(id: string, name: string, over: Partial<RoleRecord> = {}): RoleRecord {
  return { id, slug: id, name, summary: "", instructions: "", skillIds: [], skills: [], agent: null, model: null, effort: null, mode: "prefer", canEdit: true, leads: false, templateId: null, position: 0, createdAt: at, updatedAt: at, ...over };
}
const ROLES = [
  role("lead", "Orchestrator", { leads: true }),
  role("b", "Builder", { agent: "codex", model: "gpt-6.1-terra" }),
  role("r", "Reviewer", { mode: "always" }),
];
const CODEX = { id: "codex", via: "cli", version: "0.163.0", signedIn: false, models: [{ id: "gpt-6.1-terra", label: "GPT-6.1 Terra", isDefault: true }], checkedAt: at };
const CLAUDE = { id: "claude-code", via: "cli", version: "2.1.304", signedIn: true, models: [{ id: "opus", label: "Opus 5.5", isDefault: true }], checkedAt: at };

const wait = (ms = 15) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
const settle = async () => { for (let i = 0; i < 6; i += 1) await wait(); };

const SHARED = { owner: { id: "owner-1", name: "Mira Chen", email: "mira@example.com", avatar: null }, role: "editor" as const };

function Picker({ seen, variant }: { seen: TeamChoice[]; variant: "chip" | "field" }) {
  const [team, setTeam] = useState<TeamChoice>({ on: false, roleIds: [] });
  const agents = agentOptions({ computer: { id: "c1", name: "Akash's desktop", platform: "linux", local: true, online: true, lastSeenAt: null, appVersion: null, ready: true, agents: [CODEX, CLAUDE] as never }, plans: true, keys: false });
  return <TeamPicker value={team} onChange={(next) => { seen.push(next); setTeam(next); }} scope="thread" variant={variant} roles={ROLES} agents={agents} computer="Akash's desktop" />;
}

/** The picker in the person's own space, or (`shared`) in one shared with them. */
function Harness({ seen, variant, shared = null }: { seen: TeamChoice[]; variant: "chip" | "field"; shared?: typeof SHARED | null }) {
  const [client] = useState(() => {
    const made = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
    made.setQueryData(["shell"], { modules: "code,skills,workspace", space: { id: "s1", name: "Space", shared } });
    return made;
  });
  return <QueryClientProvider client={client}><Picker seen={seen} variant={variant} /></QueryClientProvider>;
}

test("the Team chip: off until turned on, then every role; the lead leads and is not counted; a role whose agent is signed out says so", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const seen: TeamChoice[] = [];
  try {
    await act(async () => root.render(<Harness seen={seen} variant="chip" />));
    const chip = () => host.querySelector<HTMLButtonElement>('[data-testid="team-picker"]')!;
    assert.equal(chip().getAttribute("aria-label"), "Team, off");
    assert.equal(chip().title, "Work as a team");
    assert.equal(chip().querySelector(".tools-count"), null);
    await act(async () => chip().click());
    const panel = () => document.querySelector<HTMLElement>('[data-testid="team-choices"]')!;
    assert.match(panel().textContent ?? "", /The lead hands steps to the roles that are on\./);
    const list = panel().querySelector('[role="list"]')!;
    assert.equal(list.getAttribute("aria-disabled"), "true", "the roles wait for the switch");
    assert.ok([...list.querySelectorAll<HTMLButtonElement>('[role="switch"]')].every((toggle) => toggle.disabled));
    const rows = [...list.querySelectorAll('[role="listitem"]')].map((row) => row.textContent ?? "");
    assert.match(rows[0]!, /Orchestrator\s*Leads: this thread's own agent/);
    assert.match(rows[1]!, /Builder\s*Codex is not signed in on Akash's desktop/);
    assert.match(rows[2]!, /Reviewer\s*Same as the lead\s*· Always/);
    assert.equal(panel().querySelector<HTMLAnchorElement>('a[href="/skills?tab=roles"]')?.textContent?.trim(), "Edit roles");

    await act(async () => panel().querySelector<HTMLButtonElement>('[role="switch"][aria-label="Work as a team"]')!.click());
    assert.deepEqual(seen.at(-1), { on: true, roleIds: ["lead", "b", "r"] }, "on with none chosen: every role");
    assert.equal(chip().getAttribute("aria-label"), "Team, 2 roles");
    assert.equal(chip().querySelector(".tools-count")?.textContent, "2");
    assert.match(panel().textContent ?? "", /2 roles/);

    await act(async () => panel().querySelector<HTMLButtonElement>('[role="switch"][aria-label="Reviewer"]')!.click());
    assert.deepEqual(seen.at(-1), { on: true, roleIds: ["lead", "b"] });
    assert.equal(chip().getAttribute("aria-label"), "Team, 1 role");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

test("as a form field the team reads Off, or the number of roles and their names", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const seen: TeamChoice[] = [];
  try {
    await act(async () => root.render(<Harness seen={seen} variant="field" />));
    const field = () => host.querySelector<HTMLButtonElement>('[data-testid="team-picker"]')!;
    assert.equal(field().textContent?.trim(), "Off");
    await act(async () => field().click());
    await act(async () => document.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Work as a team"]')!.click());
    assert.equal(field().textContent?.trim(), "2 roles · Builder, Reviewer");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

test("Assign › More options › Team starts from the run profile, is for this run, and goes with the assignment", async () => {
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
  const sent: Array<{ path: string; body: Record<string, unknown> }> = [];
  const profile = RunProfile.parse({ id: "p1", name: "Default", engine: "claude-code", deviceId: "device-1", place: { kind: "folder", label: "app", path: "/work/app" }, team: { on: true, roleIds: ["lead", "b"] } });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (init?.method === "POST") {
      sent.push({ path, body: JSON.parse(String(init.body)) });
      return json({ jobId: "job-1" });
    }
    if (path === "/api/settings") return json({ settings: Settings.parse({ runProfiles: [profile], defaultRunProfileId: "p1" }) });
    if (path === "/api/tasks/task-1") return json({ task: { id: "task-1", title: "Add retries to the API client", status: "todo", complexity: "medium", projectId: "project-1" } });
    if (path === "/api/devices") return json({ serverRunner: false, devices: [{ id: "device-1", name: "Studio Mac", platform: "macos", appVersion: "cli-0.9.0", capabilities: { engines: [...CODE_ENGINES], codeAgent: 2, team: 1 }, folders: ["app"], online: true, lastSeenAt: null, createdAt: at }] });
    if (path === "/api/subscriptions") return json({ preferred: null, computers: [{ id: "device-1", name: "Studio Mac", platform: "macos", local: false, online: true, lastSeenAt: null, appVersion: "cli-0.9.0", ready: true, agents: [CLAUDE, CODEX] }] });
    if (path === "/api/roles") return json({ roles: ROLES });
    if (path === "/api/agent/projects") return json({ projects: [{ id: "project-1", name: "App", folder: "/work/app", deviceId: "device-1", team: null, threads: 0, at }] });
    return json({ error: "not found" }, 404);
  }) as typeof fetch;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  client.setQueryData(["shell"], { modules: "code,runs,skills,workspace" });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((node) => node.textContent?.includes(text))!;
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><AssignDialog open onClose={() => {}} taskId="task-1" /></QueryClientProvider>));
    await settle();
    assert.match(button("More options").textContent ?? "", /Team · 1 role/, "the summary names the team while More options is closed");
    assert.doesNotMatch(document.body.textContent ?? "", /changed/, "the profile's own team is no change");
    await act(async () => button("More options").click());
    await settle();
    const row = document.querySelector<HTMLElement>('[data-testid="assign-team"]')!;
    assert.ok(row, "a Team row for a coding agent on a computer, in the profile's folder there");
    assert.equal(row.querySelector('[data-testid="team-picker-blocked"]'), null);
    assert.equal(row.querySelector('[data-testid="team-picker"]')?.textContent?.trim(), "1 role · Builder");
    await act(async () => row.querySelector<HTMLButtonElement>('[data-testid="team-picker"]')!.click());
    assert.match(document.querySelector('[data-testid="team-roles"] [role="listitem"]')?.textContent ?? "", /Orchestrator\s*Leads: this run's own agent/);
    await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="team-choices"] [role="switch"][aria-label="Reviewer"]')!.click());
    await settle();
    assert.equal(row.querySelector('[data-testid="team-picker"]')?.textContent?.trim(), "2 roles · Builder, Reviewer");
    assert.match(document.body.textContent ?? "", /Save to/, "a change from the profile can be saved to it");

    await act(async () => [...document.querySelectorAll<HTMLButtonElement>("button.btn-primary")].find((node) => node.textContent?.includes("Assign"))!.click());
    await settle();
    const body = sent.find((call) => call.path === "/api/agent/assign")?.body;
    assert.deepEqual(body?.team, { on: true, roleIds: ["lead", "b", "r"] });
  } finally {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
    globalThis.fetch = realFetch;
  }
});

test("the Team popover keeps its switch and footer in view: only the role list scrolls", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<Harness seen={[]} variant="chip" />));
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="team-picker"]')!.click());
    const panel = document.querySelector<HTMLElement>("[data-popover]")!;
    const classes = (node: Element | null) => new Set((node?.getAttribute("class") ?? "").split(/\s+/));
    assert.ok(classes(panel).has("overflow-hidden") && classes(panel).has("flex-col") && !classes(panel).has("overflow-auto"), "the panel itself never scrolls");
    const choices = panel.querySelector('[data-testid="team-choices"]')!;
    const list = choices.querySelector('[data-testid="team-roles"]')!;
    for (const name of ["min-h-0", "flex-1", "overflow-y-auto"]) assert.ok(classes(list).has(name), `the list: ${name}`);
    const [head, line, , foot] = [...choices.children];
    for (const part of [head!, line!, foot!]) assert.ok(classes(part).has("shrink-0"), `${part.textContent} stays`);
    assert.match(foot!.textContent ?? "", /Edit roles/);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

test("Assign › Save to leaves the team out of the profile when the profile cannot lead one (a run in the agent's cloud)", async () => {
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
  const saved: Array<Record<string, unknown>> = [];
  const profile = RunProfile.parse({ id: "p1", name: "Cloud", engine: "claude-code", target: "cloud", deviceId: "device-1", team: { on: true, roleIds: ["lead", "b"] } });
  const settings = Settings.parse({ runProfiles: [profile], defaultRunProfileId: "p1" });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path === "/api/settings" && init?.method === "PATCH") {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      saved.push(body);
      return json({ settings: Settings.parse({ ...settings, ...body }) });
    }
    if (path === "/api/settings") return json({ settings });
    if (path === "/api/tasks/task-1") return json({ task: { id: "task-1", title: "Add retries to the API client", status: "todo", complexity: "medium" } });
    if (path === "/api/devices") return json({ serverRunner: false, devices: [{ id: "device-1", name: "Studio Mac", platform: "macos", appVersion: "cli-0.9.0", capabilities: { engines: [...CODE_ENGINES], cloudRuns: 2 }, folders: [], lastSeenAt: null, createdAt: at }] });
    if (path === "/api/subscriptions") return json({ preferred: null, computers: [{ id: "device-1", name: "Studio Mac", platform: "macos", local: false, online: true, lastSeenAt: null, appVersion: "cli-0.9.0", ready: true, agents: [CLAUDE, CODEX] }] });
    if (path === "/api/roles") return json({ roles: ROLES });
    return json({ error: "not found" }, 404);
  }) as typeof fetch;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  client.setQueryData(["shell"], { modules: "code,runs,skills,workspace" });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((node) => node.textContent?.includes(text));
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><AssignDialog open onClose={() => {}} taskId="task-1" /></QueryClientProvider>));
    await settle();
    assert.match(button("More options")?.textContent ?? "", /Team · off for this run/, "the summary says the team is off while More options is closed");
    await act(async () => button("More options")!.click());
    await settle();
    const row = document.querySelector<HTMLElement>('[data-testid="assign-team"]')!;
    assert.match(row.textContent ?? "", /Teams work on your computer, not in Claude Code on the web\./, "the row says why it is off");
    assert.ok(row.querySelector<HTMLButtonElement>('[data-testid="team-picker-blocked"] button')!.disabled);
    await act(async () => button("Save to")!.click());
    await settle();
    const runProfiles = saved.at(-1)?.runProfiles as RunProfile[] | undefined;
    assert.ok(runProfiles?.length, "the profile was saved");
    assert.equal(runProfiles![0]!.team, undefined, "without the hidden team");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
    globalThis.fetch = realFetch;
  }
});

test("in a space shared with you there is no team to choose: no Team picker, and Assign has no Team row", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<Harness seen={[]} variant="chip" shared={SHARED} />));
    assert.equal(host.querySelector('[data-testid="team-picker"]'), null);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }

  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
  const sent: Array<{ path: string; body: Record<string, unknown> }> = [];
  const profile = RunProfile.parse({ id: "p1", name: "Default", engine: "claude-code", deviceId: "device-1", team: { on: true, roleIds: ["lead", "b"] } });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (init?.method === "POST") {
      sent.push({ path, body: JSON.parse(String(init.body)) });
      return json({ jobId: "job-1" });
    }
    if (path === "/api/settings") return json({ settings: Settings.parse({ runProfiles: [profile], defaultRunProfileId: "p1" }) });
    if (path === "/api/tasks/task-1") return json({ task: { id: "task-1", title: "Add retries to the API client", status: "todo", complexity: "medium" } });
    if (path === "/api/devices") return json({ serverRunner: false, devices: [{ id: "device-1", name: "Studio Mac", platform: "macos", appVersion: "cli-0.9.0", capabilities: { engines: [...CODE_ENGINES] }, folders: [], lastSeenAt: null, createdAt: at }] });
    if (path === "/api/subscriptions") return json({ preferred: null, computers: [{ id: "device-1", name: "Studio Mac", platform: "macos", local: false, online: true, lastSeenAt: null, appVersion: "cli-0.9.0", ready: true, agents: [CLAUDE, CODEX] }] });
    if (path === "/api/roles") return json({ roles: ROLES });
    return json({ error: "not found" }, 404);
  }) as typeof fetch;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  client.setQueryData(["shell"], { modules: "code,runs,skills,workspace", space: { id: "s1", name: "Mira's space", shared: SHARED } });
  const dialogHost = document.createElement("div");
  document.body.append(dialogHost);
  const dialogRoot = createRoot(dialogHost);
  const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((node) => node.textContent?.includes(text));
  try {
    await act(async () => dialogRoot.render(<QueryClientProvider client={client}><AssignDialog open onClose={() => {}} taskId="task-1" /></QueryClientProvider>));
    await settle();
    assert.doesNotMatch(button("More options")?.textContent ?? "", /Team/);
    await act(async () => button("More options")!.click());
    await settle();
    assert.equal(document.querySelector('[data-testid="assign-team"]'), null);
    assert.equal(document.querySelector('[data-testid="team-picker"]'), null);
    assert.doesNotMatch(document.body.textContent ?? "", /Edit roles/);
    const assign = [...document.querySelectorAll<HTMLButtonElement>("button.btn-primary")].find((node) => node.textContent?.includes("Assign"));
    if (assign && !assign.disabled) {
      await act(async () => assign.click());
      await settle();
      assert.equal(sent.find((call) => call.path === "/api/agent/assign")?.body.team, undefined, "the run carries no team");
    }
  } finally {
    await act(async () => dialogRoot.unmount());
    dialogHost.remove();
    client.clear();
    globalThis.fetch = realFetch;
  }
});

/** Assign for a task with the run profile given: what it sends, and the Team row's state. */
async function assignWith(input: { profile: Record<string, unknown>; capabilities?: Record<string, unknown>; projectFolder?: string | null; serverRunner?: boolean; projects?: Promise<void>; roles?: RoleRecord[] }, check: (helpers: { row: () => HTMLElement | null; button: (text: string) => HTMLButtonElement | undefined; sent: Array<{ path: string; body: Record<string, unknown> }> }) => Promise<void>) {
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
  const sent: Array<{ path: string; body: Record<string, unknown> }> = [];
  const profile = RunProfile.parse({ id: "p1", name: "Default", engine: "claude-code", deviceId: "device-1", team: { on: true, roleIds: ["lead", "b"] }, ...input.profile });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (request: RequestInfo | URL, init?: RequestInit) => {
    const path = String(request);
    if (init?.method === "POST") {
      sent.push({ path, body: JSON.parse(String(init.body)) });
      return json({ jobId: "job-1", threadId: "thread-1" }, 201);
    }
    if (path === "/api/settings") return json({ settings: Settings.parse({ runProfiles: [profile], defaultRunProfileId: "p1" }) });
    if (path === "/api/tasks/task-1") return json({ task: { id: "task-1", title: "Add retries to the API client", status: "todo", complexity: "medium", projectId: "project-1" } });
    if (path === "/api/devices") return json({ serverRunner: input.serverRunner ?? false, devices: [{ id: "device-1", name: "Studio Mac", platform: "macos", appVersion: "cli-0.9.0", capabilities: { engines: [...CODE_ENGINES], ...(input.capabilities ?? { codeAgent: 2, team: 1 }) }, folders: ["app"], online: true, lastSeenAt: null, createdAt: at }] });
    if (path === "/api/subscriptions") return json({ preferred: null, computers: [{ id: "device-1", name: "Studio Mac", platform: "macos", local: false, online: true, lastSeenAt: null, appVersion: "cli-0.9.0", ready: true, agents: [CLAUDE, CODEX] }] });
    if (path === "/api/roles") return json({ roles: input.roles ?? ROLES });
    if (path === "/api/agent/projects") {
      await input.projects;
      return json({ projects: input.projectFolder === undefined ? [] : [{ id: "project-1", name: "App", folder: input.projectFolder, deviceId: "device-1", team: null, threads: 0, at }] });
    }
    return json({ error: "not found" }, 404);
  }) as typeof fetch;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  client.setQueryData(["shell"], { modules: "code,runs,skills,workspace" });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((node) => node.textContent?.includes(text));
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><AssignDialog open onClose={() => {}} taskId="task-1" /></QueryClientProvider>));
    await settle();
    await act(async () => button("More options")!.click());
    await settle();
    await check({ row: () => document.querySelector<HTMLElement>('[data-testid="assign-team"]'), button, sent });
  } finally {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
    globalThis.fetch = realFetch;
  }
}

const assignNow = async () => {
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>("button.btn-primary")].find((node) => node.textContent?.includes("Assign"))!.click());
  await settle();
};

test("Assign's Team row is off with a one-line reason where a team cannot work, and the run goes without one", async () => {
  // No folder: the task's own checkout, and the project has no folder on that computer.
  await assignWith({ profile: {} }, async ({ row, sent }) => {
    const blocked = row()!.querySelector<HTMLElement>('[data-testid="team-picker-blocked"]')!;
    assert.ok(blocked, "the row is there, off");
    assert.equal(blocked.querySelector("button")!.disabled, true);
    assert.equal(blocked.querySelector("button")!.getAttribute("aria-label"), "Team, off");
    assert.match(blocked.textContent ?? "", /Teams work in a folder you choose\./);
    assert.ok(blocked.querySelector('[aria-label="Why the team is off"]'), "the fix is in its ⓘ");
    await assignNow();
    assert.equal(sent.find((call) => call.path === "/api/agent/assign")?.body.team, undefined, "no team the server would refuse");
  });
  // Its own checkout never becomes the project's folder: the row is off, and its ⓘ says where to choose one.
  await assignWith({ profile: {}, projectFolder: "/work/app" }, async ({ row, sent }) => {
    const blocked = row()!.querySelector<HTMLElement>('[data-testid="team-picker-blocked"]')!;
    assert.match(blocked.textContent ?? "", /^Off\s*Teams work in a folder you choose\.$/);
    await act(async () => blocked.querySelector<HTMLButtonElement>('[aria-label="Why the team is off"]')!.click());
    assert.equal(document.querySelector('[role="tooltip"]')?.textContent, "Pick “A folder on Studio Mac” under Where it works.");
    await assignNow();
    const body = sent.find((call) => call.path === "/api/agent/assign")?.body;
    assert.equal(body?.team, undefined);
    assert.equal(body?.folder, undefined, "and the project's folder does not go in its place");
  });
  // An older computer.
  await assignWith({ profile: {}, capabilities: { codeAgent: 2 }, projectFolder: "/work/app" }, async ({ row }) => {
    assert.match(row()!.textContent ?? "", /Ensemble on Studio Mac is too old for teams\./);
  });
  // Ensemble's own agent.
  await assignWith({ profile: { engine: "ensemble", deviceId: null }, projectFolder: "/work/app", serverRunner: true }, async ({ row }) => {
    assert.match(row()!.textContent ?? "", /Ensemble's agent works alone\./);
  });
});

test("with a folder on the computer, Assign sends the team and the folder's path; the summary counts its roles", async () => {
  await assignWith({ profile: { place: { kind: "folder", label: "app", path: "/work/app" } } }, async ({ row, sent }) => {
    assert.equal(row()!.querySelector('[data-testid="team-picker-blocked"]'), null);
    assert.equal(row()!.querySelector('[data-testid="team-picker"]')?.textContent?.trim(), "1 role · Builder");
    await assignNow();
    const body = sent.find((call) => call.path === "/api/agent/assign")?.body;
    assert.deepEqual(body?.team, { on: true, roleIds: ["lead", "b"] });
    assert.deepEqual(body?.place, { kind: "folder", label: "app", path: "/work/app" }, "the profile's saved folder, with its path");
  });
  // A folder on the computer, showing the task's project folder there: the person's choice, sent by its path.
  await assignWith({ profile: {}, projectFolder: "/work/app" }, async ({ row, button, sent }) => {
    await act(async () => button("A folder on Studio Mac")!.click());
    await settle();
    assert.equal(document.querySelector(".folder-picker-dialog"), null, "the project's folder is shown, not the picker");
    const shared = document.querySelector<HTMLSelectElement>('select[aria-label="Shared folder"]')!;
    assert.equal(shared.selectedOptions[0]?.textContent, "app · the project's folder");
    assert.equal(row()!.querySelector('[data-testid="team-picker-blocked"]'), null);
    await assignNow();
    const body = sent.find((call) => call.path === "/api/agent/assign")?.body;
    assert.deepEqual([body?.deviceId, body?.folder, body?.folderLabel], ["device-1", "/work/app", undefined]);
    assert.deepEqual(body?.team, { on: true, roleIds: ["lead", "b"] });
  });
});

test("while the roles or the project's folders load, the Team row says so and Assign waits for them", async () => {
  let release = () => {};
  const projects = new Promise<void>((resolve) => { release = resolve; });
  await assignWith({ profile: { place: { kind: "folder", label: "app" } }, projectFolder: "/work/app", projects }, async ({ row, sent }) => {
    try {
      assert.ok(row()!.querySelector('[data-testid="team-picker-loading"]'), "the row waits");
      assert.match(row()!.textContent ?? "", /Loading the team…/);
      await assignNow();
      assert.equal(sent.find((call) => call.path === "/api/agent/assign"), undefined, "Assign waits rather than send the run without its team");
      assert.match(document.body.textContent ?? "", /Loading the team…/);
    } finally {
      release();
    }
    await settle();
    assert.equal(row()!.querySelector('[data-testid="team-picker-loading"]'), null);
  });
});

test("Settings › a run profile's Team is off with the reason where the profile as saved cannot lead one", async () => {
  const { RunProfilesSection } = await import("../settings/run-profiles.js");
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (request: RequestInfo | URL) => {
    const path = String(request);
    if (path === "/api/devices") return json({ serverRunner: false, devices: [{ id: "device-1", name: "Studio Mac", platform: "macos", appVersion: "cli-0.9.0", capabilities: { engines: [...CODE_ENGINES], codeAgent: 2, team: 1 }, folders: ["app"], online: true, lastSeenAt: null, createdAt: at }] });
    if (path === "/api/subscriptions") return json({ preferred: null, computers: [] });
    if (path === "/api/roles") return json({ roles: ROLES });
    return json({ error: "not found" }, 404);
  }) as typeof fetch;
  const show = async (profile: Record<string, unknown>) => {
    const settings = Settings.parse({ runProfiles: [RunProfile.parse({ id: "p1", name: "Live", engine: "claude-code", deviceId: "device-1", team: { on: true, roleIds: ["lead", "b"] }, ...profile })], defaultRunProfileId: "p1" });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    client.setQueryData(["shell"], { modules: "code,runs,skills,workspace" });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<QueryClientProvider client={client}><RunProfilesSection settings={settings} patch={() => {}} /></QueryClientProvider>));
    await settle();
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>("button")].find((node) => node.textContent?.trim().startsWith("Live"))!.click());
    await settle();
    const field = document.querySelector<HTMLElement>('[data-testid="profile-team"]');
    const text = field?.querySelector('[data-testid="team-picker-blocked"]')?.textContent ?? (field?.querySelector('[data-testid="team-picker"]') ? "on" : null);
    await act(async () => root.unmount());
    host.remove();
    client.clear();
    return text;
  };
  try {
    assert.equal(await show({ place: { kind: "folder", label: "app", path: "/work/app" } }), "on", "a coding agent in a folder on a computer that runs teams");
    assert.match((await show({ engine: "ensemble", model: "openai::gpt-6", deviceId: null }))!, /Ensemble's agent works alone\./);
    assert.match((await show({ deviceId: null, place: { kind: "folder", label: "app", path: "/srv/app" } }))!, /Teams work on one of your computers\./, "This server on the web");
    assert.match((await show({}))!, /Teams work in a folder you choose\./, "its own checkout");
  } finally {
    globalThis.fetch = realFetch;
  }
});


const LED = [role("lead", "Orchestrator", { leads: true, agent: "claude-code", model: "opus" }), ...ROLES.slice(1)];
const agentField = () => document.querySelector<HTMLElement>('[data-testid="assign-agent"] [data-picker="agent"]')?.textContent ?? "";
const assigned = async (sent: Array<{ path: string; body: Record<string, unknown> }>) => {
  await assignNow();
  return sent.find((call) => call.path === "/api/agent/assign")?.body;
};

test("Assign on Auto with the team on leads on the lead role's agent: the picker says so, and the run goes as Auto for the server to check", async () => {
  await assignWith({ profile: { engine: "ensemble", place: { kind: "folder", label: "app", path: "/work/app" } }, roles: LED }, async ({ sent }) => {
    assert.match(agentField(), /Auto · Orchestrator role → Claude Code · Opus 5\.5/);
    const body = await assigned(sent);
    assert.deepEqual([body?.engine, body?.model, body?.team], ["ensemble", undefined, { on: true, roleIds: ["lead", "b"] }]);
  });
  // Without a lead role's agent, Auto is the task's tier as before.
  await assignWith({ profile: { engine: "ensemble", place: { kind: "folder", label: "app", path: "/work/app" } } }, async () => {
    assert.match(agentField(), /Auto · Medium task →/);
  });
});

test("Assign on Auto with a team that cannot work on this run names the lead role's agent it shows, rather than another", async () => {
  // Its own checkout gives a team no folder: the run goes alone, on the agent the picker showed.
  await assignWith({ profile: { engine: "ensemble" }, roles: LED }, async ({ sent }) => {
    assert.match(agentField(), /Orchestrator role → Claude Code · Opus 5\.5/);
    const body = await assigned(sent);
    assert.deepEqual([body?.engine, body?.model, body?.team], ["claude-code", "opus", undefined]);
  });
});
